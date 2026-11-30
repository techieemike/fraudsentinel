import json
import unittest

from hybrid_model import ARTIFACT
from hybrid_server import score


class ScoringTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.model = json.loads(ARTIFACT.read_text(encoding="utf-8"))

    def setUp(self):
        self.payload = {"amount": "230.00", "timestamp": "2026-11-14T02:30:00Z"}

    def test_tabular_fallback_has_no_graph_score(self):
        result = score(self.model, self.payload)
        self.assertIsNone(result["graphProbability"])
        self.assertAlmostEqual(result["score"], 100 * result["tabularProbability"])

    def test_graph_uses_observed_neighbor_amounts(self):
        smaller = score(self.model, {**self.payload, "graph": {"deviceId": [20, 50]}})
        larger = score(self.model, {**self.payload, "graph": {"deviceId": [1000, 1200]}})
        self.assertNotEqual(smaller["graphProbability"], larger["graphProbability"])
        self.assertEqual(smaller["tabularProbability"], larger["tabularProbability"])

    def test_non_finite_neighbor_amount_is_rejected(self):
        with self.assertRaises(ValueError):
            score(self.model, {**self.payload, "graph": {"networkId": ["NaN"]}})
