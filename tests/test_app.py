import json
import os
import threading
import time
import unittest
from unittest.mock import patch

import httpx2
from werkzeug.serving import make_server

import app as campus_app
from chatbot import gemini


class _TrackingStream:
    def __init__(self, chunks, fail_after=None, delay=0.0):
        self._chunks = chunks
        self._fail_after = fail_after
        self._delay = delay
        self.closed = False

    def __iter__(self):
        for i, chunk in enumerate(self._chunks):
            if self._delay:
                time.sleep(self._delay)
            if self._fail_after is not None and i == self._fail_after:
                raise RuntimeError("429 RESOURCE_EXHAUSTED simulated quota error")
            yield chunk

    def close(self):
        self.closed = True


class AppRoutesAndSecurityTests(unittest.TestCase):
    def setUp(self):
        campus_app.app.config["TESTING"] = True
        campus_app.app.config["DISABLE_RATE_LIMIT"] = True
        campus_app.reset_rate_limits()
        self.client = campus_app.app.test_client()

    def tearDown(self):
        campus_app.app.config["DISABLE_RATE_LIMIT"] = False
        campus_app.reset_rate_limits()

    def test_spa_routes_and_security_headers(self):
        for path in ("/", "/chat", "/history", "/courses", "/notices", "/settings"):
            resp = self.client.get(path)
            self.assertEqual(resp.status_code, 200, path)
            self.assertEqual(resp.headers.get("X-Content-Type-Options"), "nosniff")
            self.assertEqual(resp.headers.get("X-Frame-Options"), "DENY")
            self.assertEqual(resp.headers.get("Referrer-Policy"), "strict-origin-when-cross-origin")
            self.assertIn("script-src 'self'", resp.headers.get("Content-Security-Policy", ""))
            self.assertIn("camera=()", resp.headers.get("Permissions-Policy", ""))
            body = resp.data.decode("utf-8")
            self.assertIn('type="application/json" id="campusaiBootstrap"', body)
            self.assertNotIn("window.__CAMPUSAI_BOOTSTRAP__", body)

    def test_static_and_api_cache_headers(self):
        css = self.client.get("/static/css/style.css")
        self.assertEqual(css.status_code, 200)
        self.assertIn("max-age=86400", css.headers.get("Cache-Control", ""))

        health = self.client.get("/api/health")
        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.headers.get("Cache-Control"), "no-store")

        kb = self.client.get("/api/college-data")
        self.assertEqual(kb.status_code, 200)
        self.assertIn("max-age=300", kb.headers.get("Cache-Control", ""))

    def test_error_handlers_404_405_413(self):
        r404_html = self.client.get("/does-not-exist")
        self.assertEqual(r404_html.status_code, 404)

        r404_api = self.client.get("/api/does-not-exist")
        self.assertEqual(r404_api.status_code, 404)
        self.assertIn("error", r404_api.get_json())

        r405 = self.client.get("/api/diagnostics/ping")
        self.assertEqual(r405.status_code, 405)
        self.assertIn("error", r405.get_json())

        oversized = json.dumps({"message": "x" * (140 * 1024)})
        r413 = self.client.post("/chat", data=oversized, content_type="application/json")
        self.assertEqual(r413.status_code, 413)
        self.assertIn("error", r413.get_json())

    def test_chat_payload_validation(self):
        bad_cases = [
            {"message": "   "},
            {"message": 42},
            {"message": "a" * (gemini.MAX_MESSAGE_CHARS + 1)},
        ]
        for payload in bad_cases:
            r = self.client.post("/chat", json=payload)
            self.assertEqual(r.status_code, 400, payload)
            self.assertIn("error", r.get_json())

        r_bad_json = self.client.post("/chat", data="{not-json", content_type="application/json")
        self.assertEqual(r_bad_json.status_code, 400)

        r_array = self.client.post("/chat", data="[1,2,3]", content_type="application/json")
        self.assertEqual(r_array.status_code, 400)

    def test_missing_api_key_returns_503_honestly(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}, clear=False):
            h = self.client.get("/api/health").get_json()
            self.assertEqual(h["status"], "ok")
            self.assertFalse(h["ai_configured"])
            self.assertEqual(h["ai_connection_status"], "not_configured")

            r_sync = self.client.post("/chat", json={"message": "Hi"})
            self.assertEqual(r_sync.status_code, 503)

            r_stream = self.client.post("/chat/stream", json={"message": "Hi"})
            self.assertEqual(r_stream.status_code, 503)

            r_ping = self.client.post("/api/diagnostics/ping")
            self.assertEqual(r_ping.status_code, 503)
            self.assertFalse(r_ping.get_json()["ok"])

    def test_health_does_not_fake_live_connectivity(self):
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key-for-unit-test"}, clear=False):
            with gemini._probe_lock:
                gemini._last_ai_verification.update({"state": "untested", "checked_at": None, "latency_ms": None})
            h = self.client.get("/api/health").get_json()
            self.assertTrue(h["ai_configured"])
            self.assertEqual(h["ai_connection_status"], "untested")
            self.assertNotIn("fake-key-for-unit-test", json.dumps(h))

    def test_diagnostics_ping_mocked(self):
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app,
            "ping_gemini",
            return_value={"ok": True, "model": "gemini-3.5-flash-lite", "latency_ms": 123},
        ):
            r = self.client.post("/api/diagnostics/ping")
            self.assertEqual(r.status_code, 200)
            body = r.get_json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["ai_connection_status"], "verified")
            self.assertEqual(body["latency_ms"], 123)

        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ping_gemini", side_effect=RuntimeError("401 invalid API key AIzaSecret123")
        ):
            r_err = self.client.post("/api/diagnostics/ping")
            self.assertEqual(r_err.status_code, 502)
            text = r_err.data.decode("utf-8")
            self.assertNotIn("AIzaSecret123", text)
            self.assertEqual(r_err.get_json()["ai_connection_status"], "failed")

    def test_sync_chat_mocked_and_error_sanitization(self):
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini", return_value="Mocked answer"
        ):
            r = self.client.post("/chat", json={"message": "Hello", "style": "coach", "subject": "Python"})
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.get_json()["reply"], "Mocked answer")
            self.assertIsNotNone(r.headers.get("X-Response-Time-Ms"))

        for exc, expected_code in (
            (RuntimeError("429 quota exceeded"), 429),
            (RuntimeError("403 permission denied AIzaLeak"), 502),
            (RuntimeError("504 deadline exceeded timeout"), 504),
            (RuntimeError("unexpected internal secret=/etc/passwd"), 502),
        ):
            with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
                campus_app, "ask_gemini", side_effect=exc
            ):
                r = self.client.post("/chat", json={"message": "Test"})
                self.assertEqual(r.status_code, expected_code)
                raw = r.data.decode("utf-8")
                self.assertNotIn("AIzaLeak", raw)
                self.assertNotIn("/etc/passwd", raw)
                self.assertNotIn("Traceback", raw)

    def test_rate_limiter_enforced_with_retry_after(self):
        campus_app.app.config["DISABLE_RATE_LIMIT"] = False
        campus_app.reset_rate_limits()
        with patch.object(campus_app, "RATE_LIMIT_MAX", 3), patch.object(
            campus_app, "is_ai_configured", return_value=True
        ), patch.object(campus_app, "ask_gemini", return_value="ok"):
            for _ in range(3):
                r = self.client.post("/chat", json={"message": "Hi"}, headers={"X-Forwarded-For": "203.0.113.9"})
                self.assertEqual(r.status_code, 200)
            blocked = self.client.post("/chat", json={"message": "Hi"}, headers={"X-Forwarded-For": "203.0.113.9"})
            self.assertEqual(blocked.status_code, 429)
            self.assertIsNotNone(blocked.headers.get("Retry-After"))


class RealHttpSseLifecycleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        campus_app.app.config["DISABLE_RATE_LIMIT"] = True
        cls.server = make_server("127.0.0.1", 0, campus_app.app, threaded=True)
        cls.port = cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        campus_app.app.config["DISABLE_RATE_LIMIT"] = False

    def _collect_sse(self, payload, stop_after_chunks=None):
        events = []
        headers = {}
        with httpx2.stream("POST", f"{self.base}/chat/stream", json=payload, timeout=10.0) as r:
            headers = dict(r.headers)
            for line in r.iter_lines():
                if not line or not line.startswith("data:"):
                    continue
                evt = json.loads(line[5:].strip())
                events.append(evt)
                if stop_after_chunks is not None:
                    seen = sum(1 for e in events if e.get("type") == "chunk")
                    if seen >= stop_after_chunks:
                        break
        return headers, events

    def test_normal_sse_headers_and_closure(self):
        s = _TrackingStream(["Hello ", "CampusAI"])
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini_stream", return_value=s
        ):
            hdrs, evts = self._collect_sse({"message": "Hi"})
        self.assertIn("text/event-stream", hdrs.get("content-type", ""))
        self.assertEqual(hdrs.get("x-accel-buffering"), "no")
        self.assertEqual(hdrs.get("content-encoding"), "identity")
        self.assertNotEqual(hdrs.get("connection", "").lower(), "keep-alive")
        self.assertEqual([e["type"] for e in evts], ["start", "chunk", "chunk", "done"])
        self.assertTrue(s.closed)

    def test_empty_stream_returns_error_event(self):
        s = _TrackingStream([])
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini_stream", return_value=s
        ):
            _, evts = self._collect_sse({"message": "Empty"})
        self.assertEqual([e["type"] for e in evts], ["start", "error"])
        self.assertTrue(s.closed)

    def test_mid_stream_error_and_early_cancel_close_upstream(self):
        s_err = _TrackingStream(["Partial "], fail_after=0)
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini_stream", return_value=s_err
        ):
            _, evts = self._collect_sse({"message": "Err"})
        self.assertEqual(evts[-1]["type"], "error")
        self.assertEqual(evts[-1]["status"], 429)
        self.assertTrue(s_err.closed)

        s_cancel = _TrackingStream(["a", "b", "c", "d", "e"], delay=0.04)
        with patch.object(campus_app, "is_ai_configured", return_value=True), patch.object(
            campus_app, "ask_gemini_stream", return_value=s_cancel
        ):
            self._collect_sse({"message": "Cancel"}, stop_after_chunks=2)
        time.sleep(0.15)
        self.assertTrue(s_cancel.closed)


if __name__ == "__main__":
    unittest.main()
