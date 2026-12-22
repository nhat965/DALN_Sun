"""ID6 ngoại tuyến. Chỉ dùng phiên synthetic trong bộ nhớ, XY mét và nhịp danh định."""
from collections import Counter
from copy import deepcopy
from dataclasses import replace
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import scipy.optimize  # noqa: F401 - nạp trước khi cô lập các import của bộ chấm
import scripts
from packages.identity import segment_boundary as boundary


def _offline_api():
    # Tránh đọc trọng số Graph52 và dữ liệu của replay khi nạp các mô-đun.
    # Giữ Session, check_frame, compare và các phép đếm thật của ID6.
    graph = SimpleNamespace(q=SimpleNamespace(id2=None, KEYS=()))
    anchor = SimpleNamespace(graph=graph)
    with patch.dict(sys.modules), patch.dict(
        vars(scripts), g04_main=None, g04_duel_anchor_replay=anchor,
        g04_duel_fusion_replay=None, multiview_score=None, mmptrack_market_transfer=None,
    ):
        from scripts import g04_duel_fusion
        graph.run = SimpleNamespace(model=g04_duel_fusion)
        from scripts import g04_duel_system, g04_segment_boundary, g04_segment_boundary_score
        return g04_duel_system.Session, g04_segment_boundary, g04_segment_boundary_score


Session, driver, score = _offline_api()
HZ = 5
T = 12


def point(name, cams=(1, 2), x=1.0, key="u"):
    return dict(id=name, x=x, y=2.0, sources=[[c, key] for c in cams], asset="synthetic")


def clip():
    return [[point(name)] for name in "a"*T + "b"*T]


def fork(tied=False):
    frames = [[point("a", (1, 2, 3, 4))] for _ in range(T)]
    frames.extend([point("a" if tied and i == 1 else "b"), point("c", (3, 4))]
                  for i in range(T+2))
    return frames


def edges(rows):
    """Cạnh theo vị trí quan sát, kể cả qua khoảng hở và khi đổi tên toàn đoạn."""
    last, result = {}, set()
    for t, row in enumerate(rows):
        for i, p in enumerate(row):
            name = p["id"]
            if name in last:
                result.add((last[name], (t, i)))
            last[name] = (t, i)
    return result


