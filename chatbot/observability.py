"""Privacy-safe, structured operational metrics for CampusAI.

Tracks aggregate counters and bounded latency distributions in memory per
warm serverless instance, and emits one-line JSON events to the logger so
Vercel Function Logs capture telemetry across all instances.

NEVER pass API keys, student prompts, conversation history, responses, or IPs.
"""

import json
import logging
import math
import threading
import time
from collections import deque
from typing import Any, Deque, Dict, Optional

MAX_SAMPLES = 200

_lock = threading.Lock()
_started_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
_counters: Dict[str, int] = {
    "requests_total": 0,
    "requests_success": 0,
    "requests_error": 0,
    "requests_timeout": 0,
    "requests_rate_limited": 0,
}
_by_endpoint: Dict[str, int] = {
    "chat": 0,
    "chat_stream": 0,
    "diagnostics_ping": 0,
}
_latency_samples: Deque[int] = deque(maxlen=MAX_SAMPLES)
_ttft_samples: Deque[int] = deque(maxlen=MAX_SAMPLES)

_metric_logger = logging.getLogger("campusai.metrics")


def _percentile(sorted_vals: list[int], pct: float) -> Optional[int]:
    if not sorted_vals:
        return None
    idx = max(0, min(len(sorted_vals) - 1, math.ceil((pct / 100.0) * len(sorted_vals)) - 1))
    return sorted_vals[idx]


def _dist_summary(samples: Deque[int]) -> Dict[str, Optional[float]]:
    if not samples:
        return {"samples": 0, "avg": None, "p50": None, "p95": None, "max": None}
    vals = sorted(samples)
    return {
        "samples": len(vals),
        "avg": round(sum(vals) / len(vals)),
        "p50": _percentile(vals, 50),
        "p95": _percentile(vals, 95),
        "max": vals[-1],
    }


def record_metric(
    endpoint: str,
    outcome: str,
    status_code: int,
    model: str,
    total_ms: Optional[int] = None,
    ttft_ms: Optional[int] = None,
    logger: Optional[logging.Logger] = None,
) -> Dict[str, Any]:
    """Record aggregate counters/latencies and emit a privacy-safe JSON log line."""
    safe_endpoint = endpoint if endpoint in _by_endpoint else "other"
    safe_outcome = outcome if outcome in ("success", "error", "timeout", "rate_limited") else "error"

    with _lock:
        _counters["requests_total"] += 1
        if safe_endpoint in _by_endpoint:
            _by_endpoint[safe_endpoint] += 1

        if safe_outcome == "success":
            _counters["requests_success"] += 1
        elif safe_outcome == "timeout":
            _counters["requests_timeout"] += 1
            _counters["requests_error"] += 1
        elif safe_outcome == "rate_limited":
            _counters["requests_rate_limited"] += 1
        else:
            _counters["requests_error"] += 1

        if total_ms is not None and total_ms >= 0:
            _latency_samples.append(int(total_ms))
        if ttft_ms is not None and ttft_ms >= 0:
            _ttft_samples.append(int(ttft_ms))

    event = {
        "event": "campusai_metric",
        "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "endpoint": safe_endpoint,
        "outcome": safe_outcome,
        "status": int(status_code),
        "model": str(model or "unknown")[:64],
        "total_ms": int(total_ms) if total_ms is not None else None,
        "ttft_ms": int(ttft_ms) if ttft_ms is not None else None,
    }
    target_logger = logger or _metric_logger
    target_logger.info(json.dumps(event, separators=(",", ":")))
    return event


def get_metrics_snapshot() -> Dict[str, Any]:
    """Return a privacy-safe snapshot of this warm instance's operational metrics."""
    with _lock:
        total = _counters["requests_total"]
        errors = _counters["requests_error"]
        timeouts = _counters["requests_timeout"]
        return {
            "scope": "instance_local",
            "instance_started_at": _started_at,
            "requests_total": total,
            "requests_success": _counters["requests_success"],
            "requests_error": errors,
            "requests_timeout": timeouts,
            "requests_rate_limited": _counters["requests_rate_limited"],
            "error_rate": round(errors / total, 4) if total > 0 else 0.0,
            "timeout_rate": round(timeouts / total, 4) if total > 0 else 0.0,
            "by_endpoint": dict(_by_endpoint),
            "latency_ms": _dist_summary(_latency_samples),
            "ttft_ms": _dist_summary(_ttft_samples),
        }


def reset_metrics() -> None:
    """Clear in-memory counters/samples (for automated tests)."""
    with _lock:
        for k in _counters:
            _counters[k] = 0
        for k in _by_endpoint:
            _by_endpoint[k] = 0
        _latency_samples.clear()
        _ttft_samples.clear()
