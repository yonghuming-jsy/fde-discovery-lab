"""Security boundaries of the local FNOL server."""

import http.client
import gzip
import io
import json
import threading
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

import server


WORKBUDDY_ORIGIN = "https://calder-claims-desk.app.workbuddy.host"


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

    def claim_request(self, headers=None, claim=None):
        sample = {
            "claimant": "演示客户", "policyNumber": "DEMO-001", "lossDate": "2026-12-03",
            "location": "演示地点", "injury": "无人受伤", "police": "未报警",
            "description": "低速追尾，没有人员受伤。", "documents": [
                "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"
            ],
        }
        body = json.dumps({"claim": sample if claim is None else claim}).encode("utf-8")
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
        self.assertIn(b"./favicon.svg", html)
        self.assertIn(b'http-equiv="Content-Security-Policy"', html)
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        self.assertEqual(headers["X-Content-Type-Options"], "nosniff")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn("script-src 'self'", headers["Content-Security-Policy"])
        self.assertNotIn("unsafe-inline", headers["Content-Security-Policy"])
        for path in ("/app.js", "/app.css", "/pricing.js", "/favicon.svg"):
            asset_status, asset_headers, _asset = self.request("GET", path)
            self.assertEqual(asset_status, 200)
            self.assertEqual(asset_headers["Cache-Control"], "public, max-age=3600, must-revalidate")
        compressed_status, compressed_headers, compressed_body = self.request(
            "GET", "/app.js", headers={"Accept-Encoding": "gzip"}
        )
        self.assertEqual(compressed_status, 200)
        self.assertEqual(compressed_headers["Content-Encoding"], "gzip")
        self.assertIn("Accept-Encoding", compressed_headers["Vary"])
        self.assertIn(b"function runAnalysis", gzip.decompress(compressed_body))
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

    def test_workbuddy_private_network_preflight_is_scoped(self):
        headers = {
            "Origin": WORKBUDDY_ORIGIN,
            "Sec-Fetch-Site": "cross-site",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-calder-request",
            "Access-Control-Request-Private-Network": "true",
        }
        status, response_headers, _data = self.request("OPTIONS", "/api/triage", headers=headers)
        self.assertEqual(status, 204)
        self.assertEqual(response_headers["Access-Control-Allow-Origin"], WORKBUDDY_ORIGIN)
        self.assertEqual(response_headers["Access-Control-Allow-Private-Network"], "true")
        self.assertIn("POST", response_headers["Access-Control-Allow-Methods"])

        headers["Origin"] = "https://evil.example"
        self.assertEqual(self.request("OPTIONS", "/api/triage", headers=headers)[0], 403)

    def test_workbuddy_can_check_local_model_health(self):
        headers = {
            "Origin": WORKBUDDY_ORIGIN,
            "Sec-Fetch-Site": "cross-site",
            "X-Calder-Request": "health",
        }
        with patch.object(server, "check_ollama", return_value=(True, ["qwen3.5:0.8b"])):
            status, response_headers, data = self.request("GET", "/api/health", headers=headers)
        self.assertEqual(status, 200)
        self.assertEqual(response_headers["Access-Control-Allow-Origin"], WORKBUDDY_ORIGIN)
        self.assertEqual(json.loads(data)["model"], "qwen3.5:0.8b")

    def test_workbuddy_can_send_synthetic_triage_to_local_model(self):
        sample = {
            "claimant": "演示客户", "policyNumber": "DEMO-001", "lossDate": "2026-12-03",
            "location": "演示地点", "injury": "无人受伤", "police": "未报警",
            "description": "低速追尾，没有人员受伤。", "documents": [
                "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"
            ],
        }
        headers = {
            "Origin": WORKBUDDY_ORIGIN,
            "Sec-Fetch-Site": "cross-site",
            "Content-Type": "application/json",
            "X-Calder-Request": "triage",
        }
        body = json.dumps({"claim": sample}).encode("utf-8")
        with patch.object(server, "call_ollama", return_value=({"summary": "演示"}, {"input_tokens": 1, "output_tokens": 1})) as model:
            status, response_headers, data = self.request("POST", "/api/triage", body, headers)
        self.assertEqual(status, 200)
        self.assertEqual(response_headers["Access-Control-Allow-Origin"], WORKBUDDY_ORIGIN)
        self.assertEqual(json.loads(data)["mode"], "ollama")
        model.assert_called_once()

    def test_workbuddy_origin_requires_cross_site_fetch_metadata(self):
        headers = {
            "Origin": WORKBUDDY_ORIGIN,
            "Sec-Fetch-Site": "same-origin",
            "X-Calder-Request": "health",
        }
        self.assertEqual(self.request("GET", "/api/health", headers=headers)[0], 403)
        self.assertEqual(self.request("GET", "/api/health", headers={"X-Calder-Request": "health"})[0], 403)

    def test_same_origin_json_reaches_model(self):
        with patch.object(server, "call_ollama", return_value=({"summary": "演示"}, {"input_tokens": 123, "output_tokens": 45})) as model:
            status, _headers, data = self.claim_request()
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(data)["mode"], "ollama")
        self.assertEqual(json.loads(data)["usage"], {"input_tokens": 123, "output_tokens": 45})
        self.assertEqual([item["step"] for item in json.loads(data)["trace"]], ["input", "screen", "retrieve", "model", "guardrail", "review"])
        model.assert_called_once()

    def test_model_failure_uses_screened_fallback(self):
        incomplete_documents = {
            "claimant": "演示客户", "policyNumber": "DEMO-001", "lossDate": "2026-12-03",
            "location": "演示地点", "injury": "无人受伤", "police": "未报警",
            "description": "低速追尾，没有人员受伤。", "documents": ["驾驶证信息"],
        }
        with patch.object(server, "call_ollama", side_effect=RuntimeError("model unavailable")):
            status, _headers, data = self.claim_request(claim=incomplete_documents)
        result = json.loads(data)
        self.assertEqual(status, 200)
        self.assertEqual(result["mode"], "rules")
        self.assertEqual(result["trace"][3], {"step": "model", "status": "fallback"})
        self.assertEqual(result["analysis"]["recommended_queue"], "车险材料补充")

    def test_missing_required_fields_are_rejected_before_model_call(self):
        with patch.object(server, "call_ollama") as model:
            status, _headers, data = self.claim_request(claim={"claimant": "演示客户"})
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(data)["fields"], ["保单号", "出险日期", "事故地点", "事故经过"])
        model.assert_not_called()

    def test_overlong_text_is_rejected_before_model_call(self):
        claim = {
            "claimant": "演示客户", "policyNumber": "DEMO-001", "lossDate": "2026-12-03",
            "location": "演示地点", "injury": "无人受伤", "police": "未报警",
            "description": "字" * (server.MAX_TEXT_LENGTH + 1), "documents": [],
        }
        with patch.object(server, "call_ollama") as model:
            status, _headers, data = self.claim_request(claim=claim)
        self.assertEqual(status, 400)
        self.assertIn("超过长度限制", json.loads(data)["error"])
        model.assert_not_called()

    def test_oversized_request_body_is_rejected_before_model_call(self):
        body = b"{" + b" " * server.MAX_BODY_BYTES + b"}"
        headers = {
            "Origin": f"http://127.0.0.1:{self.port}",
            "Content-Type": "application/json; charset=utf-8",
            "X-Calder-Request": "triage",
        }
        with patch.object(server, "call_ollama") as model:
            status, _headers, data = self.request("POST", "/api/triage", body, headers)
        self.assertEqual(status, 413)
        self.assertEqual(json.loads(data)["error"], "request size is invalid")
        model.assert_not_called()

    def test_malformed_utf8_is_rejected_without_model_call(self):
        body = b'{"claim": "\xff"}'
        headers = {
            "Origin": f"http://127.0.0.1:{self.port}",
            "Content-Type": "application/json; charset=utf-8",
            "X-Calder-Request": "triage",
        }
        with patch.object(server, "call_ollama") as model:
            status, _headers, _data = self.request("POST", "/api/triage", body, headers)
        self.assertEqual(status, 400)
        model.assert_not_called()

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

    def test_qwen35_think_level_is_sent_to_ollama(self):
        claim = server.normalize_claim({"claimant": "演示客户"})
        response = {"message": {"content": "{}"}}
        with patch.object(server, "OLLAMA_THINK", "low"), patch.object(
            server.OLLAMA_OPENER, "open", return_value=io.BytesIO(json.dumps(response).encode("utf-8"))
        ) as opener:
            server.call_ollama(claim, server.rule_screen(claim))
        request = opener.call_args.args[0]
        self.assertEqual(json.loads(request.data.decode("utf-8"))["think"], "low")

    def test_qwen35_thinking_can_be_disabled_with_boolean_false(self):
        claim = server.normalize_claim({"claimant": "演示客户"})
        response = {"message": {"content": "{}"}}
        with patch.object(server, "OLLAMA_THINK", "false"), patch.object(
            server.OLLAMA_OPENER, "open", return_value=io.BytesIO(json.dumps(response).encode("utf-8"))
        ) as opener:
            server.call_ollama(claim, server.rule_screen(claim))
        request = opener.call_args.args[0]
        self.assertIs(json.loads(request.data.decode("utf-8"))["think"], False)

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
