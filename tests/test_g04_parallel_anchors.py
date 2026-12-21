"""T09 · Một phiên synthetic trong RAM, sàn XY mét, nhịp danh định 15 Hz."""
from copy import deepcopy
from itertools import permutations
from unittest import TestCase

from packages.identity.parallel_anchors import partition


HZ = 15
T = 4
# Cùng mã cục bộ ở hai camera khác nhau không phải cùng một nguồn.
U, V = (11, 2), (22, 2)


def point(x, *sources):
    return dict(x=x, y=2., sources=[list(s) for s in sources],
                asset="synthetic", extra={"score": .75})


def clip(span=1):
    """Hai chủ đi song song. Camera 33 thấy cả hai suốt phiên."""
    rows = []
    for t in range(2 * T + span):
        x = 2. + (t - T) / HZ
        a = point(x, (22, 1), (33, 1))
        b = point(x + 1., (11, 1), (33, 2))
        if T <= t < T + span:
            rows.append([a, b, point(x + .5, U, V)])
        else:
            a["sources"].append(list(U))
            b["sources"].append(list(V))
            rows.append([a, b])
    return rows


def rival_clip(*peers):
    """Hai khung sát T gán U cho nhóm khác cách chủ cũ khoảng 4 m."""
    rows = clip()
    for t in (T - 1, T + 1):
        rows[t][0]["sources"].remove(list(U))
        rows[t].append(point(6., U, *peers))
    return rows


