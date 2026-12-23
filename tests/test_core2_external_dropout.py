"""Mất camera trên luồng giả lập, kiểm tổng điều kiện và sự kiện tại biên mật độ."""
from unittest import TestCase

from scripts.core2 import transfer_dropout as drop, transfer_engine as engine, transfer_eval as scoring


class DropoutTest(TestCase):
    def source(self):
        scope = engine.observations.Scope("sim", "one", "calib", "coords", (1,2), 2, asset="synthetic")
        streams = {c: ([[["x",1.,1.,4.,5.,.9]] for _ in range(6)], [{"x":(0,False)} for _ in range(6)])
                   for c in scope.cameras}
        proj = {c:(lambda row: ((1.,1.),1.), None) for c in scope.cameras}
        return scope, streams, proj

    def test_blackout_keeps_namespace_time_and_both_traces(self):
        scope, streams, proj = self.source()
        remaining = drop.blackout(streams,(1,))
        self.assertEqual(tuple(remaining), scope.cameras)
        self.assertIs(remaining[2],streams[2])
        self.assertEqual(remaining[1], ([[]]*6,[{}]*6))
        self.assertIsNot(remaining[1][0][0], remaining[1][0][1])
        frames = list(engine.frames(scope, remaining, proj))
        self.assertEqual([[o.sample.camera for o in f] for f in frames],[[2]]*6)
        self.assertTrue(all(streams[1][0]))
        self.assertTrue(all(streams[1][1]))

    def test_no_unknown_repeated_or_all_missing_camera(self):
        _, streams, _ = self.source()
        for bad in ((3,),(2,2),(1,2)):
            with self.subTest(bad=bad):
                self.assertRaises(ValueError, drop.blackout, streams, bad)
        streams[1][1].pop()
        self.assertRaises(ValueError, drop.blackout, streams, (1,))

    def test_density_assigns_transition_to_end_and_gap_breaks_it(self):
        gt = [[dict(id=str(k)) for k in range(n)] for n in (19,20,29,30,31)]
        rows = [[dict(id=i)] for i in "abbcd"]
        counts = drop.density(gt, rows, [{0:"0"},{0:"0"},{},{0:"0"},{0:"0"}])
        self.assertEqual([r["frames"] for r in counts],[1,2,2])
        self.assertEqual([r["adjacent"] for r in counts],[0,1,1])
        self.assertEqual([r["switches"] for r in counts],[0,1,1])
        self.assertEqual([r["rate"] for r in counts],[None,1.,1.])
        self.assertEqual([r["fp"] for r in counts],[0,1,0])
        self.assertEqual([r["fn"] for r in counts],[18,48,59])
        self.assertRaises(ValueError,drop.density,gt,rows,[{0:"40"}]*5)
        self.assertRaises(ValueError,drop.density,gt,rows,[{0:"0"}]*4)

    def test_clean_control_and_degraded_score(self):
        scope, streams, proj = self.source()
        gt = [[dict(id="a",x=1.,y=1.)] for _ in range(6)]
        clean = None
        for missing in ((),(1,)):
            rows, info, _ = engine.run(scope,engine.frames(scope,drop.blackout(streams,missing),proj),
                                       floor=lambda _:True)
            self.assertEqual(info["kept"],6*(2-len(missing)))
            ev, stats = drop.evaluate(scoring,gt,{k:rows[k] for k in drop.ARMS},scope.fps,clean)
            for arm in drop.ARMS:
                self.assertEqual(stats[arm]["versusClean"]["adjacent"]["common"],5)
                self.assertEqual(stats[arm]["score"]["idf1"],1.)
                self.assertIsNone(stats[arm]["density"][1]["rate"])
            clean = ev
