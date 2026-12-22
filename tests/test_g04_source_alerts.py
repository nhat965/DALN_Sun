"""D14 · Phiên synthetic có đổi khóa, đổi mã và khoảng trống."""
import unittest

from packages.identity.source_alerts import inspect_session, transitions
from scripts.g04_source_alerts import score_events


class Alerts(unittest.TestCase):
    def test_one_vote_per_edge(self):
        x, y = (1, "a"), (2, "b")
        event, = transitions({x:"x", y:"x"}, {x:"y", y:"y"})
        self.assertEqual(event["count"], 2)
        self.assertEqual(set(event["modes"]), {"multiple","shared","orphan","disjoint"})

    def test_no_bridge(self):
        f = [dict(id="x", sources=[[1, "a"]], x=1, y=1)]
        g = [dict(f[0], id="y")]
        self.assertFalse(inspect_session([f, g]))
        self.assertFalse(inspect_session([f, [], g], enabled=True))

    def test_repeated_edge(self):
        owners = [{"a":"0", "b":None}, {"a":None, "b":"0"}, {"a":"1","b":None}]
        events = [dict(t=t, left="a", right="b", modes=["shared"]) for t in (1,2)]
        result = score_events(events, owners, 2, "shared")
        self.assertEqual(result["edges"]["bursts"], 1)
        self.assertEqual(result["edges"]["switches"], 1)
        self.assertEqual(result["edges"]["unresolved"], 1)
        self.assertEqual(result["journeys"]["before"], 1)
        self.assertEqual(result["journeys"]["started"], 1)

    def test_boundary(self):
        owners = [{"a":"0"}, {"a":"1"}, {"a":"0"}]
        event = dict(t=1,left="a",right="a",modes=["disjoint"])
        result = score_events([event], owners, 1, "disjoint")
        self.assertEqual(result["journeys"]["at"], 1)
        self.assertEqual(result["journeys"]["missed"], 1)
        self.assertEqual(result["edges"]["selfMismatch"], 1)
        self.assertFalse(result["edges"]["switches"])

    def test_orphan(self):
        x, y, z = (1, "a"), (2, "b"), (3, "c")
        event, = transitions({x:"x", y:"x", z:"y"}, {x:"x", y:"y", z:"y"})
        self.assertEqual(set(event["modes"]), {"shared", "disjoint"})
