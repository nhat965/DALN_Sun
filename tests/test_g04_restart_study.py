"""T04/T05 · Kiểm thử offline với hộp và điểm synthetic trong RAM, không đọc nhãn thật."""

from contextlib import redirect_stdout
from copy import deepcopy
from dataclasses import replace
from hashlib import sha256
from io import StringIO
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, Mock, patch

from scipy.optimize import linear_sum_assignment

import scripts
from scripts import graph52_train as gt


def _offline_api():
    # Duel chỉ cần cạnh Graph52 và bộ gán. Cô lập phần nạp trọng số, OmniTrack
    # và YOLO. Giữ replay, matches, metrics, follow và cả hai bộ kiểm tra thật.
    graph = SimpleNamespace(gt=gt, np=gt.np, require=gt.require,
                            linear_sum_assignment=linear_sum_assignment)
    baseline = SimpleNamespace(ROOT=Path(), gt=gt)
    with patch.dict(sys.modules, {"scripts.graph52": graph}), patch.dict(
        vars(scripts), graph52=graph, g04_eval=baseline,
    ):
        with patch.dict(sys.modules, {
            "scripts.yolo_tracker_score": Mock(), "scripts.omni51": Mock(d=gt.d),
        }), patch.dict(vars(scripts), omni51_train=Mock()):
            from scripts import omni51_eval
            baseline.scoring = omni51_eval
        from scripts import g04_restart_score, g04_restart_study
        return g04_restart_study, g04_restart_score


study, score = _offline_api()
duel = study.prior.prior.g04_main


def _clip():
    frames, local = [], {3: [], 1: [], 2: []}
    for t in range(8):
        row = []
        for stream in local.values():
            stream.append([])
        for i in range(2):
            sources = []
            for cam in local:
                key = f"box-{i}"
                left = 50 + 150*i + cam*10 + t
                local[cam][t].append([key, left, 30, left+60, 150, .85])
                sources.append([cam, key])
            row.append(dict(id=f"group-{t}-{i}", x=1.+i*2+t*.01, y=2.,
                            asset="synthetic", sources=sources))
        frames.append(row[::-1] if t % 2 else row)
    return frames, local


