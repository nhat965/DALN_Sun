from dataclasses import replace
import unittest
from packages.core2 import tracklets
from packages.core2.geometry import isotropic
from packages.core2.observations import Ledger, Scope, Sample


class WindowTest(unittest.TestCase):
    def setUp(self):
        self.scope = Scope("a", "b", "c", "xy", (1, 2), 5, asset="synthetic")
        self.ledger = Ledger(self.scope)
        self.a = Sample(1, 4, "a", (1, 1, 6, 9), .9, (0., 0.), isotropic(.2), 1.)
        self.b = replace(self.a, camera=2, local="b", xy=(.3, 0.))

    def test_bounded_and_complete(self):
        data, received = list(range(7)), []
        def generate():
            for n in data:
                received.append(n)
                yield [n], []
        seen = []
        for (current, _), tail in tracklets.lookahead(generate(), 3):
            seen.extend(current)
            self.assertEqual(list(tail), [[k] for k in data[current[0]+1:current[0]+4]])
            self.assertEqual(received[-1], min(6, current[0]+3))
        self.assertEqual(seen, data)
        self.assertEqual(list(tracklets.lookahead([], 5)), [])

    def test_witnesses_separate_unreliable_edge(self):
        graph = tracklets.WindowGraph(self.scope, tracklets.WindowConfig(rivals=True, witnesses=True))
        now = self.ledger.accept(self.scope, 0, [self.a, self.b])
        later = [self.ledger.accept(self.scope, t, [self.a, self.b,
                 replace(self.b, local="c", detection=3, xy=(.04, 0.)),
                 replace(self.a, local="d", detection=2, xy=(.31, 0.))]) for t in range(1, 6)]
        g, e, _ = graph.step_window(0, now, later)
        self.assertEqual(e[0].reason, "witness")
        self.assertEqual(len(g), 2)

    def test_future_scope(self):
        g = tracklets.WindowGraph(self.scope, tracklets.WindowConfig())
        row = self.ledger.accept(self.scope, 0, [self.a, self.b])
        with self.assertRaises(ValueError):
            g.step_window(0, row, [row])
        with self.assertRaises(ValueError):
            g.step(0, row)
        self.assertEqual(len(g.step_window(0, row, [])[0]), 1)
