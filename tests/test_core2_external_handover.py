"""Cơ hội bàn giao giả lập, mỗi người một phiếu bất kể số camera."""
from unittest import TestCase

from scripts.core2 import transfer_handover as hand


class ChangeOfViews(TestCase):
    def test_same_tick_matched_pairs(self):
        a, b, c, d = [(i, "1") for i in range(1, 5)]
        frame = {1: {"x": (a, True)}, 2: {"x": (b, True)}, 3: {"x": (c, False)}, 4: {"y": (d, True)}}
        owners = {a: 30, b: 30, c: 20, d: 30}
        s, _, _, mixed, _ = hand.snapshot(frame, owners)
        self.assertEqual((s["tp"], s["fp"], s["fn"]), (1, 2, 2))
        self.assertEqual((s["split"], s["multi"], s["affected"], mixed), (1, 1, 2, {30}))
        r = hand.snapshot(frame, owners, True)[0]
        self.assertEqual((r["tp"], r["fp"], r["fn"], r["hits"]), (1, 2, 0, 3))
        frame[2]["y"] = ((2, "2"), True)
        self.assertRaises(ValueError, hand.snapshot, frame, {**owners, (2, "2"): 30})

    def test_camera_id_namespace_and_epoch(self):
        a, b = (1, "5"), (2, "5")
        self.assertEqual(hand.category({1: a}, {2: b}, {a: 0}, {b: 0}), "disjoint")
        self.assertEqual(hand.category({1: a}, {1: a}, {a: 0}, {a: 1}), "cameraOnly")
        self.assertEqual(hand.category({1: a, 2: b}, {1: a}, {a: 0}, {a: 0}), "tracklet")

    def test_named_codes_do_not_define_events(self):
        a, b, c = (1, "a"), (2, "b"), (3, "c")
        hits = [{1: {"p": (a, True)}}, {2: {"p": (b, True)}, 3: {"q": (c, False)}},
                {}, {1: {"p": (a, True)}}]
        starts = [{a: 0}, {b: 1, c: 1}, {}, {a: 3}]
        models = {"duel": [{a: 1}, {b: 1, c: 2}, {}, {a: 8}], "renamed": [{a: 6}, {b: 6, c: 3}, {}, {a: 100}],
                  "conflict": [{a: 4}, {b: 4, c: 4}, {}, {a: 8}], "break": [{a: 1}, {b: 2, c: 3}, {}, {a: 8}]}
        _, rows = hand.measure(hits, starts, models)
        for row in rows:
            if row["group"] != "disjoint":
                self.assertIsNone(row["rate"])
                self.assertEqual(row["opportunities"], 0)
                continue
            self.assertEqual(row["opportunities"], 1)
            if row["arm"] == "conflict":
                self.assertEqual((row["contaminated"], row["lost"]), (1, 1))
            elif row["arm"] == "break":
                self.assertEqual((row["disconnected"], row["worse"]), (1, 1))
            else:
                self.assertEqual((row["consistent"], row["unchanged"]), (1, 1))

    def test_weak_view_cannot_create_disjoint_handover(self):
        a, b = (1, "a"), (2, "b")
        hits = [{1: {"p": (a, True)}}, {1: {"p": (a, False)}, 2: {"p": (b, True)}}]
        _, events = hand.outcomes(hits, [{a: 0}, {a: 0, b: 1}], [{a: 7}, {a: 3, b: 7}])
        self.assertEqual(dict(events), {("full", "tracklet"): {("p", 1): "split"}})
        self.assertRaises(ValueError, hand.compare, {}, {("p", 1): "split"})
        self.assertEqual(hand.status({1: 1, 2: 1}, {3: 1}, set()), "disconnected")
        self.assertEqual(hand.compare({("p", 1): "split"}, {("p", 1): "consistent"})["improved"], 1)