class RestartStudyTest(unittest.TestCase):
    def setUp(self):
        self.rows, self.local = _clip()
        self.scope = study.prior.prior.Session(
            "synthetic", "clip", "rev", "frame-index", 20, 28, 15, 640, 360)

    def run_case(self, t=4, cameras=(1,), scope=None):
        return study.run_case(self.scope, self.rows, self.local, {}, t, cameras,
                              self.scope if scope is None else scope)

    def test_cases_cover_each_camera_combination_at_block_centre(self):
        cams = tuple(self.local)
        self.assertEqual(study.cases("native", 0, 1, 8, cams), [(0, ())])
        self.assertEqual(study.cases("bijective", 0, 1, 8, cams), [(0, cams)])
        self.assertEqual(study.cases("single", 0, 2, 8, cams), [(2, (c,)) for c in (1, 2, 3)])
        self.assertEqual(study.cases("double", 1, 2, 8, cams),
                         [(6, (1, 2)), (6, (1, 3)), (6, (2, 3))])
        self.assertEqual(study.cases("all", 0, 1, 8, cams), [(4, (1, 2, 3))])
        for args in (("native", 1, 2, cams), ("single", 0, 5, cams),
                     ("double", 0, 1, (1, 1)), ("all", 0, 1, (1, True))):
            kind, block, bins, cameras = args
            with self.subTest(args=args), self.assertRaises(ValueError):
                study.cases(kind, block, bins, 8, cameras)

    def test_perturb_only_renames_selected_suffix_including_local_only_boxes(self):
        for boxes in self.local[1]:
            boxes.append(["~restart/box-0", 400, 50, 460, 140, .8])
        before = deepcopy((self.rows, self.local))
        rows, local = study.perturb(self.rows, self.local, 4, (1,))
        prefix = study.reset_prefix(*before)
        self.assertTrue(prefix)
        self.assertFalse("~restart/box-0".startswith(prefix))
        expected, streams = deepcopy(before)
        for t in range(4, 8):
            for point in expected[t]:
                for source in point["sources"]:
                    if source[0] == 1:
                        source[1] = prefix + source[1]
            for box in streams[1][t]:
                box[0] = prefix + box[0]
        self.assertEqual((rows, local), (expected, streams))
        self.assertEqual((self.rows, self.local), before)

    def test_invalid_clock_camera_or_scope_rejected_before_replay(self):
        with patch.object(duel, "replay", side_effect=AssertionError("Không được phát lại")):
            for k, v in dict(store="other", session="next", calibration="rev2", clock="pts",
                             start=21, stop=30, fps=10, width=320, height=180, unit="cm").items():
                with self.subTest(k=k), self.assertRaises(ValueError):
                    self.run_case(scope=replace(self.scope, **{k: v}))
            for t, cameras in ((-1, (1,)), (8, (1,)), (True, (1,)), (4, (4,)), (4, (1, 1))):
                with self.subTest(t=t, cameras=cameras), self.assertRaises(ValueError):
                    self.run_case(t, cameras)
            self.local[1].pop()
            with self.assertRaises(ValueError):
                self.run_case()

    def test_native_and_bijective_are_identical_to_unmodified_duel(self):
        before = deepcopy((self.rows, self.local))
        expected, _ = duel.replay(self.rows, 15, {}, mode="duel")
        for cameras in ((), tuple(self.local)):
            result = self.run_case(0, cameras)
            self.assertEqual(tuple(result), study.MODES)
            for mode, data in result.items():
                with self.subTest(mode=mode, cameras=cameras):
                    self.assertEqual(data["events"], [])
                    self.assertEqual(study.restore(self.rows, data["ids"]), expected)
        self.assertEqual((self.rows, self.local), before)

    def test_off_uses_perturbed_duel_and_cascade_recovers_original_order(self):
        cameras = tuple(self.local)
        before = deepcopy((self.rows, self.local))
        perturbed, _ = study.perturb(self.rows, self.local, 4, cameras)
        off, _ = duel.replay(perturbed, 15, {}, mode="duel")
        original, _ = duel.replay(self.rows, 15, {}, mode="duel")
        self.assertNotEqual(off[4][0]["id"], original[4][0]["id"])
        data = self.run_case(4, cameras)
        self.assertEqual(data["off"]["events"], [])
        self.assertEqual(study.restore(perturbed, data["off"]["ids"]), off)
        self.assertEqual(data["peer"]["ids"], data["off"]["ids"])
        self.assertEqual(len(data["cascade"]["events"]), 6)
        self.assertEqual(study.restore(self.rows, data["cascade"]["ids"]), original)
        self.assertEqual((self.rows, self.local), before)

    def test_replay_cannot_reorder_points_or_sources_even_if_ids_remain_valid(self):
        changed = deepcopy(self.rows)
        changed[2].reverse()
        with patch.object(duel, "replay", return_value=(changed, [])), self.assertRaises(ValueError):
            self.run_case(0, ())
        changed = deepcopy(self.rows)
        changed[1][0]["sources"].reverse()
        with patch.object(study.camera_reset, "repair", return_value=(changed, [])), \
                self.assertRaises(ValueError):
            self.run_case(0, ())

    def test_off_cannot_silently_rewrite_a_key_or_emit_a_repair(self):
        changed = deepcopy(self.rows)
        changed[2][0]["sources"][0][1] = "altered"
        for result in ((changed, []), (self.rows, [{"t": 4}])):
            with patch.object(study.source_restart, "repair", return_value=result), \
                    self.assertRaises(ValueError):
                self.run_case(0, ())

    def test_predict_without_labels_then_verify_order_session_and_compressed_bytes(self):
        # Một kịch bản cho tất cả camera, giữ cả khối nén và niêm phong trong RAM.
        key = "synthetic"
        path, parent = MagicMock(), MagicMock()
        dst = path / key / "0.zlib"
        meta = dict(session="clip", calibration="rev", start=20, stop=28, fps=15, variant=key)
        rig = dict.fromkeys(self.local)
        expected, _ = duel.replay(self.rows, 15, {}, mode="duel")
        pin = sha256(study.blob(expected)).hexdigest()
        run = study.run
        labels = run.source.engine.m.rw
        blocked = AssertionError("Đọc nhãn khi dự đoán")
        with (
            patch.object(study.prior, "KEYS", (key,)),
            patch.object(run, "CFG", {"development": [key]}),
            patch.object(study, "policy", return_value={"input": "synthetic"}),
            patch.object(run, "parent_pin", return_value=pin),
            patch.object(run, "inputs", return_value=(self.local, rig, self.rows, meta)) as inputs,
            patch.object(run.source.baseline.gt.tr, "load", return_value=(None, {})),
            patch.object(labels, "RetailGroundTruth", side_effect=blocked) as reader,
            patch.object(score.scoring.audit, "references", side_effect=blocked) as refs,
            patch.object(run, "publish", side_effect=lambda _, data: data),
            patch.object(run.source, "read") as read,
            patch.object(study, "sha", side_effect=lambda f: sha256(f.read_bytes()).hexdigest()),
            redirect_stdout(StringIO()),
        ):
            def write(raw):
                dst.read_bytes.return_value = raw
                return len(raw)

            dst.open.return_value.__enter__.return_value.write.side_effect = write
            seal = deepcopy(study.predict(path, "all", 0, 1))
            self.assertEqual(seal["perturbation"], "synthetic")
            digest = sha256(study.blob(seal)).hexdigest()

            def load(rows):
                read.side_effect = [deepcopy(seal), rows]
                return list(study.read_batch(path, digest, parent))

            batch, = load(expected)
            self.assertEqual(batch[0], key)
            self.assertEqual(batch[-1][0]["cameras"], [1, 2, 3])
            self.assertEqual(tuple(batch[-1][0]["results"]), study.MODES)
            changed = deepcopy(expected)
            changed[0].reverse()
            with self.assertRaises(ValueError):
                load(changed)
            with patch.dict(meta, session="next"), self.assertRaises(ValueError):
                load(expected)
            dst.read_bytes.return_value += b"x"
            with self.assertRaises(ValueError):
                load(expected)
            # Mô phỏng một adapter cố đọc nhãn. predict phải chặn trước khi
            # chạm tới reader bên ngoài, kể cả khi adapter gọi nó trực tiếp.
            inputs.side_effect = lambda _: labels.RetailGroundTruth()
            with self.assertRaises(RuntimeError):
                study.predict(MagicMock(), "all", 0, 1)
            reader.assert_not_called()
            refs.assert_not_called()


