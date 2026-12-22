"""D15 · Dữ liệu synthetic, tách ca mất khớp và mất điểm dư."""
import unittest

from scripts.g04_collapsed_pairs import audit


class Collapsed(unittest.TestCase):
    def test_measure(self):
        row = [dict(x=i, y=0, sources=[[i+1, "a"]]) for i in range(2)]
        refs = [dict(id=str(i), x=i, y=0) for i in range(2)]
        event = dict(t=0, origin=1, moves=[dict(target=0)])
        revised = [dict(row[0], sources=[[1, "a"],[2, "a"]])]
        data = dict(arms=dict(id5_gap=[row],context_union=[revised]),
                    logs=dict(context_union=dict(fusion=[event])))
        def pairs(frame, truth, t):
            return {i:ref["id"] for i, (_,ref) in enumerate(zip(frame, truth))}
        counts, events = audit(data, [refs], [{}], [row], pairs)
        self.assertEqual(counts, dict(lost=1, collapsed=1))
        self.assertIsNone(events[0]["noisy"]["nearestThird"])
        counts, events = audit(data, [refs[:1]], [{}], [row], pairs)
        self.assertEqual(counts, dict(lost=0, collapsed=0))
        self.assertFalse(events)
