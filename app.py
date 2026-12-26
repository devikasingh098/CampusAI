import hashlib
import json
import os
import time
from flask import Flask, Response, jsonify, render_template, request, stream_with_context

from chatbot.gemini import (
    MAX_MESSAGE_CHARS,
    ask_gemini,
    ask_gemini_stream,
    get_model_name,
    is_ai_configured,
    load_college_data,
)

app = Flask(__name__)
app.config["JSON_SORT_KEYS"] = False
app.config["SEND_FILE_MAX_AGE_DEFAULT"] = 86400  # 1 day cache for static assets

# Compute lightweight asset version hash once on startup for reliable cache busting
_ASSET_VERSION = "2.0.0"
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


def _friendly_error(exc: Exception) -> tuple[str, int]:
    """Map backend/SDK errors to clear messages and accurate HTTP status codes."""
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
    style = data.get("style", "concise")
    if style not in ("concise", "detailed", "coach"):
        style = "concise"
    subject = data.get("subject", "General")
    if not isinstance(subject, str):
        subject = "General"
    subject = subject.strip()[:60] or "General"
    return message, history, style, subject, None


@app.after_request
def add_headers(response: Response) -> Response:
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "public, max-age=86400, stale-while-revalidate=604800"
    elif request.path.startswith("/api/health"):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.route("/")
@app.route("/chat")
@app.route("/history")
@app.route("/courses")
@app.route("/notices")
@app.route("/settings")
def home():
    college = load_college_data()
    return render_template(
        "index.html",
        asset_version=_ASSET_VERSION,
        college_name=college.get("college_name", "ABC College"),
        college_data=college,
        ai_configured=is_ai_configured(),
        model_name=get_model_name(),
    )


@app.route("/api/health")
def health():
    college = load_college_data()
    return jsonify(
        {
            "status": "ok",
            "ai_configured": is_ai_configured(),
            "streaming": True,
            "model": get_model_name(),
            "college_name": college.get("college_name", "ABC College"),
            "kb_loaded": bool(college),
        }
    )


@app.route("/api/college-data")
def college_data():
    data = load_college_data()
    response = jsonify(data)
    response.headers["Cache-Control"] = "public, max-age=300"
    return response


@app.route("/chat", methods=["POST"])
def chat():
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
        resp = jsonify({"reply": reply, "total_ms": total_ms, "model": get_model_name()})
        resp.headers["X-Response-Time-Ms"] = str(total_ms)
        return resp
    except Exception as exc:
        err_msg, status = _friendly_error(exc)
        app.logger.exception("Error in /chat: %s", exc)
        return jsonify({"error": err_msg, "reply": err_msg}), status


@app.route("/chat/stream", methods=["POST"])
def chat_stream():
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
        try:
            yield f"data: {json.dumps({'type': 'start', 'model': get_model_name()})}\n\n"
            stream_gen = ask_gemini_stream(message, history=history, style=style, subject=subject)
            for chunk in stream_gen:
                if ttft_ms is None:
                    ttft_ms = round((time.perf_counter() - started) * 1000)
                emitted = True
                yield f"data: {json.dumps({'type': 'chunk', 'text': chunk})}\n\n"
            total_ms = round((time.perf_counter() - started) * 1000)
            if not emitted:
                yield f"data: {json.dumps({'type': 'error', 'error': 'CampusAI returned an empty reply. Please try rephrasing your question.'})}\n\n"
                return
            yield f"data: {json.dumps({'type': 'done', 'ttft_ms': ttft_ms, 'total_ms': total_ms})}\n\n"
            return
        except GeneratorExit:
            # Client cancelled/closed stream early (e.g., Stop generating or reader.cancel()).
            return
        except Exception as exc:
            err_msg, status = _friendly_error(exc)
            app.logger.exception("Error in /chat/stream: %s", exc)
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