class RestartScoreTest(unittest.TestCase):
    def test_single_reset_scored_on_original_sources_and_consistent_box_votes(self):
        rows, local = _clip()
        meta = dict(session="clip", variant="synthetic", fps=15)
        scope = study.prior.prior.Session("synthetic", "clip", "rev", "frame-index",
                                          20, 28, 15, 640, 360)
        original, _ = duel.replay(rows, 15, {}, mode="duel")
        results = study.run_case(scope, rows, local, {}, 4, (1,), scope)
        batch = [dict(t=4, cameras=[1], results=results)]
        truth = [[dict(id=str(i), x=x, y=2.) for i, x in enumerate((1., 3.))] for _ in rows]
        boxes = [{c: {str(i): b[1:5] for i, b in enumerate(stream[t])}
                  for c, stream in local.items()} for t in range(len(rows))]
        with patch.object(score.scoring.audit, "references", return_value=(truth, boxes)), \
                redirect_stdout(StringIO()):
            result = score.evaluate(meta, original, local, batch)
        arms = result["trials"][0]["arms"]
        self.assertEqual(arms["off"]["actions"], dict(sameKey=0, differentKey=0, unknown=0))
        for mode in ("pair", "box", "peer", "cascade", "segment"):
            with self.subTest(mode=mode):
                self.assertEqual(arms[mode]["actions"], dict(sameKey=2, differentKey=0, unknown=0))
                self.assertEqual(arms[mode]["source"]["supported"], 2*3*7)
                self.assertEqual(arms[mode]["fixed"]["idtp"], 16)
                self.assertEqual(arms[mode]["issues"], [])

    def tied_arms(self):
        # Hai vị trí dự đoán cách đều hai mốc. Cả hai góc bỏ phiếu cho cùng
        # một mốc, tạo đúng hai khung trùng dù nhánh thử đổi thứ tự tên.
        rows = [[dict(id=name, x=1., y=2., sources=[[cam, "box"]], asset="synthetic")
                 for cam, name in enumerate("AB", 1)] for _ in range(2)]
        truth = [[dict(id=str(i), x=x, y=2.) for i, x in enumerate((.875, 1.125))]
                 for _ in rows]
        local = {c: [[["box", 40, 30, 100, 150, .8]] for _ in rows] for c in (1, 2)}
        boxes = [{c: {"0": [40, 30, 100, 150]} for c in local} for _ in rows]
        results = {name: dict(ids=[list("AB"), list(last)], events=[], repairSeconds=0.)
                   for name, last in (("off", "AB"), ("peer", "BA"), ("cascade", "AB"))}
        batch = [dict(t=1, cameras=[1, 2], results=results)]
        meta = dict(session="synthetic", variant="synthetic", fps=15)
        with patch.object(score.scoring.audit, "references", return_value=(truth, boxes)), \
                redirect_stdout(StringIO()):
            result = score.evaluate(meta, rows, local, batch)
        return result["trials"][0]["arms"]

    def test_tied_rematch_must_not_hide_switches_on_original_pairs(self):
        arms = self.tied_arms()
        off, changed = arms["off"], arms["peer"]
        self.assertEqual((off["fixed"]["switches"], off["fixed"]["idtp"]), (0, 4))
        self.assertEqual((changed["tp"], changed["idtp"], changed["switches"]), (4, 4, 0))
        self.assertEqual((changed["fixed"]["switches"], changed["fixed"]["idtp"]), (2, 2))
        self.assertEqual((changed["pairLoss"], changed["pairGain"], changed["reassigned"]), (2, 2, 2))
        self.assertEqual(changed["vsOff"]["adjacent"], dict(introduced=2, removed=0))
        self.assertTrue({"fixedIDTP", "pairLoss", "introduced"} <= set(changed["issues"]))

    def test_duplicate_ticks_equality_only_suppresses_the_original_strict_gate(self):
        arms = self.tied_arms()
        off = arms["off"]
        self.assertEqual(off["duplicateTicks"], 2)
        self.assertIn("duplicateTicks", arms["cascade"]["gateOriginal"])
        self.assertEqual(arms["cascade"]["issues"], [])
        self.assertNotIn("duplicateTicks", arms["peer"]["issues"])
        self.assertEqual(score.violations(off, off, {}), [])
        self.assertEqual(score.violations(dict(off, duplicateTicks=3), off, {}), ["duplicateTicks"])
        self.assertEqual(score.violations(dict(off, missing=1), off, {}), ["missing"])
