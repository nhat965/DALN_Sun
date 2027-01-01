"""No original files are required for CI."""
from collections import Counter, defaultdict
from decimal import Decimal
import json
import unittest

from packages.dataset_validation import inventory_originals as audit
from packages.dataset_manifest.freshretail import REPO, sha


class OriginalInputs(unittest.TestCase):
    def test_signed_finance_preserves_precision_and_zero_rate_is_indeterminate(self):
        self.assertEqual(audit.money(-2, Decimal("1.015"), Decimal("-2.0300")), "exact")
        self.assertEqual(audit.money(2, Decimal("1.015"), Decimal("2.0200")), "withinCent")
        self.assertEqual(audit.money(2, Decimal("1.015"), Decimal("2.0199")), "larger")
        self.assertEqual(audit.money(1, 0, 0), "zeroRate")
        self.assertEqual(audit.money(None, 1, 0), "missing")

    def test_no_reordering_fill_or_deduplication_and_codes_must_be_bijective(self):
        fields = list(audit.FIELDS[audit.SALES].values())

        def row(channel, amount):
            return [{"sales_channel": channel, "units": amount}.get(k) for k in fields]

        counts = defaultdict(Counter)
        source = [row("a", "1.0000"), row("a", "1.0000"), row("a", None), row("b", "0.0")]
        changed = [row("1", 1), row("1", 1), row("2", 0)]
        result = audit.compare(audit.SALES, source, changed, counts)
        self.assertEqual((result["paired"], result["sourceOnly"], result["differingRows"]), (3, 1, 1))
        self.assertEqual(result["differingValues"]["units"], 1)
        self.assertEqual(audit.mapping(counts["sales_channel"])["ambiguousRows"], 3)
        self.assertFalse(audit.mapping(Counter({("a", "1"): 1, ("b", "1"): 1}))["bijection"])
        self.assertTrue(audit.mapping(Counter({("a", "1"): 2, ("b", "2"): 1}))["bijection"])

    def test_report_bound_to_converter_inputs_and_program(self):
        result = json.loads((REPO/"reports/tasks/inventory_digital_twin_v1/source_validation.json").read_bytes())
        self.assertEqual(sha(audit.PROTOCOL), audit.PIN)
        self.assertEqual(result["protocol"], audit.PIN)
        self.assertEqual(result["implementation"], sha(REPO/"packages/dataset_validation/inventory_originals.py"))
        self.assertEqual(result["scope"], "SOURCE_VALIDATION_ONLY")
        for f in audit.PLAN["files"]:
            name = f["converted"]
            ref = audit.FILES[name]
            r = result["files"][name]
            self.assertEqual(r["originalSha256"], f["sha256"])
            self.assertEqual(r["convertedSha256"], ref["sha256"])
            self.assertEqual(r["paired"] + r["convertedOnly"], ref["rows"])
            if r["ordinalAgreement"]:
                self.assertEqual(r["sourceOnly"] + r["convertedOnly"] + r["differingRows"], 0)
                self.assertFalse(any(r["differingValues"].values()))
                self.assertTrue(all(row["bijection"] for row in result["mappings"][f["dataset"]].values()))
        stock = result["files"][audit.STOCK]
        for key in ("price", "cost"):
            self.assertEqual(sum(stock["valuations"][key].values()), stock["paired"])
            self.assertEqual(sum(stock["valuations"][key + "Negative"].values()), stock["bySign"]["negative"])
