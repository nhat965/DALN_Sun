"""Bảo vệ hành trình trên dòng synthetic."""
from unittest import TestCase
from packages.identity import journey_guard as model


def obs(name,c):
    return dict(id=name,x=1.,y=1.,sources=[[k,"u"] for k in c])


class Guard(TestCase):
    def test_full_segment_and_half_open_horizon(self):
        for distance,history,blocked in ((10,[2,3],["multi","seen"]), (1,[2,3],list(model.MODES)),
                                         (11,[2,3],[]), (1,[2],["seen"])):
            rows = [[] for _ in range(14)]
            rows[12-distance] = [obs("b",history)]
            actions = []
            for t in (12,13):
                rows[t] = [obs("a",[1]),obs("b",[2])]
                actions.append(dict(t=t,origin=1,moves=[dict(target=0,source=[2,"u"])]))
            for mode in model.MODES:
                revised, log = model.refine(rows,actions,1,mode=mode)
                self.assertEqual(len(log),0 if mode in blocked else 2)
                self.assertEqual(len(revised[12]),len(revised[13]))

    def test_off_and_wrong_clock(self):
        self.assertEqual(model.refine([],None,0),([],[]))
        with self.assertRaises(ValueError):
            model.refine([],[],0,mode="seen")
