"""End-to-end harness decisions with mocked model output."""

import unittest
from unittest.mock import Mock

import server
from harness import FnolHarness


class FnolHarnessTests(unittest.TestCase):
    def claim(self, **changes):
        base = {
            "claimant": "演示客户", "policyNumber": "DEMO-001", "lossDate": "2026-12-03",
            "location": "演示地点", "injury": "无人受伤", "police": "未报警",
            "description": "低速追尾，没有人员受伤。", "documents": [
                "驾驶证信息", "行驶证信息", "事故现场照片", "车辆受损照片"
            ],
        }
        return server.normalize_claim({**base, **changes})

    def test_safety_tool_overrides_model_and_keeps_trace_private(self):
        generate = Mock(return_value=({
            "summary": "模型认为可直接初审", "urgency": "常规",
            "recommended_queue": "车险初审", "missing_items": [], "risk_signals": [],
            "customer_message": "您好，我们会继续核对。",
        }, {"input_tokens": 500, "output_tokens": 100}))
        claim = self.claim(injury="有人受伤", description="乘客受伤，需要急救。")
        run = FnolHarness(server.rule_screen, generate, server.guardrail_analysis).run(claim)
        self.assertEqual(run["mode"], "ollama")
        self.assertEqual(run["analysis"]["urgency"], "紧急")
        self.assertEqual(run["analysis"]["recommended_queue"], "紧急人工复核")
        self.assertEqual(generate.call_count, 1)
        self.assertEqual(run["trace"][-1], {"step": "review", "status": "pending"})
        self.assertNotIn("乘客受伤", str(run["trace"]))

    def test_prohibited_model_decision_is_replaced(self):
        generate = Mock(return_value=({
            "summary": "已经批准赔付", "urgency": "常规",
            "recommended_queue": "车险初审", "missing_items": [], "risk_signals": [],
            "customer_message": "已赔付 2000 元。",
        }, None))
        run = FnolHarness(server.rule_screen, generate, server.guardrail_analysis).run(self.claim())
        self.assertNotIn("批准赔付", run["analysis"]["summary"])
        self.assertNotIn("2000", run["analysis"]["customer_message"])

    def test_model_cannot_escalate_routine_case_or_replace_summary_with_role_name(self):
        generate = Mock(return_value=({
            "summary": "卡尔德保险首次报案（FNOL）材料整理助手",
            "urgency": "紧急", "recommended_queue": "紧急人工复核",
            "missing_items": [], "risk_signals": [],
            "customer_message": "您好，我们会继续核对。",
        }, {"input_tokens": 500, "output_tokens": 100}))
        claim = self.claim()
        rules = server.rule_screen(claim)
        run = FnolHarness(server.rule_screen, generate, server.guardrail_analysis).run(claim)
        self.assertEqual(run["analysis"]["urgency"], rules["urgency"])
        self.assertEqual(run["analysis"]["recommended_queue"], rules["recommended_queue"])
        self.assertEqual(run["analysis"]["summary"], rules["summary"])

    def test_invalid_model_response_falls_back_without_retry(self):
        generate = Mock(side_effect=RuntimeError("invalid JSON"))
        run = FnolHarness(server.rule_screen, generate, server.guardrail_analysis).run(self.claim())
        self.assertEqual(run["mode"], "rules")
        self.assertIsNone(run["usage"])
        self.assertEqual(run["trace"][3], {"step": "model", "status": "fallback"})
        self.assertEqual(generate.call_count, 1)
        self.assertEqual(run["analysis"]["recommended_queue"], "车险初审")


if __name__ == "__main__":
    unittest.main()