class BoundaryTest(unittest.TestCase):
    def setUp(self):
        self.rows = clip()
        self.session = Session("synthetic", "trial", "cal", "frame-index",
                               50, 50 + len(self.rows), HZ, 640, 360)

    def test_off_is_identity_without_scope(self):
        original = deepcopy(self.rows)
        for rows, events in (boundary.refine(self.rows, HZ),
                             driver.compare(self.session, self.rows, mode="off")):
            self.assertIs(rows, self.rows)
            self.assertEqual(rows, original)
            self.assertEqual(events, [])

    def test_enabled_preserves_order_xy_sources_and_input(self):
        for t, row in enumerate(self.rows):
            row[0]["x"] += .02*t
            row.insert(t % 2, point("side", x=3.0, key="v"))
        original = deepcopy(self.rows)
        for mode in ("isolated", "direct", "context", "split"):
            with self.subTest(mode=mode):
                out, events = driver.compare(self.session, self.rows, scope=self.session, mode=mode)
                self.assertEqual(self.rows, original)
                self.assertEqual(out, [[dict(p, id="a") if p["id"] == "b" else p
                                        for p in row] for row in original])
                event, = events
                self.assertEqual((event["t"], event["linked"]), (T, T))
                self.assertEqual(event["votes"][0]["pair"], [[1, "u"], [2, "u"]])

    def test_scope_required_and_exact(self):
        with self.assertRaises(ValueError):
            driver.compare(self.session, self.rows, mode="split")
        for field, wrong in dict(store="elsewhere", session="next", calibration="new",
                                 clock="pts", start=51, stop=99, fps=10,
                                 width=320, height=180, unit="mm").items():
            scope = replace(self.session, **{field: wrong})
            with self.subTest(field=field), self.assertRaises(ValueError):
                driver.compare(self.session, self.rows, scope=scope, mode="direct")

    def test_invalid_session_even_when_scope_matches(self):
        for field, bad in (("clock", ""), ("fps", True), ("stop", 75), ("unit", "cm")):
            session = replace(self.session, **{field: bad})
            with self.subTest(field=field), self.assertRaises(ValueError):
                driver.compare(session, self.rows, scope=session, mode="split")

    def test_invalid_scope_clock_cannot_compare_equal_to_integer(self):
        # So sánh dataclass đơn thuần coi 5.0 bằng 5 và False bằng 0.
        session = replace(self.session, start=0, stop=len(self.rows))
        for field, value in (("fps", float(HZ)), ("start", False)):
            scope = replace(session, **{field: value})
            with self.subTest(field=field):
                with self.assertRaises(ValueError):
                    scope.check(self.rows)
                with self.assertRaises(ValueError):
                    driver.compare(session, self.rows, scope=scope, mode="split")

    def test_clock_mode_and_invalid_observations(self):
        for hz in (0, -1, True, 5.0):
            with self.subTest(hz=hz), self.assertRaises(ValueError):
                boundary.refine(self.rows, hz, mode="direct")
        with self.assertRaises(ValueError):
            boundary.refine(self.rows, HZ, mode="unknown")
        p = point("a")
        invalid = [
            [point("")], [point(1)], [point("a", ())], [point("a", (0,))],
            [point("a", (True,))], [point("a", key="")], [point("a", (1, 1))],
            [dict(p, sources=[[1, "u"], [1, "v"]])], [dict(p, x=float("nan"))],
            [dict(p, y=float("inf"))], [p, point("a", (3,))], [p, point("b", (2, 3))],
        ]
        for i, row in enumerate(invalid):
            with self.subTest(case=i), self.assertRaises(ValueError):
                boundary.refine([row], HZ, mode="split")

    def test_warnings_and_protected_endpoints(self):
        for name in ("a", "b"):
            self.assertEqual(driver.compare(self.session, self.rows, scope=self.session,
                                            mode="split", protected=[name]), (self.rows, []))
        for t in (T-2*HZ, T, T+2*HZ-1):
            cut = dict(t=t, source=[1, "u"])
            self.assertEqual(driver.compare(self.session, self.rows, scope=self.session,
                                            mode="split", cuts=[cut]), (self.rows, []))
        cut = dict(t=T+2*HZ, source=[1, "u"])
        self.assertTrue(boundary.refine(self.rows, HZ, [cut], mode="direct")[1])

    def test_invalid_warnings(self):
        for t, cam in ((0, 1), (True, 1), (len(self.rows), 1), (T, 3)):
            with self.subTest(t=t, cam=cam), self.assertRaises(ValueError):
                boundary.refine(self.rows, HZ, [dict(t=t, source=[cam, "u"])], mode="split")

    def test_warning_camera_must_be_an_integer_like_the_frame_source(self):
        for cam in (True, 1.0):
            cut = dict(t=T, source=[cam, "u"])
            with self.subTest(camera=cam), self.assertRaises(ValueError):
                boundary.refine(self.rows, HZ, [cut], mode="split")

    def test_context_requires_second_source_across_boundary(self):
        self.rows[T] = [point("b", (1,)), point("c", (2,))]
        self.assertEqual(boundary.refine(self.rows, HZ, mode="direct")[1], [])
        self.assertEqual(len(boundary.refine(self.rows, HZ, mode="context")[1]), 1)
        self.rows[T].pop()
        self.assertEqual(boundary.refine(self.rows, HZ, mode="context")[1], [])

    def test_triple_needs_three_continuous_views_and_one_long_witness(self):
        # 15 Hz. Hai nguồn phụ chỉ có 3 khung mỗi phía, chưa đủ phiếu cặp.
        rows = [[point("a" if t < 30 else "b", (1, 2, 3) if 27 <= t < 33 else (1,))]
                for t in range(60)]
        self.assertEqual(boundary.refine(rows, 15, mode="direct"), (rows, []))
        for mode in ("triple", "combined"):
            with self.subTest(mode=mode):
                out, events = boundary.refine(rows, 15, mode=mode)
                self.assertEqual(edges(out) - edges(rows), {((29, 0), (30, 0))})
                self.assertEqual(events[0]["votes"][0]["triple"], rows[30][0]["sources"])
                cut = dict(t=30, source=[3, "u"])
                self.assertEqual(boundary.refine(rows, 15, [cut], mode=mode), (rows, []))
                broken = deepcopy(rows)
                broken[31][0]["sources"].pop()
                self.assertEqual(boundary.refine(broken, 15, mode=mode), (broken, []))
        # Liên tục từng bước, nhưng không góc nào đủ 6 khung ở cả hai phía.
        for row in rows[33:]:
            row[0]["sources"] = [[2, "u"]]
        self.assertEqual(boundary.refine(rows, 15, mode="triple"), (rows, []))

    def test_insufficient_window_one_camera_or_distant_boundary(self):
        far = deepcopy(self.rows)
        for row in far[T:]:
            row[0]["x"] += 9.
        single = [[point(row[0]["id"], (1,))] for row in self.rows]
        for rows in (self.rows[:T+2*HZ-1], self.rows[T-2*HZ+1:], single, far):
            self.assertEqual(boundary.refine(rows, HZ, mode="split"), (rows, []))

    def test_collision_reserves_existing_id_and_keeps_both_observations(self):
        reserved = f"ID6:{T}:a"
        self.rows[T].extend([point("a", (3,)), point(reserved, (4,), key="v")])
        self.assertFalse(boundary.refine(self.rows, HZ, mode="isolated")[1])
        out, events = boundary.refine(self.rows, HZ, mode="direct")
        self.assertEqual(len(events), 1)
        joined = out[T-1][0]["id"]
        self.assertNotIn(joined, {"a", "b", reserved})
        self.assertEqual(out[T], [point(joined), *self.rows[T][1:]])
        self.assertEqual(out[T+1:], [[point(joined)]]*(T-1))
        self.assertEqual(edges(out) - edges(self.rows), {((T-1, 0), (T, 0))})

    def test_both_ids_live_at_boundary(self):
        self.rows[T-1].append(point("b", (4,)))
        self.rows[T].append(point("a", (3,)))
        self.assertEqual(boundary.refine(self.rows, HZ, mode="direct"), (self.rows, []))

    def test_contested_fork_or_join(self):
        rows = fork()
        for data in (rows, rows[::-1]):
            self.assertEqual(boundary.refine(data, HZ, mode="split"), (data, []))

    def test_tied_pair_must_not_hide_contested_exit_or_entry(self):
        # Hai lần chuyển cùng hạng tại T và T+2. Cặp còn lại vẫn có chung một đầu.
        rows = fork(tied=True)
        single = [[row[0]] for row in rows]
        self.assertFalse(boundary.refine(single, HZ, mode="direct")[1])
        for reverse in (False, True):
            data = rows[::-1] if reverse else rows
            for mode in ("direct", "split"):
                with self.subTest(reverse=reverse, mode=mode):
                    out, events = boundary.refine(data, HZ, mode=mode)
                    self.assertEqual([e["t"] for e in events], [])
                    self.assertEqual(out, data)

    def test_chain_rejected_even_in_split(self):
        rows = self.rows + [[point("c")] for _ in range(T)]
        for mode in ("direct", "split"):
            self.assertEqual(boundary.refine(rows, HZ, mode=mode), (rows, []))

    def test_split_requires_exit_before_reentry_four_seconds_apart(self):
        for gap in (4*HZ-1, 4*HZ):
            rows = []
            for t in range(2*T+gap):
                row = []
                if t < T+2*HZ:
                    row.append(point("a" if t < T else "b"))
                if t >= T+gap-2*HZ:
                    row.append(point("c" if t < T+gap else "a", (3, 4)))
                rows.append(row)
            self.assertFalse(boundary.refine(rows, HZ, mode="context")[1])
            out, events = boundary.refine(rows, HZ, mode="split")
            if gap < 4*HZ:
                self.assertEqual((out, events), (rows, []))
            else:
                self.assertEqual([e["t"] for e in events], [T, T+gap])
                first, second = out[0][0]["id"], out[-1][0]["id"]
                self.assertNotEqual(first, second)
                self.assertEqual(out, [[point(first)]]*(T+2*HZ)
                                 + [[point(second, (3, 4))]]*(T+2*HZ))
                self.assertEqual(edges(out) - edges(rows),
                                 {((t-1, 0), (t, 0)) for t in (T, T+gap)})

    def test_no_new_edges_between_disconnected_remainders(self):
        # Cắt đoạn giữa có thể vô tình nối hai phần dư cách nhau 4 giây và 9 m.
        prefix = [[point("a", (3, 4))]] + [[] for _ in range(HZ+1)]
        rows = prefix + self.rows
        rows[len(prefix)+T+1].append(point("a", (5, 6), x=10.0))
        for reverse in (False, True):
            with self.subTest(reverse=reverse):
                data = rows[::-1] if reverse else rows
                out, events = boundary.refine(data, HZ, mode="split")
                expected = {((e["t"]-1, 0), (e["t"], 0)) for e in events}
                self.assertEqual(edges(out) - edges(data), expected)

    def test_one_second_between_observations_without_interpolation(self):
        gap = [[] for _ in range(HZ-1)]
        rows = self.rows + gap + [[point("b")]]
        out, events = boundary.refine(rows, HZ, mode="split")
        self.assertEqual(out[2*T:], gap + [[point("a")]])
        self.assertEqual(events[0]["linked"], T+1)

    def check_tail(self, interruption):
        # Nguồn cũ xuất hiện lại cũng không khôi phục bằng chứng đã đứt.
        tail = interruption + [[point("b")] for _ in range(T)]
        rows = self.rows + tail
        out, events = boundary.refine(rows, HZ, mode="split")
        self.assertEqual(out[len(self.rows):], tail)
        event, = events
        self.assertEqual((event["last"], event["linked"]), (2*T-1, T))
        self.assertEqual(out[:2*T], [[point("a")]]*(2*T))

    def test_stop_after_loss_of_all_sources(self):
        self.check_tail([[point("b", (3, 4))] for _ in range(3)])

    def test_stop_after_gap_longer_than_one_second(self):
        self.check_tail([[] for _ in range(HZ+1)])

    def test_stop_after_implausible_displacement(self):
        self.check_tail([[point("b", x=12.0)] for _ in range(3)])


