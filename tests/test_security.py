"""Security boundaries of the local FNOL server."""

import http.client
import io
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

import server


class LocalServerSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.port = cls.httpd.server_port
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        data = response.read()
        result = response.status, dict(response.getheaders()), data
        connection.close()
        return result

    def claim_request(self, headers=None):
        body = json.dumps({"claim": {"claimant": "演示客户"}}).encode("utf-8")
        trusted = {
            "Origin": f"http://127.0.0.1:{self.port}",
            "Content-Type": "application/json",
            "X-Calder-Request": "triage",
        }
        trusted.update(headers or {})
        return self.request("POST", "/api/triage", body, trusted)

    def test_host_and_static_security_headers(self):
        status, headers, html = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"./app.js", html)
        self.assertIn(b"./app.css", html)
        self.assertIn(b'http-equiv="Content-Security-Policy"', html)
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("script-src 'self'", headers["Content-Security-Policy"])
        self.assertNotIn("unsafe-inline", headers["Content-Security-Policy"])
        for path in ("/app.js", "/app.css", "/pricing.js"):
            self.assertEqual(self.request("GET", path)[0], 200)
        self.assertEqual(self.request("GET", "/server.py")[0], 404)
        self.assertEqual(self.request("GET", "/", headers={"Host": "evil.example"})[0], 403)

    def test_cross_site_or_form_posts_never_reach_model(self):
        with patch.object(server, "call_ollama") as model:
            self.assertEqual(self.claim_request({"Origin": "https://evil.example"})[0], 403)
            self.assertEqual(self.claim_request({"Origin": ""})[0], 403)
            self.assertEqual(self.claim_request({"Sec-Fetch-Site": "cross-site"})[0], 403)
            self.assertEqual(self.claim_request({"Host": "evil.example"})[0], 403)
            self.assertEqual(self.claim_request({"Content-Type": "text/plain"})[0], 415)
            self.assertEqual(self.claim_request({"X-Calder-Request": ""})[0], 403)
            model.assert_not_called()

    def test_same_origin_json_reaches_model(self):
        with patch.object(server, "call_ollama", return_value=({"summary": "演示"}, {"input_tokens": 123, "output_tokens": 45})) as model:
            status, _headers, data = self.claim_request()
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)["mode"], "ollama")
        self.assertEqual(json.loads(data)["usage"], {"input_tokens": 123, "output_tokens": 45})
        self.assertEqual([item["step"] for item in json.loads(data)["trace"]], ["input", "screen", "model", "guardrail", "review"])
        model.assert_called_once()

    def test_model_failure_uses_screened_fallback(self):
        with patch.object(server, "call_ollama", side_effect=RuntimeError("model unavailable")):
            status, _headers, data = self.claim_request()
        result = json.loads(data)
        self.assertEqual(status, 200)
        self.assertEqual(result["mode"], "rules")
        self.assertEqual(result["trace"][2], {"step": "model", "status": "fallback"})
        self.assertEqual(result["analysis"]["recommended_queue"], "车险材料补充")

    def test_ollama_usage_is_taken_from_model_response(self):
        claim = server.normalize_claim({"claimant": "演示客户"})
        response = {"message": {"content": "{}"}, "prompt_eval_count": 432, "eval_count": 87}
        with patch.object(server.OLLAMA_OPENER, "open", return_value=io.BytesIO(json.dumps(response).encode("utf-8"))):
            _analysis, usage = server.call_ollama(claim, server.rule_screen(claim))
        self.assertEqual(usage, {"input_tokens": 432, "output_tokens": 87})
        response["prompt_eval_count"] = True
        with patch.object(server.OLLAMA_OPENER, "open", return_value=io.BytesIO(json.dumps(response).encode("utf-8"))):
            _analysis, usage = server.call_ollama(claim, server.rule_screen(claim))
        self.assertIsNone(usage)

    def test_ollama_url_cannot_send_claims_to_remote_host(self):
        for url in (
            "https://127.0.0.1:11434",
            "http://example.com:11434",
            "http://localhost:11434/redirect",
            "http://localhost:11434@evil.example:11434",
        ):
            with self.subTest(url=url), self.assertRaises(ValueError):
                server.local_ollama_url(url)
        self.assertEqual(server.local_ollama_url("http://localhost:11434/"), "http://localhost:11434")


if __name__ == "__main__":
    unittest.main()
