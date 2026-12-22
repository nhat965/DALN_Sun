"""R14. So từng mốc chung, kể cả khi mất quỹ đạo khởi đầu."""
from unittest import TestCase
import copy
from scripts.core2 import exact_phases as e, gate, windows


class ExactPhases(TestCase):
    def test_independent_rollup_and_partial_intersection(self):
        import numpy as np
        rng = np.random.default_rng(913)
        n, horizon = 501, 150
        truth = [[dict(id=str(i)) for i in range(4) if rng.random()>.1] for t in range(n)]
        def sequence():
            rows, matches = [], []
            for f in truth:
                ids = list(rng.permutation(5))
                row, matched = [], {}
                for p in f:
                    v = ids.pop()
                    if rng.random()<.2:
                        continue
                    if rng.random()>.1:
                        matched[len(row)] = p["id"]
                    row.append(dict(id="S"+str(v)))
                rows.append(row)
                matches.append(matched)
            return e.bank(truth,rows,matches,horizon,"synthetic"), windows.tables(rows,truth,matches)
        a, left = sequence()
        b, right = sequence()
        proof = e.compare(a,b)
        common = (left[1] >= 0) & (right[1] >= 0)
        row = dict(common=int(common[:-horizon].sum()), lostStarts=proof.lost, newStarts=proof.new,
                   allPhases=windows.sweep(right,horizon), controlCommon=windows.sweep(left,horizon,common),
                   candidateCommon=windows.sweep(right,horizon,common))
        reference = dict(allPhases=windows.sweep(left,horizon))
        self.assertGreater(proof.lost, 0)
        with self.assertRaisesRegex(ValueError, "chính xác"):
            e.validate(proof,row,reference)
        row, proof = e.bind(row, proof, e.swept("synthetic", horizon, left, right))
        e.validate(proof,row,reference)
        fake = copy.deepcopy(row)
        for i,c in enumerate(fake["controlCommon"]):
            if c["same"] and c["other"] < reference["allPhases"][i]["other"]:
                c["same"] -= 1
                c["other"] += 1
                break
        self.assertNotEqual(fake,row)
        with self.assertRaisesRegex(ValueError, "chính xác"):
            e.validate(proof,fake,reference)
        with self.assertRaisesRegex(ValueError, "chính xác"):
            e.validate(None,row,reference)
        b.reference = "other"
        with self.assertRaisesRegex(ValueError, "phiên"):
            e.compare(a,b)

    def test_prior_partial_counterexample(self):
        from test_gate import sample, series
        ref = sample()
        variant = series()
        variant.update(common=299,lostStarts=1)
        for field in ("candidateCommon","controlCommon","allPhases"):
            variant[field][17].update(same=136,other=8,missing=6)
        gate.phase_integrity(variant,ref["metrics"],ref["metrics"])
        with self.assertRaisesRegex(ValueError, "chính xác"):
            gate.assess(gate.R0,ref,ref,variant,reference_phases=series())
