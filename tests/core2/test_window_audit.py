"""R12. Kiểm riêng toàn bộ mốc nhầm của từng người, kể cả pha khác 0."""
import random
from unittest import TestCase

from scripts.core2 import window_audit as audit, followup


class TestWindowAudit(TestCase):
    def test_first_fault_at_phase_one(self):
        old = [[]]+[[dict(id="a")]]+[[dict(id="b")] for _ in range(150)]
        new = [[]]+[[dict(id="a")] for _ in range(151)]
        truth = [[dict(id=z) for z in "xy"] for _ in old]
        hits = [{}]+[{0: "x"}]+[{0: "y"} for _ in range(150)]
        record = audit.history(new, old, hits, truth, 150)["P01"]
        self.assertEqual(record["phases"][0]["other"], 0)
        self.assertEqual(record["phases"][1]["other"], 150)
        self.assertEqual(record["events"], [dict(start=1, lag=1, cause="new_different", bridgeLag=1, wrong=150)])

    def test_changed_wrong_customer(self):
        old = [[dict(id="a")], [dict(id="a"), dict(id="b")]]
        new = [old[0], list(reversed(old[1]))]
        hits = [{0: "x"}, {0: "y", 1: "z"}]
        truth = [[dict(id=z) for z in "xyz"] for _ in new]
        v = audit.history(new, old, hits, truth, 1)["P01"]
        self.assertEqual(v["phases"][0]["redirected_different"], 1)
        self.assertEqual(v["events"][0]["cause"], "redirected_different")

    def test_random_first_mismatch_against_scalar(self):
        rng = random.Random(2912)
        horizon = 6
        for _ in range(16):
            truth, hits, old, new = [], [], [], []
            for t in range(27):
                persons = rng.sample("abcd", rng.randrange(5))
                truth.append([dict(id=z) for z in persons])
                n = rng.randrange(5)
                hits.append(dict(zip(rng.sample(range(n), min(n, len(persons))), persons)))
                for rows in (old, new):
                    rows.append([dict(id=g) for g in rng.sample("abcde", n)])
            observed = audit.history(new, old, hits, truth, horizon)
            for offset in range(horizon):
                counts, wrong = followup.direct(new[offset:], old[offset:], hits[offset:], truth[offset:], horizon)
                for name, vals in observed.items():
                    x = vals["phases"][offset]
                    for field in audit.windows.FIELDS[1:]:
                        self.assertEqual(x[field], counts[name]["known_"+field])
                    a = [(r["start"], r["lag"]) for r in vals["events"] if r["start"] % horizon == offset]
                    b = [(r["first"]+offset, r["counts"]["firstWrong"]-r["first"])
                         for r in wrong if r["trajectory"] == name]
                    self.assertEqual(a, b)
