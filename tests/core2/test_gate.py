"""Q01. Bộ đối chiếu hậu kiểm chỉ đọc, không thay điểm thực nghiệm."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from scripts.core2 import catalog, gate


def sample():
    m = dict(same=140, other=4, missing=6, unpaired=0)
    p = dict(trajectory="P01", referenceTicks=175, matches=150, switches=5, changesAfterGap=2, starts=1,
             idtp=125, known=150, unknown=0, **m, **{"known_"+k: v for k, v in m.items()})
    q = dict(p, trajectory="P02")
    x = dict(fp=50, fn=50, idf1=500/700, tp=300, started=2, strictMixed=1, twoVotes=100,
             **{k: v*2 for k, v in p.items() if k not in ("trajectory", "referenceTicks", "matches", "starts")})
    assoc = dict(precision=.95, recall=.95, tp=95, fp=5, fn=5, sourceTotal=400, sourceKept=400,
                 knownTotal=260, knownKept=260, votedRetention=1., strictMixed=1, twoVotes=100, groups=350,
                 mixedRate=.01, cameras={"1": dict(projected=400, kept=400, voted=260, keptVoted=260)})
    return dict(metrics=x, trajectories=[p, q], extra=dict(reference=350, predicted=350, countMAE=.2,
                idDenominator=700), association=dict(after=assoc))


def series():
    def phase():
        return [dict(same=280, missing=12, other=8, unpaired=0, unknown=0) for _ in range(150)]
    return dict(common=300, newStarts=0, lostStarts=0, anyWorse=0, allPhases=phase(), controlCommon=phase(),
                candidateCommon=phase(), recovery=dict(changedAfter=4),
                assessed={k: dict(low=0, high=0, positive=0, negative=0, total=0) for k in gate.WINDOW_FIELDS})


class TestGate(TestCase):
    def test_evidence_and_conservation(self):
        gate.consistent(sample())
        for key, field in (("metrics", "idf1"), ("metrics", "idtp"), ("extra", "idDenominator")):
            row = sample()
            row[key][field] += 1
            with self.assertRaises(ValueError):
                gate.consistent(row)
        for v in ("kept", "keptVoted", "voted"):
            row = sample()
            row["association"]["after"]["cameras"]["1"][v] += 1
            with self.assertRaises(ValueError):
                gate.consistent(row)

    def test_window_denominators(self):
        m = sample()["metrics"]
        gate.phase_integrity(series(), m, m)
        for k in ("allPhases", "candidateCommon", "controlCommon"):
            bad = series()
            bad[k][17]["unknown"] += 1
            with self.assertRaises(ValueError):
                gate.phase_integrity(bad, m, m)
        bad = series()
        bad["assessed"]["other"]["high"] = 9
        with self.assertRaises(ValueError):
            gate.phase_integrity(bad, m, m)

    def test_person_concentration_and_speed(self):
        ref = sample()
        challenger = deepcopy(ref)
        challenger["trajectories"][0]["switches"] -= 3
        challenger["metrics"]["switches"] -= 3
        fail, effect = gate.assess(gate.R1, challenger, ref, series(), reference_phases=series(), online=True)
        self.assertEqual(effect["P01"]["remaining"], 0)
        self.assertEqual(set(fail), {"idf1", "onePerson", "coveragePeople", "speedNotVerified"})
        self.assertIn("noPhaseEvidence", gate.assess(gate.R0, ref, ref, None)[0])
        self.assertEqual(gate.assess(gate.R0, ref, ref, series(), reference_phases=series(), online=True, fps=15)[0], [])
        with self.assertRaises(ValueError):
            gate.assess("retail0-a", ref, ref, None)

    def test_capture_and_tamper(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = root/"output.json"
            path.write_bytes(b"{}")
            code = hashlib.sha256(path.read_bytes()).hexdigest()
            (root/"ok.log").write_text("ok\n"+code+"\n", encoding="utf-8")
            stats = dict(start="2026-12-22T01:00:00Z", stop="2026-12-22T01:00:01Z", seconds=1, exit=0)
            def save():
                (root/"ok.json").write_text(json.dumps(stats), encoding="utf-8-sig")
            save()
            info, _ = catalog.record(root, "ok", "output.json")
            self.assertEqual(catalog.verify(root, info), {})
            stats["exit"] = 1
            save()
            with self.assertRaises(ValueError):
                catalog.record(root, "ok", "output.json")
            with self.assertRaises(ValueError):
                catalog.verify(root, dict(info, file="../output.json"))
            path.write_bytes(b"{ }")
            with self.assertRaises(ValueError):
                catalog.verify(root, info)

    def test_counterexample_phase17(self):
        m = sample()["metrics"]
        bad = series()
        for field in ("candidateCommon", "controlCommon", "allPhases"):
            bad[field][17].update(other=9, same=279)
        # Nội bộ hai báo cáo đều khớp nhưng sai đối chứng đã khóa.
        gate.phase_integrity(bad, m, m)
        with self.assertRaisesRegex(ValueError, "đối chứng theo pha"):
            gate.control_integrity(bad, series(), m)
        with self.assertRaisesRegex(ValueError, "Thiếu đối chứng"):
            gate.assess(gate.R0, sample(), sample(), bad)
        with self.assertRaisesRegex(ValueError, "đối chứng theo pha"):
            gate.assess(gate.R0, sample(), sample(), bad, reference_phases=series())

    def test_speed_from_total_only(self):
        from scripts.core2 import tabulate
        value = dict(n=150, minimum=40., maximum=90., totalMs=10500.)
        self.assertIsNone(tabulate.verified_speed(value, 150, 16., "Q02"))
        with self.assertRaisesRegex(ValueError, "FPS sai tổng"):
            tabulate.verified_speed(value, 150, 16., "seal")
        self.assertAlmostEqual(tabulate.verified_speed(value, 150, 150/10.5, "seal"), 150/10.5)
        with self.assertRaisesRegex(ValueError, "FPS sai miền"):
            tabulate.verified_speed(dict(value, minimum=70., maximum=70.), 150, 16., "Q01")

    def test_reject_wrong_profile_timing_and_missing_log(self):
        from scripts.core2 import tabulate
        entries = catalog.registry()
        z = entries["K08-time"]
        with self.assertRaisesRegex(ValueError, "đăng ký"):
            catalog.validate_run("K08-split", dict(sha=z["seal"]), dict(config={"profile": "time"}),
                                 z["timing"], entries)
        with self.assertRaisesRegex(ValueError, "cấu hình"):
            catalog.validate_run("K08-time", dict(sha=z["seal"]), dict(config={"profile": "split"}),
                                 z["timing"], entries)
        z = entries["K11"]
        with self.assertRaisesRegex(ValueError, "khóa từ nguồn"):
            catalog.validate_run("K11", dict(sha=z["seal"]), dict(timing="other"), z["timing"], entries)
        for run in ("K09", "K10", "K11"):
            files = dict(prediction="p", counts={}, evidence="g")
            if run == "K09":
                files.update(edits="e", decisions="d")
            with self.assertRaisesRegex(ValueError, "tệp"):
                tabulate.expected_files(run, files)

    def test_incomplete_summary_is_not_a_decision(self):
        from scripts.core2 import tabulate
        rows = [dict(run="K07", arm="control", session=s, failures="") for s in gate.REFERENCES]
        self.assertEqual(tabulate.summary(rows)["K07/control"]["status"], gate.DECISION)
        for data in (rows[:-1], rows+rows[:1], []):
            with self.assertRaises(ValueError):
                tabulate.summary(data)
