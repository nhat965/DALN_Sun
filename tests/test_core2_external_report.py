"""Kiểm tra bộ tổng hợp ngoài miền trên dữ liệu giả lập tách biệt."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from scripts.core2 import runtime, transfer_report as report, transfer_tables as tables, transfer_check as checks


class Evidence(TestCase):
    def test_receipt_changed_or_same_file(self):
        with TemporaryDirectory() as d:
            root = Path(d)
            for run in ("first", "second"):
                target = root / run
                target.mkdir()
                c = runtime.write(target / "config.json", {"release": False})
                seal = runtime.write(target / "seal.json", {"config": c, "release": False})
                pin = runtime.write(target / "metrics.json", {"seal": seal, "release": False})
            self.assertEqual(checks.pair(root, "first", "second", pin)[0]["metrics"], pin)
            self.assertRaises(ValueError, checks.pair, root, "first", "first")
            self.assertRaises(ValueError, checks.pair, root, "first", "second", "0"*64)
            with (root / "second/config.json").open("ab") as f:
                f.write(b" ")
            self.assertRaises(ValueError, checks.pair, root, "first", "second", pin)

    def test_tampered_table_and_summary(self):
        with TemporaryDirectory() as d, patch.object(report, "PUBLIC", ("TEST",)):
            home = Path(d)
            a, b = home / "first", home / "second"
            for folder in (a, b):
                folder.mkdir()
                check = tables.write(folder / "TEST.csv", [{"key": "nghiên cứu", "value": 1}])
                summary = runtime.write(folder / "summary.json", dict(release=False, eligibleForReview=[]))
                runtime.write(folder / report.EVIDENCE, dict(release=False, production="Core 1.0",
                    eligibleForReview=[], researchChampion=None, tables={"TEST": check}, summary=summary))
            report.verify(b, a)
            self.assertRaises(FileExistsError, tables.write, b / "TEST.csv", [{"key": 2}])
            (b / "summary.json").write_bytes(b"{}")
            self.assertRaises(ValueError, report.verify, b, a)
            (b / "summary.json").write_bytes((a / "summary.json").read_bytes())
            (a / "TEST.csv").write_bytes(b"spurious")
            self.assertRaises(ValueError, report.verify, b, a)

    def test_timing_requires_receipt(self):
        with TemporaryDirectory() as d:
            path = Path(d) / "a"
            path.mkdir()
            pin = runtime.write(path / "timing.json", dict(timings={"t": {"seconds": 1}}))
            args = [path.parent, ["X"], lambda name: ["a"], [dict(run="a", timingSHA=pin)]]
            self.assertEqual(tables.timing(*args)[0]["seconds"], 1)
            (path / "timing.json").write_bytes(b"{}")
            self.assertRaises(ValueError, tables.timing, *args)

    def test_unknown_video_cannot_receive_accuracy(self):
        base = {"issued": 2, "observed": 3}
        args = ["X01", "retail-1", "duel", base, dict(ticks=4, kept=3), base, "fake"]
        row = tables.row(*args, local=base)
        self.assertEqual(row["metric"], "chưa có nhãn")
        self.assertIsNone(row["scoredFrames"])
        self.assertNotIn("IDF1", row)
        for name in ("IDF1", "idf1", "IDSW", "HOTA", "switches", "MOTA", "reference", "tp"):
            self.assertRaises(ValueError, tables.row, *args[:3], dict(base, **{name: 0}), *args[4:], local=base)
        self.assertRaises(ValueError, tables.row, *args[:3], dict(idf1=0, IDF1=0), *args[4:])

    def test_no_fictitious_clear(self):
        m = {"globalIDs": {"HOTA": .25}, "separateIDs": {"IDSW": 13}, "cameras": {"1": {"IDSW": 13}}}
        self.assertEqual(len(tables.trackeval({"scores": {}}, {"scores": {"duel": m}})), 3)
        for name in ("IDSW", "MOTA", "Frag", "CLR_TP"):
            wrong = dict(m, globalIDs={name: 0})
            self.assertRaises(ValueError, tables.trackeval, {"scores": {}}, {"scores": {"duel": wrong}})

    def test_gate_no_reduction_opportunity(self):
        m = dict(idf1=.6, switches=0, minorityRows=0, fn=0, changesAfterGap=0, complete=1,
                 vsDuel={"adjacent": {"improved": 0, "reductionOnCommon": 0}})
        self.assertEqual(set(checks.gate(m, dict(m, idf1=.4))), {"common", "switches"})

    def test_omit_both_views_and_recompute_counts(self):
        def measures(n):
            return dict(active=n, reference=n, IDTP=n, IDFP=0, IDFN=0, IDSW=0, Frag=0,
                        frames=n, tp=n, fp=0, fn=0, IDF1=1.)
        clips = {"Afront": 3, "Acor": 7, "Bcor": 11, "Cfront": 21}
        src = {k: {arm: measures(n) for arm in checks.APIS} for k, n in clips.items()}
        with patch.object(checks, "HOLD", ("Afront", "Acor", "Bcor")):
            result = tables.without_scene(src)
            self.assertEqual(len(result), 20)
            for row in result:
                if row["omitted"] == "A":
                    self.assertEqual(row["excluded"], 2)
                    self.assertEqual(row["reference"], 32 if row["group"] == "all" else 11)
                self.assertEqual(row["deltaIDSW"], 0)
            src["Acor"]["K19"]["frames"] = 4
            self.assertRaises(ValueError, tables.without_scene, src)

    def test_audit_portable_rejects_changed_digest(self):
        from scripts.core2 import transfer_audit as verify
        with TemporaryDirectory() as d:
            path = Path(d)
            stamp = runtime.write(path / report.EVIDENCE, dict(production="Core 1.0", release=False,
                                  researchChampion=None, eligibleForReview=[], tables={}))
            self.assertEqual(verify.load(path, stamp), {})
            self.assertRaises(ValueError, verify.audit, path, stamp)
            self.assertRaises(ValueError, verify.load, path, "0"*64)

    def test_different_control_and_missed_frames(self):
        from scripts.core2 import transfer_audit as verify
        record = dict(metric="IDF1 hộp", reference="4", tp="3", fn="1", fp="0", active="3", IDTP="2",
                      IDFP="1", IDFN="2", IDF1=str(4/7), frames="6", scoredFrames="4", unlabelled="2")
        verify.identity([record])
        for k in ("unlabelled","fn","fp","tp","IDTP","IDFP","IDF1"):
            self.assertRaises(ValueError, verify.identity, [dict(record, **{k:"9"})])
        self.assertRaises(ValueError, verify.identity, [dict(record, metric="chưa có nhãn", session="retail-1")])

    def test_no_opportunities_never_becomes_success(self):
        from scripts.core2 import transfer_handover as hand, transfer_receipts as receipts
        names = {arm: [{}] for arm in hand.ARMS}
        current, changes = hand.measure([{}], [{}], names)
        state = dict(concurrent=current, transitions=changes)
        receipts.hands(state, 0)
        self.assertTrue(all(r["rate"] is None for r in changes))
        self.assertRaises(ValueError, receipts.hands, dict(state, transitions=changes[:-1]), 0)
        changes[-1]["rate"] = 1.
        self.assertRaises(ValueError, receipts.hands, state, 0)
