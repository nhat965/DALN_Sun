"""T32 · Giữ các quỹ đạo có bằng chứng ngoài đoạn."""
from unittest import TestCase
from packages.identity import ray_guard as model


def sample():
    a = dict(id="p", x=0., y=.4, sources=[[1,"1"],[2,"2"]])
    b = dict(id="q", x=.6, y=.4, sources=[[3,"3"]])
    whole = dict(a,sources=a["sources"]+b["sources"])
    frames = [[whole],[a,b],[a,b],[whole]]
    feet = [{(c,str(c)):(0.,.4) for c in range(1,4)} for _ in frames]
    return frames, feet


class Guard(TestCase):
    def test_prior_other_group_cannot_be_overwritten(self):
        frames, feet = sample()
        frames.insert(0,[dict(id="q",x=0.,y=.4,sources=[[3,"3"],[4,"4"]])])
        feet.insert(0,{})
        for mode in ("single_owner","guarded","continuous"):
            self.assertFalse(model.refine(frames,feet,15,mode=mode)[1])
        self.assertEqual(len(model.refine(frames,feet,15,mode="adjacent")[1]),2)

    def test_gap_breaks_adjacent_and_continuity(self):
        frames, feet = sample()
        for mode in model.MODES:
            self.assertEqual(len(model.refine(frames,feet,15,mode=mode)[1]),2)
        frames.insert(1,[])
        feet.insert(1,{})
        for mode in ("adjacent","guarded","continuous"):
            self.assertFalse(model.refine(frames,feet,15,mode=mode)[1])

    def test_off(self):
        frames, _ = sample()
        self.assertIs(model.refine(frames,None,None)[0],frames)
        with self.assertRaises(ValueError):
            model.refine(frames,None,None,mode="x")
