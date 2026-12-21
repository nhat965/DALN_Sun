"""S04 · Lô synthetic trong bộ nhớ, dùng commit_trial và completed thật."""
from contextlib import redirect_stdout
from copy import deepcopy
from hashlib import sha256
import io
import json
from pathlib import PurePosixPath
import unittest
from unittest.mock import patch

from scripts import g04_reset_pairs as pairs
from scripts import g04_restart_sweep as sweep


class MemoryPath(PurePosixPath):
    """Chỉ thay hệ tệp, không cần đọc hay tạo lô trên máy chạy QA."""
    files = {}

    def read_bytes(self):
        return self.files[self]

    def exists(self):
        return self in self.files

    is_file = exists

    def is_symlink(self):
        return False

    is_junction = is_symlink

    def glob(self, pattern):
        return [p for p in self.files if p.parent.parent == self and p.match(pattern)]


def save(path, obj):
    if path.exists():
        raise FileExistsError
    path.files[path] = json.dumps(obj, allow_nan=False).encode()


def stamp(label):
    return sha256(label.encode()).hexdigest()


def plan(version):
    policy = dict(protocol=version, modes=pairs.MODES[version], model=stamp(str(version)),
                  upstream=dict(keys=list(pairs.SESSIONS)), scorer=stamp("score"),
                  input="real", reference="reconstructed", release=False, training=False,
                  physicalSyncVerified=False)
    if version == 4:
        policy.update(originalSource=stamp("2"), adapter=stamp("handoff"))
    return dict(policy=policy, bins=32, parent=stamp("parent"))


def metrics(label, idtp):
    return dict(idsSHA256=stamp(label), idtp=idtp, changesAfterGap=2, switches=3,
                complete=2, fragments=1, missing=0)


def arm(row, seconds, adjacent=0, gap=0, issues=()):
    return dict(row, repairSeconds=seconds, issues=list(issues), gateOriginal=["duplicateTicks"],
                actions=dict(sameKey=0, differentKey=0, unknown=0),
                vsOff=dict(adjacent=dict(introduced=adjacent, removed=adjacent),
                           gap=dict(introduced=gap, removed=gap)))


def trial(version, t, cameras, natural):
    c = cameras[0]
    control = metrics(f"off-{c}", 102 if c == 1 else 98) if c <= 3 else natural
    off = arm(control, version / 10)
    arms = {k: deepcopy(off) for k in pairs.MODES[version]}
    if c == 1:
        # Trở về tự nhiên nhưng giảm IDTP, chỉ phát sinh đổi sau trống.
        name = "segment" if version == 2 else "subset"
        arms[name] = arm(natural, 1, gap=2, issues=["idf1", "introduced"])
    if c == 3 or (c == 2 and version == 4):
        arms["segment" if version == 2 else "strict"] = arm(natural, 1)
    if c == 5:
        arms["segment" if version == 2 else "strict"] = arm(
            metrics("changed", 99), 1, adjacent=3, gap=1, issues=["idf1", "introduced"])
    if c == 6 and version == 4:
        arms["strict"] = arm(metrics("other", 101), 1, adjacent=1, issues=["introduced"])
    return dict(t=t, cameras=list(cameras), arms=arms)


def batch(root, kind="single", block=0, mutate=None):
    folder = root / f"{kind}-{block}"
    policy = sweep.read(root/"plan.json")["policy"]
    version = policy["protocol"]
    seal = dict(policy=policy, kind=kind, block=block, bins=32, perturbation="synthetic", index={})
    results = {}
    for name, session in pairs.SESSIONS.items():
        scope = dict(store="MMPTRACK-Retail", session=session, calibration=stamp("calibration"),
                     clock="frame-index", start=40, stop=168, unit="m", fps=15, width=640, height=360)
        meta = dict(scope, variant=name, inputs={"local": stamp("local")},
                    centres="filtered" if name == "retail0-legacy" else "raw", physicalSyncVerified=False)
        natural = metrics("private natural", 100)
        trials = [trial(version, 4 * block + 2, cams, natural)
                  for cams in sorted(pairs.SETS[kind], reverse=version == 4)]
        results[name] = dict(natural=natural, trials=trials)
        pins = []
        for i in range(len(trials)):
            path = folder/name/f"{i}.zlib"
            path.files[path] = str(i).encode()
            pins.append(sweep.digest(path))
        seal["index"][name] = dict(scope=scope, meta=meta, duel=stamp("duel"),
                                   observations=stamp("rows"), local=stamp("local"), files=pins)
    if mutate:
        mutate(seal["index"]["retail0-a"], results["retail0-a"])
    save(folder/"seal.json", seal)
    save(folder/"metrics.json", dict(results=results, seal=sweep.digest(folder/"seal.json"),
                                     release=False, status="BLOCKED"))
    sweep.commit_trial(folder, policy, kind, block, 32, 1, "synthetic")
    return folder


