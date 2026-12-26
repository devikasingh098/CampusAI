import json
import logging
import unittest
from unittest.mock import patch

import app as campus_app
from chatbot import observability
from scripts import validate_kb


class _CaptureHandler(logging.Handler):
    def __init__(self):
        super().__init__()
        self.messages = []

    def emit(self, record):
        self.messages.append(record.getMessage())


class ObservabilityTests(unittest.TestCase):
    def setUp(self):
        observability.reset_metrics()
        campus_app.reset_rate_limits()
        campus_app.app.config["TESTING"] = True
        campus_app.app.config["DISABLE_RATE_LIMIT"] = True
        self.client = campus_app.app.test_client()

    def test_metrics_math_and_privacy_safe_log(self):
        logger = logging.getLogger("campusai.test_capture")
        logger.setLevel(logging.INFO)
        handler = _CaptureHandler()
        logger.addHandler(handler)
        try:
            observability.record_metric("chat", "success", 200, "gemini-3.5-flash-lite", total_ms=100, logger=logger)
            observability.record_metric("chat_stream", "success", 200, "gemini-3.5-flash-lite", total_ms=500, ttft_ms=200, logger=logger)
            observability.record_metric("chat", "timeout", 504, "gemini-3.5-flash-lite", total_ms=1500, logger=logger)
            observability.record_metric("chat", "rate_limited", 429, "gemini-3.5-flash-lite", logger=logger)
        finally:
            logger.removeHandler(handler)

        snap = observability.get_metrics_snapshot()
        self.assertEqual(snap["scope"], "instance_local")
        self.assertEqual(snap["requests_total"], 4)
        self.assertEqual(snap["requests_success"], 2)
        self.assertEqual(snap["requests_timeout"], 1)
        self.assertEqual(snap["requests_error"], 1)
        self.assertEqual(snap["requests_rate_limited"], 1)
        self.assertEqual(snap["error_rate"], 0.25)
        self.assertEqual(snap["timeout_rate"], 0.25)
        self.assertEqual(snap["latency_ms"]["p50"], 500)
        self.assertEqual(snap["latency_ms"]["max"], 1500)
        self.assertEqual(snap["ttft_ms"]["samples"], 1)
        self.assertEqual(snap["ttft_ms"]["p50"], 200)

        # Ensure structured JSON logs strictly omit PII / prompts / keys / IPs
        parsed = json.loads(handler.messages[0])
        self.assertEqual(parsed["event"], "campusai_metric")
        self.assertEqual(set(parsed.keys()), {"event", "ts", "endpoint", "outcome", "status", "model", "total_ms", "ttft_ms"})

    def test_health_exposes_instance_local_scope_and_metrics(self):
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini", return_value="Mocked ok"
        ):
            r = self.client.post("/chat", json={"message": "Private student prompt text"})
            self.assertEqual(r.status_code, 200)

        h = self.client.get("/api/health").get_json()
        self.assertEqual(h["ai_verification_scope"], "instance_local")
        self.assertEqual(h["metrics_scope"], "instance_local")
        self.assertEqual(h["metrics"]["requests_total"], 1)
        self.assertEqual(h["metrics"]["requests_success"], 1)
        self.assertNotIn("Private student prompt text", json.dumps(h))


class KbValidatorCliTests(unittest.TestCase):
    def test_live_repo_kb_passes_validation(self):
        data = json.loads(validate_kb.KB_PATH.read_text(encoding="utf-8"))
        errors, unverified = validate_kb.validate_kb(data)
        self.assertEqual(errors, [])
        self.assertGreater(len(unverified), 0)

    def test_verified_without_source_or_with_placeholder_fails(self):
        bad_kb = {
            "schema_version": 2,
            "directory": [
                {
                    "id": "college_identity",
                    "value": "ABC College",
                    "status": "verified",
                    "verified": True,
                    "source_url": None,
                    "last_updated": None,
                }
            ],
            "courses": [],
            "notices": [],
        }
        errors, _ = validate_kb.validate_kb(bad_kb)
        self.assertTrue(any("source_url" in e for e in errors))
        self.assertTrue(any("last_updated" in e for e in errors))
        self.assertTrue(any("placeholder" in e for e in errors))


if __name__ == "__main__":
    unittest.main()
