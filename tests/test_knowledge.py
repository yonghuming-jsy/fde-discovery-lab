"""Grounded retrieval checks for the synthetic FNOL knowledge base."""

import unittest

from knowledge import retrieve_evidence


class EvidenceRetrievalTests(unittest.TestCase):
    def test_unrelated_claim_returns_no_evidence(self):
        claim = {
            "description": "周末天气和电影推荐。", "injury": "无人受伤", "police": "未报警",
            "documents": [],
        }
        self.assertEqual(retrieve_evidence(claim, {"missing_items": [], "risk_signals": []}), [])

    def test_related_claim_returns_bounded_source_with_version(self):
        claim = {
            "description": "事故现场照片还没有收齐。", "injury": "无人受伤", "police": "未报警",
            "documents": [],
        }
        result = retrieve_evidence(claim, {"missing_items": [], "risk_signals": []})
        self.assertGreaterEqual(len(result), 1)
        self.assertLessEqual(len(result), 3)
        self.assertEqual(result[0]["source_id"], "FNOL-OPS-01")
        self.assertIn("version", result[0])


if __name__ == "__main__":
    unittest.main()
