"""T07 · Chỉ dùng phiên synthetic trong bộ nhớ, đồng hồ danh định, XY mét."""
from copy import deepcopy
import json
import unittest

from packages.identity.crossing_swap import refine


HZ = 15
T = 6


def point(name, key, x, y, views=(37, 801)):
    return dict(id=name, x=x, y=y, sources=[[cam, key] for cam in views],
                asset="synthetic", extra={"score": .75})


def crossing(stop=None, n=14, hz=HZ):
    """Hai điểm đi ngược chiều. Nếu có stop, cả hai quay lại và cắt lần nữa."""
    frames = []
    for t in range(n):
        offset = t - T + .5
        if stop is not None:
            offset = min(offset, stop - t - .5)
        dx = offset / hz
        row = [point("mây", "u/α", dx, .04), point("gió", "v:β", -dx, -.04)]
        if t >= T and (stop is None or t < stop):
            row[0]["id"], row[1]["id"] = row[1]["id"], row[0]["id"]
        frames.append(row)
    return frames


class CrossingSwapTest(unittest.TestCase):
    def unchanged(self, rows, hz=HZ):
        before = deepcopy(rows)
        out, events = refine(rows, hz, enabled=True)
        self.assertEqual(rows, before)
        self.assertEqual(out, before)
        self.assertEqual(events, [])

    def test_disabled_returns_original(self):
        rows = crossing()
        before = deepcopy(rows)
        out, events = refine(rows, HZ)
        self.assertIs(out, rows)
        self.assertEqual(events, [])
        self.assertEqual(rows, before)

    def test_crossing_preserves_points_and_logs_both_predictions(self):
        rows = crossing()
        expected = []
        for j, row in enumerate(rows):
            row.insert(j % 3, point("ngoài", "k", -4., .3))
            if j % 2:
                row.reverse()
                for p in row:
                    p["sources"].reverse()
            original = {"u/α": "mây", "v:β": "gió", "k": "ngoài"}
            expected.append([dict(p, id=original[p["sources"][0][1]]) for p in row])
        before = deepcopy(rows)
        out, events = refine(rows, HZ, enabled=True)
        self.assertEqual(rows, before)
        self.assertEqual(out, expected)
        for row, was in zip(out, before):
            self.assertCountEqual([p["id"] for p in row], [p["id"] for p in was])
        event, = events
        self.assertEqual((event["t"], event["stop"], event["span"]), (T, len(rows), 3))
        self.assertEqual(event["anchors"], [2, 2])
        self.assertEqual({rows[T-1][i]["id"] for i in event["indices"]}, {"mây", "gió"})
        check, = event["boundaries"]
        self.assertEqual(check["kept"], [0, 0])
        for direction in ("forward", "backward"):
            self.assertEqual(len(check[direction]), 2)
            for error in check[direction]:
                self.assertAlmostEqual(error["swap"], 0.)
                self.assertLess(error["swap"], error["keep"])
        log = json.dumps(events, allow_nan=False, ensure_ascii=False)
        self.assertEqual(json.loads(log), events)
        for token in ("mây", "gió", "u/α", "v:β", "extra"):
            self.assertNotIn(token, log)
        self.assertEqual(refine(rows, HZ, enabled=True), (out, events))
        self.unchanged(out)

    def test_bounded_swap_keeps_both_ends_and_later_reappearance(self):
        stop = T + 8
        rows = crossing(stop, n=stop + 5)
        rows.extend([[], deepcopy(rows[0])])
        out, events = refine(rows, HZ, enabled=True)
        event, = events
        self.assertEqual([b["t"] for b in event["boundaries"]], [T, stop])
        self.assertEqual(event["stop"], stop)
        self.assertEqual(out[:T], rows[:T])
        self.assertEqual(out[stop:], rows[stop:])
        for row in out[T:stop]:
            self.assertEqual([p["id"] for p in row], ["mây", "gió"])

    def test_bad_return_rejects_entire_swap(self):
        stop = T + 8
        rows = crossing(stop, n=stop + 5)
        for row in rows[stop:]:
            for p, q in zip(row, reversed(deepcopy(row))):
                p.update(x=q["x"], y=q["y"])
        self.unchanged(rows)

    def test_disjoint_pairs_at_same_tick_and_vertical_motion(self):
        rows = crossing(hz=5)
        for row in rows:
            row.extend([point("p-"+p["id"], "s-"+p["sources"][0][1], 4-p["y"], p["x"])
                        for p in row])
        out, events = refine(rows, 5, enabled=True)
        self.assertEqual(len(events), 2)
        for row in out:
            self.assertEqual([p["id"] for p in row], ["mây", "gió", "p-mây", "p-gió"])

    def test_replay_from_json_under_permutation_and_renaming(self):
        for hz in (5, 10, 15, 25, 30):
            with self.subTest(hz=hz):
                rows = crossing(hz=hz)
                for j, row in enumerate(rows):
                    for p in row:
                        p["id"] = {"mây": "A", "gió": "Z"}[p["id"]]
                        p["x"] = 50 - p["x"]
                        p["y"] -= 10
                        p["sources"] = [(1000+cam, key[::-1]) for cam, key in p["sources"]]
                    if j % 2:
                        row.reverse()
                out, events = refine(rows, hz, enabled=True)
                event, = json.loads(json.dumps(events, allow_nan=False))
                a, b = (rows[event["t"]-1][i]["id"] for i in event["indices"])
                expected = deepcopy(rows)
                for row in expected[event["t"]:event["stop"]]:
                    for p in row:
                        p["id"] = {a: b, b: a}[p["id"]]
                self.assertEqual(out, expected)
                self.assertEqual((event["t"], event["stop"]), (T, len(rows)))

    def test_same_pair_new_run_without_propagation(self):
        first = crossing(stop=T+8, n=T+12)
        second = crossing()
        rows = first + [[]] + second
        out, events = refine(rows, HZ, enabled=True)
        self.assertEqual([(e["t"], e["stop"]) for e in events],
                         [(T, T+8), (len(first)+1+T, len(rows))])
        self.assertEqual(out[T+8:len(first)+1+T], rows[T+8:len(first)+1+T])
        self.unchanged(out)

    def test_parallel_with_spurious_source_exchange(self):
        rows = crossing()
        for j, row in enumerate(rows):
            for p in row:
                p.update(x=j/HZ, y=.12 if p["id"] == "mây" else -.12)
        self.unchanged(rows)

    def test_correct_crossing_without_change_of_owner(self):
        rows = crossing()
        for a, b in rows[T:]:
            a["id"], b["id"] = b["id"], a["id"]
        self.unchanged(rows)

    def test_motion_tie_and_near_tie(self):
        for gap in (0, .005):
            rows = crossing()
            for j, (a, b) in enumerate(rows):
                a.update(x=j/HZ, y=0)
                b.update(x=j/HZ, y=gap)
            self.unchanged(rows)

    def test_one_direction_only(self):
        # Tới trước biên, +x và -x dự báo đúng phía. Sau biên, hai điểm
        # dừng tại chỗ nên ngoại suy ngược lại ủng hộ phương án giữ mã.
        rows = crossing()
        for j, (a, b) in enumerate(rows):
            dx = min(j - T + .5, .5) / HZ
            a.update(x=dx, y=0)
            b.update(x=-dx, y=0)
        self.unchanged(rows)
        self.unchanged(rows[::-1])

    def test_one_path_only(self):
        rows = crossing()
        for j, (a, b) in enumerate(rows):
            a.update(x=(j - T + .5) / HZ, y=0)
            b.update(x=.1 if j < T else -.1, y=0)
        self.unchanged(rows)

    def test_no_reciprocal_sources_or_lost_anchor(self):
        rows = crossing()
        for _, b in rows[T:]:
            b["sources"] = [[37, "other"], [801, "other"]]
        self.unchanged(rows)
        for j in (T-2, T, T+2, T+5):
            rows = crossing()
            rows[j][0]["sources"].pop()
            self.unchanged(rows)

    def test_no_view_distinguishes_both_paths(self):
        rows = crossing()
        for _, b in rows:
            b["sources"] = [[38, "u/α"], [802, "u/α"]]
        self.unchanged(rows)

    def test_keep_ties_crossed_votes_on_one_track(self):
        rows = crossing()
        for row in rows:
            for p in row:
                if p["id"] == "mây":
                    p["sources"].extend([[7, "z"], [8, "z"]])
        self.unchanged(rows)

    def test_third_owner_of_auxiliary_source_even_after_gap(self):
        for j in (T, T+2):
            rows = crossing()
            rows[T-1][0]["sources"].append([200, "share"])
            rows[j].append(point("c", "share", 0., .5, (200,)))
            self.unchanged(rows)

    def test_too_short_gap_or_residual(self):
        self.unchanged([])
        self.unchanged(crossing()[T-2:])
        self.unchanged(crossing()[:T+2])
        self.unchanged(crossing(stop=T+2))
        for j in (T-2, T, T+4, -1):
            rows = crossing()
            rows[j].pop()
            self.unchanged(rows)
        rows = crossing()
        self.unchanged(rows + [[], deepcopy(rows[0])])

    def test_repeated_reciprocal_edges_are_ambiguous(self):
        rows = crossing(stop=T+6, n=T+15)
        for a, b in rows[-4:]:
            a["id"], b["id"] = b["id"], a["id"]
        self.unchanged(rows)

    def test_far_apart_or_implausible_motion(self):
        rows = crossing()
        for a, _ in rows:
            a["y"] += 2
        self.unchanged(rows)
        rows = crossing()
        rows[-1][0]["y"] += 2
        self.unchanged(rows)

    def test_clock_and_switch(self):
        for hz in (0, -1, True, 1.5, "15"):
            with self.assertRaises(ValueError):
                refine([], hz, enabled=True)
        with self.assertRaises(ValueError):
            refine([], HZ, enabled="off")

    def test_invalid_observations(self):
        a, b = crossing()[0]
        for value in ("", 1, None):
            with self.assertRaises(ValueError):
                refine([[dict(a, id=value)]], HZ, enabled=True)
        for value in (True, float("inf"), float("nan"), "0"):
            with self.assertRaises(ValueError):
                refine([[dict(a, y=value)]], HZ, enabled=True)
        for sources in ([], [[False, "v"]], [[0, "v"]], [[1, ""]], [[1, 7]],
                        [[37, "u/α"]], [[5, "x"], [5, "y"]]):
            with self.assertRaises(ValueError):
                refine([[a, dict(b, sources=sources)]], HZ, enabled=True)
        with self.assertRaises(ValueError):
            refine([[a, dict(b, id=a["id"])]], HZ, enabled=True)


if __name__ == "__main__":
    unittest.main()