class ParallelAnchorsTest(TestCase):
    def checked(self, rows):
        before = deepcopy(rows)
        out, events = partition(rows, HZ, enabled=True)
        self.assertEqual(rows, before)
        for previous, current in zip(before, out, strict=True):
            self.assertCountEqual([s for p in previous for s in p["sources"]],
                                  [s for p in current for s in p["sources"]])
        return out, events

    def refused(self, rows):
        out, events = self.checked(rows)
        self.assertEqual(events, [])
        self.assertEqual(out, rows)

    def test_disabled_is_noop(self):
        rows = clip()
        before = deepcopy(rows)
        out, events = partition(rows, HZ)
        self.assertIs(out, rows)
        self.assertEqual(rows, before)
        self.assertEqual(events, [])

    def test_split_preserves_owners_and_logs_original_indices(self):
        rows = clip()
        rows[T].insert(0, rows[T].pop())
        rows[T].append(point(8., (44, 1)))
        for t, row in enumerate(rows):
            for i, p in enumerate(row):
                p["id"] = 10 * t + i
        out, events = self.checked(rows)
        expected = deepcopy(rows)
        expected[T].pop(0)
        for p, token in zip(expected[T][:2], (U, V), strict=True):
            p["sources"] = sorted(p["sources"] + [list(token)])
        self.assertEqual(out, expected)
        event, = events
        self.assertEqual((event["t"], event["origin"]), (T, 0))
        self.assertCountEqual([(tuple(m["source"]), m["target"]) for m in event["moves"]],
                              [(U, 1), (V, 2)])
        for move in event["moves"]:
            self.assertEqual((move["left"], move["right"]), (T - 1, T + 1))
            self.assertEqual(move["supportTicks"], [t for t in range(len(rows)) if t != T])
            self.assertAlmostEqual(move["motion"], 0.)
        for row in rows:
            for p in row:
                del p["id"]
        self.assertEqual(self.checked(rows)[1], events)
        self.refused(out)

    def test_camera_renaming_and_input_order_do_not_choose_the_owner(self):
        for cameras in permutations((11, 22, 33)):
            with self.subTest(cameras=cameras):
                rename = dict(zip((11, 22, 33), cameras))
                rows = clip()
                for row in rows:
                    row.reverse()
                    for p in row:
                        p["sources"] = [[rename[c], key] for c, key in reversed(p["sources"])]
                out, events = self.checked(rows)
                event, = events
                self.assertEqual((event["t"], event["origin"]), (T, 0))
                self.assertCountEqual([(m["source"], m["target"]) for m in event["moves"]],
                                      [([rename[11], 2], 2), ([rename[22], 2], 1)])
                self.assertEqual(len(out[T]), 2)
                for owner, prior in zip(out[T], rows[T - 1], strict=True):
                    self.assertAlmostEqual(owner["x"], prior["x"] + 1 / HZ)
                    self.assertCountEqual(owner["sources"], prior["sources"])

    def test_two_valid_proposals_sharing_one_owner_are_both_rejected(self):
        # Hai nhóm dư cùng nhắm tới A, chủ còn lại lần lượt là B và C.
        for first, second in ((True, False), (False, True), (True, True)):
            with self.subTest(first=first, second=second):
                rows = clip()
                for t, row in enumerate(rows):
                    a, b = row[:2]
                    x = a["x"]
                    c = point(x - 1., (44, 1), (33, 3))
                    row.append(c)
                    if t == T and not first:
                        row.pop(2)
                        a["sources"].append(list(U))
                        b["sources"].append(list(V))
                    if t == T and second:
                        row.append(point(x - .5, (44, 2), (22, 3)))
                    else:
                        a["sources"].append([44, 2])
                        c["sources"].append([22, 3])
                if first and second:
                    self.refused(rows)
                    rows[T].reverse()
                    self.refused(rows)
                else:
                    _, events = self.checked(rows)
                    event, = events
                    self.assertEqual(event["t"], T)
                    self.assertIn(0, [m["target"] for m in event["moves"]])

    def test_disjoint_proposals_can_both_succeed_in_one_frame(self):
        rows = clip()
        for row, other in zip(rows, clip(), strict=True):
            for p in other:
                p["y"] += 3.
                p["sources"] = [[c + 100, key] for c, key in p["sources"]]
            row.extend(other)
        out, events = self.checked(rows)
        self.assertCountEqual([(e["t"], e["origin"]) for e in events], [(T, 2), (T, 5)])
        self.assertEqual(len(out[T]), 4)
        for owner, prior in zip(out[T], rows[T - 1], strict=True):
            self.assertCountEqual(owner["sources"], prior["sources"])

    def test_no_bridge_over_lost_or_reissued_source(self):
        for step in (-1, 1):
            for offset in (1, 2):
                for replacement in (None, [11, 9]):
                    with self.subTest(step=step, offset=offset, replacement=replacement):
                        rows = clip()
                        sources = rows[T + step * offset][0]["sources"]
                        sources.remove(list(U))
                        if replacement:
                            sources.append(replacement)
                        self.refused(rows)

    def test_missing_flank_or_interrupted_anchor_rejects_whole_pair(self):
        self.refused(clip()[T - 1:])
        self.refused(clip()[:T + 2])
        for step in (-1, 1):
            rows = clip()
            rows[T + step][1]["sources"][1] = [33, 9]
            self.refused(rows)
            rows = clip()
            rows[T + step] = []
            self.refused(rows)

    def test_two_other_cameras_claiming_source_stop_the_vote(self):
        self.refused(rival_clip((44, 4), (55, 4)))

    def test_two_view_competitor_also_blocks(self):
        self.refused(rival_clip((44, 4)))

    def test_nearby_points_without_shared_camera_are_insufficient(self):
        rows = clip()
        for row in rows:
            row[1]["sources"][1][0] = 44
        self.refused(rows)

    def test_separation_and_motion_must_hold_even_with_source_votes(self):
        rows = clip()
        for row in rows:
            row[1]["x"] = row[0]["x"] + .5
        self.refused(rows)
        rows = clip()
        rows[T][2]["x"] += .33
        self.refused(rows)
        rows = clip()
        rows[T][0]["y"] += .33
        self.refused(rows)
        rows = clip()
        rows[T - 1][0]["y"] -= .4
        rows[T + 1][0]["y"] += .4
        self.refused(rows)

    def test_duration_limit_uses_original_evidence_without_feedback(self):
        out, events = self.checked(clip(6))
        self.assertEqual([e["t"] for e in events], list(range(T, T + 6)))
        self.assertTrue(all(len(row) == 2 for row in out))
        for event in events:
            for move in event["moves"]:
                self.assertEqual((move["left"], move["right"]), (T - 1, T + 6))
        self.refused(clip(7))

    def test_invalid_clock_and_duplicate_sources(self):
        for hz in (0, -1, True, 15.0):
            with self.subTest(hz=hz), self.assertRaises(ValueError):
                partition(clip(), hz, enabled=True)
        for source in (U, (33, 9)):
            rows = clip()
            rows[T][0]["sources"].append(list(source))
            before = deepcopy(rows)
            with self.assertRaises(ValueError):
                partition(rows, HZ, enabled=True)
            self.assertEqual(rows, before)
