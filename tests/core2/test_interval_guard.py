"""R07. Đếm đủ biên thực tế, khóa cửa sổ và nguồn đoạn."""
from unittest import TestCase
from packages.core2 import intervals
from scripts.core2 import intervals as replay


def frames(ticks):
    rows, histories = [], []
    for t in range(max(ticks)+1):
        name = ticks.get(t)
        rows.append([] if not name else [dict(id=name, x=0., y=0., sources=[[1, name]])])
        histories.append({} if not name else {(1, name): t})
    return rows, histories


class GuardTests(TestCase):
    def test_weak_same_parent_must_pass_gap_gate(self):
        for gap in (45, 46):
            data, history = frames({**dict.fromkeys(range(15), "a"), 14+gap: "a"})
            result, edits, _ = intervals.refine(data, history, 15, "stable")
            self.assertEqual(result[0][0]["id"] == result[-1][0]["id"], gap == 45)
            self.assertFalse(edits)

    def test_insertion_cannot_bypass_between_joined_parents(self):
        ticks = {**dict.fromkeys(range(15), "a"), 15: "b", 16: "a", **dict.fromkeys(range(30, 45), "b")}
        rows, history = frames(ticks)
        parts = intervals.collect(rows, history, 15, whole=False)
        candidate = {(0, 3), (0, 2), (1, 3)}
        fixed, edits, _ = intervals.apply(rows, parts, [0, 3], {1: 0}, allowed=candidate)
        self.assertEqual([(e["left"], e["right"]) for e in edits], [(14, 30)])
        for t in (15, 16):
            self.assertNotEqual(fixed[t][0]["id"], fixed[0][0]["id"])
        self.assertEqual(edits, intervals.transitions(rows, fixed))
        with self.assertRaisesRegex(ValueError, "Cạnh"):
            intervals.apply(rows, parts, [0, 3], {1: 0}, allowed=set())

    def test_parent_pins_are_not_interchangeable(self):
        for pin, arm in replay.PARENTS.items():
            self.assertEqual(replay.settings(pin, arm)["variant"], arm)
            for other in ("penalty", "history", "rivals"):
                with self.assertRaises(ValueError):
                    replay.settings(pin, other)
            with self.assertRaises(ValueError):
                replay.settings("0"*64, arm)
