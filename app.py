import hashlib
import json
import os
import threading
import time
from collections import deque
from typing import Deque, Dict, Tuple
from flask import Flask, Response, jsonify, render_template, request, stream_with_context
from werkzeug.exceptions import HTTPException

from chatbot.gemini import (
    MAX_MESSAGE_CHARS,
    ask_gemini,
    ask_gemini_stream,
    get_ai_verification_state,
    get_kb_summary,
    get_model_name,
    is_ai_configured,
    load_college_kb,
    ping_gemini,
    record_ai_verification,
)
from chatbot.observability import get_metrics_snapshot, record_metric

app = Flask(__name__)
app.config["JSON_SORT_KEYS"] = False
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 86400  # 1 day cache for static assets
app.config["MAX_CONTENT_LENGTH"] = 128 * 1024  # 128 KB max JSON request body

# Best-effort per-warm-instance burst limiter (for global cross-instance limits, configure Vercel WAF/Edge rules).
RATE_LIMIT_WINDOW_SEC = 60
try:
    RATE_LIMIT_MAX = max(5, int(os.getenv("RATE_LIMIT_PER_MIN", "20")))
except ValueError:
    RATE_LIMIT_MAX = 20

_rate_lock = threading.Lock()
_rate_buckets: Dict[str, Deque[float]] = {}

# Compute lightweight asset version hash once on startup for reliable cache busting
_ASSET_VERSION = "2.1.0"
try:
    _h = hashlib.md5()
    for _rel in ("static/css/style.css", "static/js/script.js"):
        _p = os.path.join(app.root_path, _rel)
        if os.path.exists(_p):
            with open(_p, "rb") as _f:
                _h.update(_f.read())
    _ASSET_VERSION = _h.hexdigest()[:10]
except OSError:
    pass


def _client_key() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64] or "unknown"
    return (request.remote_addr or "unknown")[:64]


def _check_rate_limit() -> Tuple[bool, int]:
    """Return (allowed, retry_after_seconds) using a bounded per-instance sliding window."""
    if app.config.get("DISABLE_RATE_LIMIT"):
        return True, 0

    now = time.monotonic()
    key = _client_key()
    with _rate_lock:
        # Opportunistically bound bucket map size in long-lived warm workers
        if len(_rate_buckets) > 512:
            stale = [k for k, dq in _rate_buckets.items() if not dq or now - dq[-1] > RATE_LIMIT_WINDOW_SEC]
            for k in stale:
                _rate_buckets.pop(k, None)

        dq = _rate_buckets.setdefault(key, deque())
        while dq and now - dq[0] > RATE_LIMIT_WINDOW_SEC:
            dq.popleft()
        if len(dq) >= RATE_LIMIT_MAX:
            retry_after = max(1, int(RATE_LIMIT_WINDOW_SEC - (now - dq[0])) + 1)
            return False, retry_after
        dq.append(now)
    return True, 0


def reset_rate_limits() -> None:
    """Clear in-memory rate-limit buckets (used by automated tests)."""
    with _rate_lock:
        _rate_buckets.clear()


def _friendly_error(exc: Exception) -> Tuple[str, int]:
    """Map backend/SDK errors to clear, safe messages and accurate HTTP status codes."""
    msg = str(exc)
    lower = msg.lower()
    if isinstance(exc, RuntimeError) and "gemini_api_key" in lower:
        return (
            "CampusAI is not connected to an AI API key yet. Set GEMINI_API_KEY in your environment (or Vercel settings) to enable live replies.",
            503,
        )
    if "429" in lower or "quota" in lower or "rate limit" in lower:
        return ("CampusAI is handling a burst of requests right now. Please wait a moment and try again.", 429)
    if "401" in lower or "403" in lower or "api key" in lower or "permission" in lower:
        return ("The configured AI API key was rejected. Please verify GEMINI_API_KEY and try again.", 502)
    if "timeout" in lower or "deadline" in lower:
        return ("The AI response took too long to arrive. Please try sending your question again.", 504)
    return ("CampusAI couldn't generate a response right now. Please try again in a moment.", 502)


def _parse_chat_payload():
    data = request.get_json(silent=True)
    if data is None:
        data = {}
    if not isinstance(data, dict):
        return None, None, None, None, ("Request body must be a JSON object.", 400)

    message = data.get("message", "")
    if not isinstance(message, str):
        return None, None, None, None, ("Message must be a text string.", 400)
    message = message.strip()
    if not message:
        return None, None, None, None, ("Please enter a question before sending.", 400)
    if len(message) > MAX_MESSAGE_CHARS:
        return None, None, None, None, (f"Message is too long (max {MAX_MESSAGE_CHARS} characters).", 400)

    history = data.get("history", [])
    if not isinstance(history, list):
        history = []

    style = data.get("style", "concise")
    if style not in ("concise", "detailed", "coach"):
        style = "concise"

    subject = data.get("subject", "General")
    if not isinstance(subject, str):
        subject = "General"
    subject = subject.strip()[:60] or "General"
    return message, history, style, subject, None


