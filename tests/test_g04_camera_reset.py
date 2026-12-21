"""T05 · Một phiên synthetic trong RAM, sàn mét, 15 Hz, hộp 640 × 360."""

from copy import deepcopy
import unittest

from packages.identity.camera_reset import repair


def _scene(codes="aaaabbbb", *, peer=True):
    frames, local = [], {1: []}
    if peer:
        local[2] = []
    for t, code in enumerate(codes):
        row = []
        for stream in local.values():
            stream.append([])
        for i in range(2):
            sources = []
            for cam in local:
                key = f"{code}{i}" if cam == 1 else f"b{i}"
                left = 40 + 200*i + 10*(cam-1)
                local[cam][t].append([key, left, 30, left+60, 150, .8])
                sources.append([cam, key])
            row.append(dict(id=f"group-{t}-{i}", x=1.+i+t*.01, y=2.,
                            asset="synthetic", sources=sources))
        frames.append(row)
    return frames, local


class CameraResetTest(unittest.TestCase):
    def assert_unchanged(self, frames, local, modes=("peer", "cascade")):
        before = deepcopy((frames, local))
        for mode in modes:
            with self.subTest(mode=mode):
                coded, events = repair(frames, local, 15, mode=mode)
                self.assertEqual(events, [])
                self.assertEqual(coded, before[0])
                self.assertEqual((frames, local), before)

    def test_off_preserves_original_without_requiring_local(self):
        frames, _ = _scene()
        original = deepcopy(frames)
        for options in ({}, {"mode": "off"}):
            coded, events = repair(frames, None, 15, **options)
            self.assertIs(coded, frames)
            self.assertEqual((coded, events), (original, []))

    def test_unique_pairs_follow_boxes_preserving_point_and_source_order(self):
        frames, local = _scene()
        expected, _ = _scene("aaaaaaaa")
        for t in range(len(frames)):
            if t % 2:
                local[1][t].reverse()
            for row in (frames[t], expected[t]):
                if t % 3:
                    row.reverse()
                row[0]["sources"].reverse()
        original = deepcopy((frames, local))
        for mode in ("peer", "cascade"):
            coded, events = repair(frames, local, 15, mode=mode)
            self.assertEqual(coded, expected)
            self.assertCountEqual(events, [
                dict(t=4, camera=1, old=f"a{i}", new=f"b{i}", witnesses=1,
                     span=3, min_iou=1., pairs=2) for i in range(2)
            ])
            self.assertEqual((frames, local), original)

    def test_cascade_needs_two_unique_box_pairs_without_a_witness(self):
        frames, local = _scene(peer=False)
        self.assert_unchanged(frames, local, ("peer",))
        coded, events = repair(frames, local, 15, mode="cascade")
        self.assertEqual(coded, _scene("aaaaaaaa", peer=False)[0])
        self.assertEqual([(e["pairs"], e["witnesses"]) for e in events], [(2, 0)]*2)
        for frame in local[1][4:]:
            frame[1][1:4:2] = [400, 460]
        self.assert_unchanged(frames, local)

    def test_competitor_on_either_side_even_clipped_vetoes_only_ambiguous_pair(self):
        for t in (3, 4):
            with self.subTest(t=t):
                frames, local = _scene()
                # Hộp bị cắt, chỉ có trong camera, trùng 60% với hộp thứ nhất.
                local[1][t].append(["extra", 0, 30, 100, 150, .9])
                coded, events = repair(frames, local, 15, mode="peer")
                event, = events
                self.assertEqual((event["old"], event["new"], event["pairs"]), ("a1", "b1", 1))
                self.assertEqual(coded[-1][0], frames[-1][0])
                self.assertEqual(coded[-1][1]["sources"], [[1, "a1"], [2, "b1"]])

    def test_full_camera_reset_and_two_boxes_required(self):
        frames, local = _scene()
        for t in range(4, len(frames)):
            frames[t][1]["sources"][0][1] = local[1][t][1][0] = "a1"
        self.assert_unchanged(frames, local)
        for t, row in enumerate(frames):
            row.pop()
            for stream in local.values():
                stream[t].pop()
        self.assert_unchanged(frames, local)

    def test_competitor_at_iou_point_three_blocks_even_an_exact_half_match(self):
        frames, local = _scene()
        for row in local[1][4:]:
            row[0][1:4:2] = [60, 120]  # intersection 40, union 80
        _, events = repair(frames, local, 15, mode="peer")
        self.assertCountEqual([e["min_iou"] for e in events], [.5, 1.])
        local[1][4].append(["extra", 40, 30, 58, 150, .9])  # 18 / 60
        _, events = repair(frames, local, 15, mode="peer")
        self.assertEqual([e["old"] for e in events], ["a1"])

    def test_full_window_requires_continuous_floor_and_intact_boxes(self):
        for codes in ("aabbb", "aaabb"):
            self.assert_unchanged(*_scene(codes))
        for t in (1, 6):
            frames, local = _scene()
            for box in local[1][t]:
                box[-1] = .44
            self.assert_unchanged(frames, local)
            frames, local = _scene()
            for point in frames[t]:
                point["x"] += 1.
            self.assert_unchanged(frames, local)

    def test_disagreeing_witness_vetoes_even_cascade(self):
        frames, local = _scene()
        for a, b in frames[4:]:
            a["sources"][1], b["sources"][1] = b["sources"][1], a["sources"][1]
        self.assert_unchanged(frames, local)

    def test_no_chains_or_reuse_across_reset_including_unprojected_boxes(self):
        for codes in ("aaaabbbbcccc", "aaaabbbbaaaa"):
            self.assert_unchanged(*_scene(codes))
        for t, key in ((0, "b0"), (7, "a0")):
            frames, local = _scene()
            local[1][t].append([key, 420, 40, 480, 150, .9])
            self.assert_unchanged(frames, local)

    def test_key_reused_after_gap_outside_support_window_is_not_aliased(self):
        for gap in (1, 8):
            frames, local = _scene("aaaaabbbbb")
            local[1][gap].clear()
            for p in frames[gap]:
                p["sources"].pop(0)
            with self.subTest(gap=gap):
                self.assert_unchanged(frames, local)

    def test_segment_rejects_reused_old_key_and_stops_before_new_key_returns(self):
        frames, local = _scene("aaaaabbbbb")
        local[1][1].clear()
        for p in frames[1]:
            p["sources"].pop(0)
        self.assert_unchanged(frames, local, ("segment",))
        frames, local = _scene("aaaaabbbbb")
        local[1][8].clear()
        for p in frames[8]:
            p["sources"].pop(0)
        expected, _ = _scene("aaaaaaaaaa")
        coded, events = repair(frames, local, 15, mode="segment")
        self.assertEqual([e["stop"] for e in events], [8, 8])
        self.assertEqual(coded, expected[:8] + frames[8:])

    def test_duplicate_missing_and_misaligned_local_fail_closed(self):
        frames, local = _scene()
        for problem in ("duplicate", "missing", "clock", "camera"):
            bad = deepcopy(local)
            if problem == "duplicate":
                bad[1][4].append(bad[1][4][0][:])
            elif problem == "missing":
                bad[1][4].pop()
            elif problem == "clock":
                bad[1].pop()
            else:
                del bad[2]
            with self.subTest(problem=problem), self.assertRaises(ValueError):
                repair(frames, bad, 15, mode="cascade")