class BoundaryScoreTest(unittest.TestCase):
    def test_follow_delta_tracks_start_not_current_index(self):
        # Ở khung 3, vị trí khớp chuyển sang chỉ số 1. Mốc cuối vẫn khớp ở mã khác.
        before = [[point("a")], [point("b")], [point("a")],
                  [point("a"), point("b", (3,))], [point("a")]]
        after = [[point("x")], [point("x")], [point("x")],
                 [point("y"), point("x", (3,))], [point("z")]]
        target, other = object(), object()
        pairs = [{0: target}, {0: target}, {}, {0: other, 1: target}, {0: target}]
        self.assertEqual(score.follow_delta(before, after, pairs, 4), {
            "transitions": {"missing>same": 1, "unpaired>unpaired": 1,
                            "other>same": 1, "same>missing": 1},
            "missingButMatched": {"same>missing": 1},
        })

    def test_follow_delta_restarts_only_for_complete_windows(self):
        rows = [[point(k)] for k in "aabbbc"]
        target = object()
        pairs = [{0: target} for _ in rows]
        self.assertEqual(score.follow_delta(rows, rows, pairs, 2), {
            "transitions": {"same>same": 3, "missing>missing": 1},
            "missingButMatched": {"missing>missing": 1},
        })

    def test_evidence_counts_only_linked_ticks_and_reports_conflict(self):
        rows = clip() + [[point("b", (3, 4))]]
        _, events = boundary.refine(rows, HZ, mode="split")
        target, other = object(), object()
        pairs = [{0: target} for _ in rows]
        tags = [{(1, "u"): target, (2, "u"): target} for _ in rows]
        pairs[-3], pairs[-2], pairs[-1] = {}, {0: other}, {0: other}
        tags[-3] = {}
        tags[-2][2, "u"] = other
        self.assertEqual(score.evidence(events, rows, pairs, tags, HZ), [
            dict(t=T, boundary="same", agree=T-2, other=1, unknown=1,
                 unanimous=T-2, conflict=1, incomplete=1)
        ])
        with self.assertRaises(ValueError):
            score.evidence([dict(events[0], linked=T+1)], rows, pairs, tags, HZ)

    def test_new_switch_after_gap_is_separate_from_adjacent_removal(self):
        rows = clip() + [[] for _ in range(HZ+1)] + [[point("b")]]
        out, _ = boundary.refine(rows, HZ, mode="split")
        target = object()
        pairs = [{0: target} if row else {} for row in rows]
        metrics = score.s.metrics
        delta = metrics.delta(metrics.changes(rows, pairs), metrics.changes(out, pairs))
        self.assertEqual(delta, {
            "adjacent": dict(removed=1, introduced=0), "gap": dict(removed=0, introduced=1)
        })

    def test_introduced_switch_not_cancelled_by_removed_switch(self):
        # Hết nguồn tại 2*T. Số lần đổi không tăng, nhưng vị trí đổi đã khác.
        rows = clip() + [[point("b", (3, 4))]]
        out, events = boundary.refine(rows, HZ, mode="split")
        target = object()
        truth = [[dict(id=target)] for _ in rows]
        tags = [{tuple(z): target for z in row[0]["sources"]} for row in rows]
        audit = SimpleNamespace(
            references=lambda _: (truth, None), votes=lambda *_: tags,
            matches=lambda *_: {0: target}, tokens=driver.run.model.check_frame,
            diagnostics=lambda *_: {},
        )

        def metrics(frames, refs, hz):
            # Mỗi khung có một khớp. Phiên ngắn hơn cửa sổ bám 10 giây.
            longest = max(Counter(row[0]["id"] for row in frames).values())
            return dict(tp=len(refs), switches=1, changesAfterGap=0, idf1=longest/len(refs),
                        minorityRows=0, fragments=0, complete=0, same=0, missing=0, other=0, unpaired=0)

        baseline = SimpleNamespace(scoring=SimpleNamespace(metrics=metrics))
        run = SimpleNamespace(source=SimpleNamespace(baseline=baseline))
        changes = dict(previous=[], arms=dict(duel=dict(base="duel", events=[]),
                                              split=dict(base="duel", events=events)))
        meta = dict(session="synthetic", variant="trial", fps=HZ)
        with (
            patch.object(score.s, "audit", audit),
            patch.object(score.s.metrics.scoring, "run", run),
            patch.object(score.s.metrics.scoring, "failures", return_value=[]),
            patch.object(score, "print", create=True),
        ):
            report = score.evaluate(meta, {}, dict(duel=rows, split=out), changes)["split"]
        self.assertEqual(report["switchDelta"], {
            "adjacent": dict(removed=1, introduced=1), "gap": dict(removed=0, introduced=0)
        })
        self.assertIn("introduced", report["issuesVsParent"])
        self.assertEqual(report["status"], "BLOCKED")


if __name__ == "__main__":
    unittest.main()