def _is_api_request() -> bool:
    return request.path.startswith("/api/") or request.method == "POST"


@app.errorhandler(413)
def handle_too_large(_exc):
    msg = "Request payload is too large (max 128 KB)."
    return jsonify({"error": msg, "reply": msg}), 413


@app.errorhandler(405)
def handle_method_not_allowed(_exc):
    if _is_api_request():
        return jsonify({"error": "Method not allowed."}), 405
    return ("Method Not Allowed", 405)


@app.errorhandler(404)
def handle_not_found(_exc):
    if request.path.startswith("/api/"):
        return jsonify({"error": "Endpoint not found."}), 404
    return ("Page not found", 404)


@app.errorhandler(Exception)
def handle_unexpected_error(exc: Exception):
    if isinstance(exc, HTTPException):
        if _is_api_request():
            return jsonify({"error": exc.description}), exc.code
        return exc
    app.logger.error("Unhandled %s on %s %s", type(exc).__name__, request.method, request.path)
    msg = "An unexpected server error occurred. Please try again."
    return jsonify({"error": msg, "reply": msg}), 500


@app.after_request
def add_headers(response: Response) -> Response:
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'self'; "
        "form-action 'self'",
    )
    if request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "public, max-age=86400, stale-while-revalidate=604800"
    elif request.path.startswith("/api/health") or request.path.startswith("/api/diagnostics"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/")
@app.route("/chat")
@app.route("/history")
@app.route("/courses")
@app.route("/notices")
@app.route("/settings")
def home():
    kb = load_college_kb()
    verification = get_ai_verification_state()
    return render_template(
        "index.html",
        asset_version=_ASSET_VERSION,
        college_name=kb.get("college_name", "College Directory"),
        college_kb=kb,
        ai_configured=is_ai_configured(),
        ai_verification=verification,
        model_name=get_model_name(),
    )


@app.route("/api/health")
def health():
    kb = load_college_kb()
    kb_summary = get_kb_summary()
    verification = get_ai_verification_state()
    configured = is_ai_configured()
    return jsonify(
        {
            "status": "ok",  # Flask server health only (NOT proof of Gemini connectivity)
            "ai_configured": configured,
            "ai_connection_status": verification["state"],  # not_configured | untested | verified | failed
            "ai_verification_scope": "instance_local",  # Never global across Vercel serverless instances
            "ai_last_verified_at": verification["checked_at"],
            "ai_last_latency_ms": verification["latency_ms"],
            "streaming": True,
            "model": get_model_name(),
            "college_name": kb.get("college_name", "College Directory"),
            "kb_loaded": kb_summary["directory_count"] > 0,
            "kb_status": kb_summary["data_status"],
            "kb_verified": kb_summary["is_verified"],
            "kb_summary": kb_summary,
            "rate_limit_per_min": RATE_LIMIT_MAX,
            "rate_limit_scope": "per_instance_best_effort",
            "metrics_scope": "instance_local",
            "metrics": get_metrics_snapshot(),
        }
    )


@app.route("/api/diagnostics/ping", methods=["POST"])
def diagnostics_ping():
    allowed, retry_after = _check_rate_limit()
    if not allowed:
        record_metric("diagnostics_ping", "rate_limited", 429, get_model_name(), logger=app.logger)
        resp = jsonify({"ok": False, "error": "Too many requests. Please wait before testing again."})
        resp.headers["Retry-After"] = str(retry_after)
        return resp, 429

    if not is_ai_configured():
        err_msg, status = _friendly_error(RuntimeError("missing GEMINI_API_KEY environment variable"))
        return jsonify({"ok": False, "ai_connection_status": "not_configured", "ai_verification_scope": "instance_local", "error": err_msg}), status

    try:
        result = ping_gemini()
        outcome = "success" if result["ok"] else "error"
        record_metric("diagnostics_ping", outcome, 200 if result["ok"] else 502, result["model"], total_ms=result["latency_ms"], logger=app.logger)
        return jsonify(
            {
                "ok": result["ok"],
                "ai_connection_status": "verified" if result["ok"] else "failed",
                "ai_verification_scope": "instance_local",
                "model": result["model"],
                "latency_ms": result["latency_ms"],
            }
        )
    except Exception as exc:
        record_ai_verification(False)
        err_msg, status = _friendly_error(exc)
        outcome = "timeout" if status == 504 else "error"
        record_metric("diagnostics_ping", outcome, status, get_model_name(), logger=app.logger)
        app.logger.warning("/api/diagnostics/ping failed with %s (HTTP %d)", type(exc).__name__, status)
        return jsonify({"ok": False, "ai_connection_status": "failed", "ai_verification_scope": "instance_local", "error": err_msg}), status


@app.route("/api/college-data")
def college_data():
    kb = load_college_kb()
    response = jsonify(kb)
    response.headers["Cache-Control"] = "public, max-age=300"
    return response


@app.route("/chat", methods=["POST"])
def chat():
    allowed, retry_after = _check_rate_limit()
    if not allowed:
        record_metric("chat", "rate_limited", 429, get_model_name(), logger=app.logger)
        msg = "Too many messages sent quickly. Please wait a moment and try again."
        resp = jsonify({"error": msg, "reply": msg})
        resp.headers["Retry-After"] = str(retry_after)
        return resp, 429

    started = time.perf_counter()
    message, history, style, subject, error = _parse_chat_payload()
    if error:
        err_msg, status = error
        return jsonify({"error": err_msg, "reply": err_msg}), status

    if not is_ai_configured():
        err_msg, status = _friendly_error(
            RuntimeError("missing GEMINI_API_KEY environment variable")
        )
        app.logger.warning("/chat rejected: GEMINI_API_KEY not configured")
        return jsonify({"error": err_msg, "reply": err_msg}), status

    try:
        reply = ask_gemini(message, history=history, style=style, subject=subject)
        total_ms = round((time.perf_counter() - started) * 1000)
        record_ai_verification(bool(reply), latency_ms=total_ms)
        record_metric("chat", "success" if reply else "error", 200, get_model_name(), total_ms=total_ms, logger=app.logger)
        resp = jsonify({"reply": reply, "total_ms": total_ms, "model": get_model_name()})
        resp.headers["X-Response-Time-Ms"] = str(total_ms)
        return resp
    except Exception as exc:
        total_ms = round((time.perf_counter() - started) * 1000)
        record_ai_verification(False)
        err_msg, status = _friendly_error(exc)
        outcome = "timeout" if status == 504 else "error"
        record_metric("chat", outcome, status, get_model_name(), total_ms=total_ms, logger=app.logger)
        app.logger.warning("/chat failed with %s (HTTP %d)", type(exc).__name__, status)
        return jsonify({"error": err_msg, "reply": err_msg}), status


@app.route("/chat/stream", methods=["POST"])
def chat_stream():
    allowed, retry_after = _check_rate_limit()
    if not allowed:
        record_metric("chat_stream", "rate_limited", 429, get_model_name(), logger=app.logger)
        resp = jsonify({"error": "Too many messages sent quickly. Please wait a moment and try again."})
        resp.headers["Retry-After"] = str(retry_after)
        return resp, 429

    message, history, style, subject, error = _parse_chat_payload()
    if error:
        err_msg, status = error
        return jsonify({"error": err_msg}), status

    if not is_ai_configured():
        err_msg, status = _friendly_error(
            RuntimeError("missing GEMINI_API_KEY environment variable")
        )
        app.logger.warning("/chat/stream rejected: GEMINI_API_KEY not configured")
        return jsonify({"error": err_msg}), status

    def sse_events():
        started = time.perf_counter()
        ttft_ms = None
        emitted = False
        stream_gen = None
        model_name = get_model_name()
        try:
            yield f"data: {json.dumps({'type': 'start', 'model': model_name})}\n\n"
            stream_gen = ask_gemini_stream(message, history=history, style=style, subject=subject)
            for chunk in stream_gen:
                if ttft_ms is None:
                    ttft_ms = round((time.perf_counter() - started) * 1000)
                emitted = True
                yield f"data: {json.dumps({'type': 'chunk', 'text': chunk})}\n\n"
            total_ms = round((time.perf_counter() - started) * 1000)
            if not emitted:
                record_ai_verification(False, latency_ms=total_ms)
                record_metric("chat_stream", "error", 502, model_name, total_ms=total_ms, logger=app.logger)
                yield f"data: {json.dumps({'type': 'error', 'error': 'CampusAI returned an empty reply. Please try rephrasing your question.'})}\n\n"
                return
            record_ai_verification(True, latency_ms=total_ms)
            record_metric("chat_stream", "success", 200, model_name, total_ms=total_ms, ttft_ms=ttft_ms, logger=app.logger)
            yield f"data: {json.dumps({'type': 'done', 'ttft_ms': ttft_ms, 'total_ms': total_ms})}\n\n"
            return
        except GeneratorExit:
            # Client cancelled/closed stream early (e.g., Stop generating or reader.cancel()).
            return
        except Exception as exc:
            total_ms = round((time.perf_counter() - started) * 1000)
            record_ai_verification(False)
            err_msg, status = _friendly_error(exc)
            outcome = "timeout" if status == 504 else "error"
            record_metric("chat_stream", outcome, status, model_name, total_ms=total_ms, ttft_ms=ttft_ms, logger=app.logger)
            app.logger.warning("/chat/stream failed with %s (HTTP %d)", type(exc).__name__, status)
            yield f"data: {json.dumps({'type': 'error', 'error': err_msg, 'status': status})}\n\n"
            return
        finally:
            if stream_gen is not None and hasattr(stream_gen, "close"):
                try:
                    stream_gen.close()
                except Exception:
                    pass

    return Response(
        stream_with_context(sse_events()),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
            "Content-Encoding": "identity",
        },
    )


if __name__ == "__main__":
    app.run(debug=os.getenv("FLASK_DEBUG", "false").lower() == "true", port=5000)
