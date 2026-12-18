"""Verified and unverified synthetic rigs only."""
from dataclasses import replace
import unittest

from packages.iga.contracts import Observation
from packages.iga.floor import replay


def obs(uid, t, x, camera="left", *, verified=True):
    return Observation(uid, "fixture", camera, 0, t, (1, 2, 3, 4), .9,
                       (x, 0.), (.01, 0., .01), verified, "same-local")


class FloorTest(unittest.TestCase):
    def test_verified_partition_and_temporal_handoff(self):
        rows = [[obs("a", 0, 0), obs("b", .01, .02, "right"), obs("c", 0, 3)],
                [obs("d", .2, .1, "right"), obs("e", .2, 3.1)]]
        frames = replay(rows, tolerance_s=.02)
        self.assertTrue(all(f.optimal and not f.unresolved for f in frames))
        self.assertEqual([len(f.points) for f in frames], [2, 2])
        tokens = {k:p.token for f in frames for p in f.points for k in p.obs}
        self.assertEqual(tokens["a"], tokens["b"])
        self.assertEqual(tokens["a"], tokens["d"])
        self.assertEqual(tokens["c"], tokens["e"])
        self.assertNotEqual(tokens["a"], tokens["c"])
        changed = [[replace(r, local=r.uid) for r in reversed(batch)] for batch in rows]
        self.assertEqual(frames, replay(changed, tolerance_s=.02))

    def test_unverified_cannot_seed_or_advance_time(self):
        a, b = obs("a", 0, 0), obs("b", .2, 0, "right")
        bad = obs("bad", 100, 0, "right", verified=False)
        missing = replace(a, uid="missing", xy=None, cov=None)
        frames = replay([[a], [bad, missing], [b]], tolerance_s=.02)
        self.assertEqual(frames[1].points, ())
        self.assertEqual(frames[1].unresolved, ("bad", "missing"))
        self.assertEqual(frames[0].points[0].token, frames[2].points[0].token)
        mixed, = replay([[a, replace(b, clock_verified=False)]], tolerance_s=.3)
        self.assertEqual(mixed.unresolved, ("b",))
        self.assertEqual(mixed.points[0].obs, ("a",))

    def test_global_temporal_and_spatial_ties_abstain(self):
        left = [obs("a", 0, -.1), obs("b", 0, .1)]
        right = obs("c", .2, 0, "right")
        frames = replay([left, [right]], tolerance_s=.01)
        self.assertEqual(frames[1].unresolved, ("c",))
        self.assertFalse(frames[1].points)
        spatial, = replay([left+[replace(right,t=0)]], tolerance_s=.01)
        self.assertEqual(spatial.unresolved, ("a", "b", "c"))

    def test_motion_and_speed_and_expiry(self):
        # Two approaches cross. Velocity carries each prefix past the midpoint.
        frames = replay([[obs("a",0,-.6),obs("b",0,.6)],
                         [obs("c",.5,-.2),obs("d",.5,.2)],
                         [obs("e",1,.2),obs("f",1,-.2)]], tolerance_s=.01)
        owners = {o:p.token for frame in frames for p in frame.points for o in p.obs}
        self.assertEqual(owners["a"], owners["e"])
        self.assertEqual(owners["b"], owners["f"])
        rows = [[obs("a",0,0)], [replace(obs("b",.1,2),cov=(99,0,99))],
                [], [obs("c",4,2)]]
        frames = replay(rows, tolerance_s=.01)
        self.assertFalse(frames[2].points)
        self.assertEqual(len({p.token for f in frames for p in f.points}), 3)

    def test_timeout_cap_and_boundaries(self):
        a = obs("a",0,0)
        for rows, timeout in [([a],0), ([replace(a,uid=str(i)) for i in range(65)],1)]:
            frame, = replay([rows], tolerance_s=.01, timeout_s=timeout)
            self.assertFalse(frame.optimal)
            self.assertEqual(len(frame.unresolved),len(rows))
            self.assertFalse(frame.points)
        for b in [replace(a,t=1), replace(a,t=1,uid="b",session="other"),replace(a,uid="b")]:
            with self.assertRaises(ValueError):
                replay([[a],[b]], tolerance_s=.01)