class ResetPairs(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.object(MemoryPath, "files", {}))
        self.enterContext(patch.object(pairs, "Path", MemoryPath))
        self.enterContext(patch.object(sweep, "save", save))
        self.left, self.right, self.out = map(MemoryPath, ("S01", "S04", "OUT"))
        save(self.left/"plan.json", plan(2))
        save(self.right/"plan.json", plan(4))

    def run_cli(self):
        with redirect_stdout(io.StringIO()):
            pairs.main(["S01", "S04", "OUT"])
        return sweep.read(self.out)

    def refused(self):
        with self.assertRaises(ValueError):
            self.run_cli()
        self.assertFalse(self.out.exists())

    def test_intersections_on_reordered_cases_and_no_identifiers(self):
        batch(self.left)
        batch(self.right)
        with patch.object(sweep, "completed", wraps=sweep.completed) as checked:
            report = self.run_cli()
            self.assertEqual(checked.call_count, 2)
        self.assertIs(report["release"], False)
        self.assertEqual(report["status"], "BLOCKED")
        self.assertEqual(len(report["groups"]), 4)
        group = report["groups"]["single/retail0-a"]
        self.assertEqual((group["cases"], group["disturbed"]), (6, 3))
        s = group["arms"]["segment"]
        self.assertEqual((s["matchesNatural"], s["restored"], s["restoredWithoutIssues"]), (4, 2, 1))
        self.assertEqual((s["negative"], s["idtpDown"], s["idtpUp"], s["idtpDelta"]), (2, 2, 1, -1))
        self.assertEqual((s["gapIntroduced"], s["gap_introduced"]), (2, 3))
        self.assertEqual((s["adjacentIntroduced"], s["adjacent_introduced"]), (1, 3))
        for fields in ("restored/negative", "restored/idtpDown", "restored/idtpUp",
                       "restored/gapIntroduced", "adjacentIntroduced/gapIntroduced"):
            self.assertEqual(s["intersections"][fields], 1)
        self.assertEqual(s["intersections"]["restored/adjacentIntroduced"], 0)
        self.assertEqual(s["issueCases"], {"idf1": 2, "introduced": 2})
        self.assertEqual(s["issueIntersections"], {"idf1/introduced": 2})
        both = group["pairs"]["segment/strict"]
        self.assertEqual(both["restored"], dict(leftOnly=1, rightOnly=1, both=1, neither=3))
        self.assertEqual(both["negative"], dict(leftOnly=1, rightOnly=1, both=1, neither=3))
        self.assertEqual(both["idtpDelta"], dict(leftHigher=0, rightHigher=3, equal=3))
        self.assertEqual(group["pairs"]["segment/subset"]["gapIntroduced"]["both"], 1)
        for table in both.values():
            self.assertEqual(sum(table.values()), 6)
        for private in ("idsSHA256", stamp("private natural"), stamp("off-1"), "gateOriginal", "cameras"):
            self.assertNotIn(private, self.out.read_bytes().decode())

    def test_partial_coverage_only_common_batches_and_separate_variants(self):
        for root in (self.left, self.right):
            batch(root)
            batch(root, "all", 31)
        batch(self.left, "double", 16)
        batch(self.right, "single", 16)
        report = self.run_cli()
        coverage = report["coverage"]
        self.assertEqual(coverage["planned"], dict(batches=96, cases=2816))
        self.assertEqual(coverage["paired"], dict(batches=2, cases=28))
        self.assertEqual(coverage["S01Only"], dict(batches=1, cases=60))
        self.assertEqual(coverage["S04Only"], dict(batches=1, cases=24))
        self.assertEqual(report["byKind"]["double"]["paired"]["cases"], 0)
        self.assertEqual(sum(g["cases"] for g in report["groups"].values()), 28)
        for key in ("retail0-c", "retail0-legacy"):
            self.assertEqual(report["groups"]["all/"+key]["session"], "retail0-c")
        before = self.out.read_bytes()
        with self.assertRaises(FileExistsError):
            self.run_cli()
        self.assertEqual(self.out.read_bytes(), before)

    def test_reject_resealed_drift(self):
        batch(self.left)
        original = MemoryPath.files.copy()
        for fault in ("scope", "inputs", "meta", "local", "duel", "observations", "natural",
                      "off", "offMetrics", "time", "cameras", "duplicate", "arm", "issue", "missing"):
            def mutate(entry, result):
                trials = result["trials"]
                first = trials[0]
                if fault == "scope":
                    entry["scope"]["calibration"] = entry["meta"]["calibration"] = stamp("other")
                elif fault == "inputs":
                    entry["meta"]["inputs"]["local"] = stamp("other")
                elif fault == "meta":
                    entry["meta"]["centres"] = "other"
                elif fault in entry:
                    entry[fault] = stamp("other")
                elif fault == "natural":
                    result["natural"]["idtp"] += 1
                elif fault == "off":
                    first["arms"]["off"]["idsSHA256"] = stamp("other")
                elif fault == "offMetrics":
                    first["arms"]["off"]["missing"] += 1
                elif fault == "time":
                    first["t"] += 1
                elif fault == "cameras":
                    first["cameras"] = [7]
                elif fault == "duplicate":
                    trials[1] = first
                elif fault == "arm":
                    del first["arms"]["strict"]
                elif fault == "issue":
                    first["arms"]["strict"]["issues"] = ["untrusted text"]
                else:
                    trials.pop()

            with self.subTest(fault=fault), patch.object(MemoryPath, "files", original.copy()):
                batch(self.right, mutate=mutate)
                self.refused()

    def test_no_common_batch(self):
        batch(self.left)
        batch(self.right, block=16)
        self.refused()

    def test_full_schedule(self):
        for kind, block in sweep.schedule(32):
            batch(self.left, kind, block)
            batch(self.right, kind, block)
        report = self.run_cli()
        self.assertEqual(report["coverage"]["paired"], dict(batches=96, cases=2816))
        self.assertEqual(len(report["groups"]), 12)
        for kind, count in (("single", 192), ("double", 480), ("all", 32)):
            self.assertEqual(report["byKind"][kind]["paired"], dict(batches=32, cases=4 * count))
            for name in pairs.SESSIONS:
                group = report["groups"][kind + "/" + name]
                self.assertEqual(group["cases"], count)
                for tables in group["pairs"].values():
                    for table in tables.values():
                        self.assertEqual(sum(table.values()), count)

    def test_plan_and_schedule(self):
        for field in ("bins", "parent", "scorer", "originalSource", "release", "protocol"):
            with self.subTest(field=field), self.assertRaises(ValueError):
                right = plan(4)
                if field in right:
                    right[field] = 16 if field == "bins" else stamp("other")
                else:
                    right["policy"][field] = True
                pairs.check_plans(plan(2), right)

    def test_corrupt_evidence_or_change_after_verification(self):
        batch(self.left)
        folder = batch(self.right)
        for name in ("seal.json", "metrics.json", "retail0-a/0.zlib"):
            with self.subTest(file=name), patch.object(MemoryPath, "files", MemoryPath.files.copy()):
                MemoryPath.files[folder/name] += b" "
                self.refused()
        verify = sweep.completed

        def race(root, spec):
            checked = verify(root, spec)
            if root == self.right:
                MemoryPath.files[folder/"metrics.json"] += b" "
            return checked

        with patch.object(sweep, "completed", race):
            self.refused()
