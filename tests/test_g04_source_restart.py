"""T04 · Kiểm thử synthetic trong bộ nhớ, một phiên, không cần mô hình."""

from copy import deepcopy
from itertools import groupby, product
import json
import unittest

from packages.identity.source_restart import repair


def _clip(names="aaaabbbb", camera=17, peers=(3, 9)):
    frames = []
    for t, name in enumerate(names):
        sources = [[c, "steady"] for c in peers]
        sources.insert(t % (len(peers) + 1), [camera, name])
        frames.append([dict(id=f"group-{t}", x=1 + t*.02, y=2., sources=sources, weight=.7)])
    return frames


def _boxes(frames):
    local = {}
    for t, row in enumerate(frames):
        for point in row:
            for cam, key in point["sources"]:
                if cam not in local:
                    local[cam] = [[] for _ in frames]
                local[cam][t].append([key, 50+t, 30, 100+t, 150, .8])
    return local


class SourceRestartTest(unittest.TestCase):
    def assert_rejected(self, frames, local=None, hz=15, modes=("pair", "box")):
        local = _boxes(frames) if local is None else local
        original = deepcopy((frames, local))
        for mode in modes:
            with self.subTest(mode=mode):
                self.assertEqual(repair(frames, local, hz, mode=mode), (frames, []))
                self.assertEqual((frames, local), original)

    def test_default_bypasses_all_coding(self):
        frames = _clip()
        coded, events = repair(frames, None, 15)
        self.assertIs(coded, frames)
        self.assertEqual(events, [])
        self.assertEqual(repair([], {}, 15, mode="pair"), ([], []))

    def test_only_new_source_is_renamed_until_end_of_track(self):
        frames = _clip("aaaabbbbbbbb")
        for t, row in enumerate(frames):
            # Cùng chuỗi mã tại camera khác phải giữ nguyên.
            row.insert(t % 2, dict(id="other", x=5., y=3., sources=[[21, "b"]]))
        local = _boxes(frames)
        original = deepcopy((frames, local))
        expected = deepcopy(frames)
        for row in expected:
            for point in row:
                for source in point["sources"]:
                    if source == [17, "b"]:
                        source[1] = "a"
        for mode in ("pair", "box"):
            coded, events = repair(frames, local, 15, mode=mode)
            self.assertEqual(coded, expected)
            self.assertEqual(json.loads(json.dumps(events, allow_nan=False)), events)
            event, = events
            self.assertEqual([event[k] for k in ("t", "camera", "old", "new")], [4, 17, "a", "b"])
            self.assertEqual((event["span"], event["witnesses"]), (3, 2))
            self.assertEqual("min_iou" in event, mode == "box")
            coded[-1][0]["sources"][0][1] = "changed"
            self.assertEqual((frames, local), original)

    def test_rounds_up_each_side_of_nominal_window(self):
        for names in ("aabbb", "aaabb"):
            self.assert_rejected(_clip(names))
        frames = _clip("aaabbb")
        self.assert_rejected(frames, hz=16)
        for hz in (11, 15):
            self.assertEqual(len(repair(frames, _boxes(frames), hz, mode="pair")[1]), 1)

    def test_two_same_witnesses_required_across_entire_window(self):
        self.assert_rejected(_clip(peers=(9,)))
        for t in (1, 3, 4, 6):
            frames = _clip()
            source = next(s for s in frames[t][0]["sources"] if s[0] == 9)
            frames[t][0]["sources"].remove(source)
            frames[t].append(dict(id="split", x=1., y=2., sources=[source]))
            self.assert_rejected(frames)

    def test_additional_missing_witness_outside_pair_is_allowed(self):
        frames = _clip(peers=(3, 9, 11))
        frames[1][0]["sources"].remove([11, "steady"])
        events = repair(frames, _boxes(frames), 15, mode="pair")[1]
        self.assertEqual([e["witnesses"] for e in events], [2])

    def test_same_camera_and_adjacent_frames_required(self):
        frames = _clip()
        for row in frames[4:]:
            next(s for s in row[0]["sources"] if s[0] == 17)[0] = 23
        self.assert_rejected(frames)
        frames = _clip()
        frames.insert(4, [])
        self.assert_rejected(frames)

    def test_floor_jump_near_or_across_boundary_abstains(self):
        for t in (1, 3, 4, 6):
            frames = _clip()
            frames[t][0]["y"] += 1.
            self.assert_rejected(frames)

    def test_local_only_appearances_and_duplicates_veto_repair(self):
        frames = _clip()
        for t, key in ((0, "b"), (3, "b"), (4, "a"), (7, "a"), (4, "b")):
            local = _boxes(frames)
            local[17][t].append([key, 30, 40, 80, 120, .7])
            self.assert_rejected(frames, local)
        for cam in (17, 9):
            local = _boxes(frames)
            local[cam][5].clear()
            self.assert_rejected(frames, local)
        self.assert_rejected(frames, {})

    def test_reused_key_or_chain_never_propagates(self):
        for names in ("aaaabbbbaaaa", "aaaabbbbcccc", "aaaabbbbccccdddd"):
            self.assert_rejected(_clip(names))

    def test_exhaustive_two_keys_and_missing_observations(self):
        # Trong cảnh cố định này chỉ hai đoạn đơn liền nhau là hợp lệ.
        # Dấu chấm ở đầu và cuối phiên không tham gia vào hai đoạn.
        for states in product("ab.", repeat=8):
            seq = "".join(states)
            frames = _clip(seq)
            for row, state in zip(frames, states, strict=True):
                if state == ".":
                    row[0]["sources"].remove([17, "."])
            local = _boxes(frames)
            runs = [(key, len(list(run))) for key, run in groupby(seq.strip("."))]
            for hz, minimum in ((10, 2), (15, 3)):
                expected = []
                if len(runs) == 2 and all(n >= minimum for _, n in runs):
                    old, new = runs[0][0], runs[1][0]
                    expected.append((seq.index(new), 17, old, new))
                for mode in ("pair", "box"):
                    coded, events = repair(frames, local, hz, mode=mode)
                    got = [(e["t"], e["camera"], e["old"], e["new"]) for e in events]
                    self.assertEqual(got, expected, (seq, hz, mode))
                    if expected:
                        keys = {k for row in coded for c, k in row[0]["sources"] if c == 17}
                        self.assertEqual(keys, {old})
                    else:
                        self.assertEqual(coded, frames)

    def test_unrelated_late_or_early_reuse_outside_window(self):
        for names, t, key in (("aaaaabbbbb", 0, "a"), ("aaaaabbbbb", 9, "b")):
            frames = _clip(names)
            frames[t][0]["sources"].remove([17, key])
            # Cách đoạn chính đúng một khung trống, chỉ còn dấu vết trong local.
            local = _boxes(frames)
            local[17][t].append([key, 45, 32, 95, 160, .9])
            gap = 1 if t == 0 else len(frames) - 2
            frames[gap][0]["sources"].remove([17, key])
            local[17][gap].clear()
            self.assert_rejected(frames, local)

    def test_floor_can_reveal_local_stream_disagreement(self):
        frames = _clip()
        local = _boxes(frames)
        frames[-1].append(dict(id="conflict", x=4., y=2., sources=[[17, "a"]]))
        self.assert_rejected(frames, local)

    def test_split_or_merge_remains_ambiguous_even_with_one_far_rival(self):
        frames = _clip(peers=(3, 9, 11, 13))
        for row in frames[4:]:
            row[0]["sources"] = [s for s in row[0]["sources"] if s[0] not in (11, 13)]
            row.append(dict(id="rival", x=6., y=2.,
                            sources=[[17, "c"], [11, "steady"], [13, "steady"]]))
        self.assert_rejected(frames)
        self.assert_rejected(frames[::-1])

    def test_independent_pairs_in_same_camera_preserve_order(self):
        frames = _clip()
        for t, (row, other) in enumerate(zip(frames, _clip("xxxxyyyy", peers=(5, 7)), strict=True)):
            row.insert(t % 2, dict(other[0], id="second", x=8.))
        coded, events = repair(frames, _boxes(frames), 15, mode="pair")
        self.assertEqual([(e["old"], e["new"]) for e in events], [("a", "b"), ("x", "y")])
        for row, original in zip(coded, frames, strict=True):
            self.assertEqual([p["id"] for p in row], [p["id"] for p in original])
            self.assertEqual({k for p in row for c, k in p["sources"] if c == 17}, {"a", "x"})

    def test_permutations_and_camera_scoped_names(self):
        frames = _clip(camera=47)
        for row, other in zip(frames, _clip("bbbbaaaa", camera=37, peers=(5, 7)), strict=True):
            row.append(dict(other[0], id="second", x=8.))
        local = _boxes(frames)
        # Hộp không thuộc nhóm sàn vẫn có thể đổi thứ tự trong luồng.
        for boxes in local[47]:
            boxes.append(["unused", 200, 50, 270, 170, .8])
        coded, events = repair(frames, local, 15, mode="box")
        self.assertEqual([e["camera"] for e in events], [37, 47])
        for clip in (frames, coded):
            for row in clip:
                row.reverse()
                for point in row:
                    point["sources"].reverse()
        for stream in local.values():
            for boxes in stream:
                boxes.reverse()
        self.assertEqual(repair(frames, dict(reversed(local.items())), 15, mode="box"),
                         (coded, events))

    def test_box_checks_full_window_but_not_distant_scores(self):
        frames = _clip()
        local = _boxes(frames)
        for t in (0, 7):
            local[17][t][0][-1] = .1
        self.assertEqual(len(repair(frames, local, 15, mode="box")[1]), 1)
        for t in (1, 6):
            weak = deepcopy(local)
            weak[17][t][0][-1] = .1
            self.assert_rejected(frames, weak, modes=("box",))

    def test_box_adds_iou_margin_and_quality_vetoes(self):
        frames = _clip()
        for field, value in ((1, 2), (2, 2), (3, 638), (4, 358), (3, 40), (5, .44),
                             (5, 1.1), (5, True), (5, float("nan")), (1, float("inf"))):
            local = _boxes(frames)
            local[17][4][0][field] = value
            self.assert_rejected(frames, local, modes=("box",))
            self.assertEqual(len(repair(frames, local, 15, mode="pair")[1]), 1)
        local = _boxes(frames)
        for row in local[17][4:]:
            row[0][1:4:2] = [220, 270]
        self.assert_rejected(frames, local, modes=("box",))

    def test_bad_configuration_or_clock_is_rejected(self):
        frames = _clip()
        for hz in (True, 15., 0, -1):
            with self.assertRaises(ValueError):
                repair(frames, _boxes(frames), hz, mode="pair")
        with self.assertRaises(ValueError):
            repair(frames, _boxes(frames), 15, mode="other")
        for local in ({17: [[]]}, {True: [[] for _ in frames]}, {17.: [[] for _ in frames]}):
            with self.assertRaises(ValueError):
                repair(frames, local, 15, mode="box")

    def test_reject_ambiguous_or_invalid_floor_input(self):
        for source in ([3, "other"], [False, "b"], [9., "dup"], [8, ""]):
            frames = _clip()
            frames[0][0]["sources"].append(source)
            with self.assertRaises(ValueError):
                repair(frames, {}, 15, mode="pair")
        frames = _clip()
        frames[-1].append(dict(id="dup", x=1., y=2., sources=[[17, "b"]]))
        with self.assertRaises(ValueError):
            repair(frames, {}, 15, mode="pair")
        frames = _clip()
        frames[3][0]["x"] = float("nan")
        with self.assertRaises(ValueError):
            repair(frames, {}, 15, mode="pair")


if __name__ == "__main__":
    unittest.main()
