"""D04 · Chỉ dùng hộp, dự đoán và niêm phong synthetic trong RAM."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

import scripts
from scripts import graph52_train as gt


def _offline():
    # Cô lập Graph52/OmniTrack, giữ nguyên read, check_frame, overlap và votes.
    graph = SimpleNamespace(gt=gt, np=gt.np, require=gt.require, linear_sum_assignment=None)
    with patch.dict(sys.modules, {"scripts.graph52": graph}), patch.dict(
        vars(scripts), graph52=graph, g04_eval=SimpleNamespace(ROOT=Path())
    ):
        from scripts import g04_source_diagnostics
        return g04_source_diagnostics


d = _offline()


def rect(i):
    return [60*i, 10, 60*i + 40, 90]


def box(k, i):
    return [k, *rect(i), .9]


def point(g, *tokens):
    return dict(id=g, x=1., y=2., sources=list(tokens), asset="synthetic")


def branches(rows, **changes):
    return {name: deepcopy(changes.get(name, rows)) for name in d.MODES}


def measure(local, arms, boxes):
    indexed = d.index_sources(local, arms)
    return d.diagnostics(indexed, boxes, d.audit.votes(local, boxes), tuple(sorted(local)))


class SourceEdges(TestCase):
    def test_adjacent_reference_can_change_local_but_never_spans_gap(self):
        keys = ("aa", "bb", "bb", None, "cc", "cc")
        local = {1: [[box(k, 1)] if k else [] for k in keys]}
        boxes = [{1: {"one" if i < 5 else "two": rect(1)}} for i in range(6)]

        def path(names):
            return [[point(g, (1, k))] if k else [] for k, g in zip(keys, names, strict=True)]

        arms = branches(path("abb-cd"), id5=path("aab-cd"), id5_gap=path("aaa-cd"))
        row = measure(local, arms, boxes)["temporal"]["1"]
        self.assertEqual((row["candidates"], row["opportunities"], row["excluded"]["missing"]),
                         (4, 2, 2))
        self.assertEqual(row["changedLocal"]["counts"]["duel"], 1)
        self.assertEqual(row["sameLocal"]["counts"]["id5"], 1)
        self.assertEqual(row["globalChange"]["vsDuel"]["id5"], dict(introduced=1, removed=1))
        self.assertEqual(row["globalChange"]["vsID5"]["id5_gap"], dict(introduced=0, removed=1))
        boxes[3][1].clear()
        self.assertEqual(measure(local, arms, boxes)["temporal"]["total"]["candidates"], 2)

    def test_same_totals_hide_changes_on_different_source_pairs(self):
        local = {c: [[box(str(i), i) for i in range(3)]] for c in (1, 2)}
        local[3] = [[box("0", 0)]]
        boxes = [{c: {i: rect(i) for i in range(len(local[c][0]))} for c in local}]

        def permuted(order):
            row = [point("g"+str(i), (1, str(i)), (2, str(j))) for i, j in enumerate(order)]
            row[0]["sources"].append((3, "0"))
            return [row]

        duel, id5 = permuted([0, 2, 1]), permuted([2, 1, 0])
        id5[0].reverse()
        arms = branches(duel, id5=id5, id5_gap=permuted([0, 1, 2]))
        report = measure(local, arms, boxes)["crossCamera"]
        self.assertEqual((report["total"]["candidates"], report["1-2"]["opportunities"]), (15, 9))
        same, different = (report["1-2"][field] for field in d.CROSS)
        self.assertEqual((same["opportunities"], different["opportunities"]), (3, 6))
        for part, moved in ((same, 1), (different, 2)):
            self.assertEqual((part["counts"]["duel"], part["counts"]["id5"]), (2, 2))
            self.assertEqual(part["vsDuel"]["id5"], dict(introduced=moved, removed=moved))
            self.assertEqual(part["vsID5"]["id5_gap"], dict(introduced=0, removed=2))
        self.assertEqual(report["1-3"][d.CROSS[0]]["vsDuel"]["id5"]["introduced"], 0)
        self.assertEqual(report["2-3"][d.CROSS[0]]["vsDuel"]["id5"]["introduced"], 1)

    def test_missing_and_duplicate_are_disjoint_and_local_to_camera_tick(self):
        local = {1: [[box("a", 1), box("b", 2), box("c", 2), box("d", 4)], [box("b", 2)]],
                 2: [[box("a", 1), box("d", 4)], [box("b", 2)]]}
        boxes = [{c: {"one": rect(1), "two": rect(2)} for c in local},
                 {c: {"two": rect(2)} for c in local}]
        frames = [[point(str(c)+k, (c, k)) for c in local for k, *_ in local[c][t]]
                  for t in range(2)]
        result = measure(local, branches(frames), boxes)
        self.assertEqual(result["coverage"], dict(sources=8, unique=4, missing=2, duplicate=2))
        row = result["crossCamera"]["1-2"]
        self.assertEqual((row["candidates"], row["opportunities"]), (9, 2))
        self.assertEqual(row["excluded"], dict(missing=3, duplicate=2, missingAndDuplicate=2))
        self.assertEqual(result["temporal"]["total"]["opportunities"], 0)
        self.assertEqual(result["temporal"]["1"]["excluded"]["duplicate"], 1)
        self.assertEqual(result["temporal"]["2"]["excluded"]["missing"], 1)
        # Phiếu vẫn trùng nếu bộ gom nhóm đã bỏ một trong hai hộp.
        frames[0].pop(2)
        self.assertEqual(measure(local, branches(frames), boxes)["coverage"]["duplicate"], 1)

    def test_repeated_pair_compared_at_its_own_tick_and_not_by_global_name(self):
        local = {c: [[box("k", 1)], [box("k", 1)]] for c in (1, 2)}
        boxes = [{c: {"one": rect(1)} for c in local} for _ in range(2)]
        separate = [point("g", (1, "k")), point("h", (2, "k"))]
        together = [point("g", (1, "k"), (2, "k"))]
        renamed = [[point("x", (2, "k")), point("y", (1, "k"))],
                   [point("y", (2, "k"), (1, "k"))]]
        arms = branches([separate, together], id5=[together, separate], id5_gap=renamed)
        report = measure(local, arms, boxes)
        row = report["crossCamera"]["1-2"]["sameReferenceDifferentGlobal"]
        self.assertEqual(row["opportunities"], 2)
        self.assertEqual(row["vsDuel"]["id5"], dict(introduced=1, removed=1))
        self.assertEqual(row["vsDuel"]["id5_gap"], dict(introduced=0, removed=0))
        self.assertEqual(report["temporal"]["total"]["globalChange"]["vsDuel"]["id5_gap"],
                         dict(introduced=0, removed=0))

    def test_no_vote_on_ambiguous_iou_and_no_floor_matching(self):
        local = {1: [[box("a", 1)]], 2: [[box("a", 1)]]}
        boxes = [{1: {"one": rect(1), "two": rect(1)}, 2: {"one": rect(1)}}]
        with patch.object(d.audit, "matches", side_effect=AssertionError):
            result = measure(local, branches([[point("g", (1, "a"), (2, "a"))]]), boxes)
        self.assertEqual(result["crossCamera"]["total"]["excluded"]["missing"], 1)
        self.assertEqual(result["crossCamera"]["total"]["opportunities"], 0)

    def test_invalid_or_different_tokens_and_wrong_length(self):
        local = {1: [[box("a", 1), box("b", 2)]]}
        original = [[point("g", (1, "a"))]]
        for bad in ([], [[]], [[point("g", (1, "b"))]], [[point("g", (1, "a"), (1, "b"))]],
                    [[point("g", (1, "a")), point("h", (1, "a"))]],
                    [[point("g", (1, "a")), point("g", (1, "b"))]]):
            with self.assertRaises(ValueError):
                d.index_sources(local, branches(original, id5_gap_strict=bad))
        with self.assertRaises(ValueError):
            d.index_sources(local, branches([[point("g", (1, "absent"))]]))
        with self.assertRaises(ValueError):
            d.index_sources({1: [[box("a", 1)] * 2]}, branches(original))


class SyntheticSeal(TestCase):
    def put(self, path, data):
        raw = json.dumps(data, separators=(",", ":")).encode()
        self.files[path] = raw
        return sha256(raw).hexdigest()

    def setUp(self):
        self.trial = Path("synthetic")
        self.files, self.opened = {}, set()
        self.local = {c: [[box("private-local", 1)]] for c in d.CAMERAS}
        self.boxes = [{c: {"private-ref": rect(1)} for c in d.CAMERAS}]
        self.seal = dict(index={}, policy=dict(model=d.T19B_MODEL, input="synthetic"))
        self.inputs = {}
        for key in d.KEYS:
            folder = self.trial/key
            meta = dict(session="retail0-c" if key == "retail0-legacy" else key, variant=key,
                        start=0, stop=1, fps=15, calibration="synthetic", physicalSyncVerified=False)
            self.inputs[key] = self.local, None, None, meta
            rows = [[point("private-global", *((c, "private-local") for c in d.CAMERAS))]]
            files = {m: self.put(folder/(m+".json"), rows) for m in d.MODES}
            self.duel = files["duel"]
            log = self.put(folder/"events.json", dict.fromkeys(d.MODES, {}))
            self.seal["index"][key] = dict(files=files, meta=deepcopy(meta), log=log)
        self.seal_path = self.trial/"seal.json"
        self.pin = self.put(self.seal_path, self.seal)
        run = d.study.run
        self.enterContext(patch.object(d, "T19B_SEAL", self.pin))
        self.enterContext(patch.object(d.study, "policy", return_value=dict(model="later", input="synthetic")))
        self.enterContext(patch.object(run, "inputs", side_effect=self.inputs.__getitem__))
        self.enterContext(patch.object(run, "parent_pin", return_value=self.duel))
        self.enterContext(patch.object(Path, "read_bytes", autospec=True, side_effect=self.read))
        self.references = self.enterContext(patch.object(d.audit, "references", side_effect=self.reference))
        self.publish = self.enterContext(patch.object(run, "publish", return_value="digest"))

    def read(self, path):
        self.opened.add(path)
        return self.files[path]

    def reference(self, session):
        self.assertEqual(self.opened, self.files.keys())
        return [[]], self.boxes

    def test_cli_reads_all_pins_before_labels_and_exports_only_counts(self):
        stream = StringIO()
        with patch.object(sys, "argv", ["D04", str(self.trial), self.pin.upper(), "out.json"]), \
                redirect_stdout(stream):
            d.main()
        self.assertEqual(stream.getvalue().strip(), "digest")
        self.assertEqual([c.args[0] for c in self.references.call_args_list],
                         [self.inputs[key][3]["session"] for key in d.KEYS])
        out, report = self.publish.call_args.args
        self.assertEqual(out, Path("out.json"))
        self.assertFalse(report["release"] or report["metricEligible"] or report["independent"])
        self.assertNotIn("private-", json.dumps(report))
        self.assertEqual(tuple(report["results"]), d.KEYS)
        for result in report["results"].values():
            self.assertEqual(result["crossCamera"]["total"]["opportunities"], 15)
            self.assertEqual(result["temporal"]["total"]["opportunities"], 0)

    def test_wrong_pin_and_every_corrupt_file_abort_before_any_reference(self):
        with self.assertRaises(ValueError):
            d.run(self.trial, "0"*64, Path("out"))
        for path, raw in self.files.items():
            self.files[path] = raw + b" "
            with self.assertRaises(ValueError):
                d.run(self.trial, self.pin, Path("out"))
            self.files[path] = raw
        self.references.assert_not_called()
        self.publish.assert_not_called()

    def test_resealed_invalid_scope_or_late_source_drift_still_aborts(self):
        for change in ("scope", "session", "branch", "model", "duel", "token"):
            seal = deepcopy(self.seal)
            key = d.KEYS[-1]
            entry = seal["index"][key]
            if change == "scope":
                seal["index"]["outside"] = entry
            elif change == "session":
                entry["meta"]["calibration"] = "other"
            elif change == "branch":
                entry["files"]["../other"] = entry["files"].pop(d.MODES[-1])
            elif change == "model":
                seal["policy"]["model"] = "later"
            elif change == "duel":
                entry["files"]["duel"] = "0"*64
            else:
                mode = d.MODES[-1]
                entry["files"][mode] = self.put(self.trial/key/(mode+".json"), [[]])
            pin = self.put(self.seal_path, seal)
            with patch.object(d, "T19B_SEAL", pin), self.assertRaises(ValueError):
                d.run(self.trial, pin, Path("out"))
        self.references.assert_not_called()
        self.publish.assert_not_called()

    def test_t20_requires_current_model_without_overriding_it(self):
        with patch.object(d, "T19B_SEAL", "f"*64), patch.object(d, "T20_SEAL", self.pin):
            with self.assertRaises(ValueError):
                d.run(self.trial, self.pin, Path("out"))
            self.references.assert_not_called()
            d.study.policy.return_value = self.seal["policy"]
            d.run(self.trial, self.pin, Path("out"))
            self.assertEqual(self.references.call_count, len(d.KEYS))

    def test_cli_redacts_faulty_records(self):
        error = StringIO()
        self.references.side_effect = ValueError("private-ref")
        with patch.object(sys, "argv", ["D04", str(self.trial), self.pin, "out"]), \
                redirect_stderr(error), self.assertRaises(SystemExit) as raised:
            d.main()
        self.assertEqual(raised.exception.code, 1)
        self.assertNotIn("private-", error.getvalue())
        self.publish.assert_not_called()

    def test_late_policy_change_blocks_publication(self):
        d.study.policy.side_effect = [dict(input="synthetic"), dict(input="changed")]
        with self.assertRaises(ValueError):
            d.run(self.trial, self.pin, Path("out"))
        self.assertEqual(self.references.call_count, len(d.KEYS))
        self.publish.assert_not_called()
