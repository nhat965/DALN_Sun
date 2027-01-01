import unittest

from packages.dataset_validation.inventory_pickup import cadence, contract, verify_windows


class TestPickup(unittest.TestCase):
    def test_registered_contract_and_utc_seconds(self):
        self.assertEqual(contract()["configuration"]["quantity"], "unobserved")
        row = dict(country="us", store_code="R001", config_sku="ABCDE/A", timezone="America/New_York",
                   started_at_utc="2026-01-01T00:00:02Z", ended_at_utc="2026-01-01T00:00:07Z",
                   duration_seconds="5", is_closed="true")
        at = "2026-01-01T00:00:10Z"
        spans, stores, errors = verify_windows([row], at)
        self.assertEqual((len(spans), len(stores), max(errors)), (1, 1, 0.))
        for change in [dict(duration_seconds="99"), dict(is_closed="false"), dict(ended_at_utc=at),
                       dict(started_at_utc="2026-02-31T00:00:00Z")]:
            with self.assertRaises(ValueError):
                verify_windows([{**row, **change}], at)
        with self.assertRaises(ValueError):
            verify_windows([row, row], at)

    def test_aligned_grid_excludes_a_close_and_respects_phase_uncertainty(self):
        measures = {v["seconds"]: v for v in cadence([(0, 5), (1, 4), (4, 2)])}
        self.assertEqual(measures[5]["alignedHits"], 2)
        self.assertAlmostEqual(measures[5]["expectedHits"], 2.2)
        self.assertIsNone(cadence([])[0]["expectedShare"])
