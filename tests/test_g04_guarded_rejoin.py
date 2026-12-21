"""Mô phỏng can thiệp Duel trước đổi nhóm."""
import unittest
from packages.identity.guarded_rejoin import protected,expand


def point(name,*cams):
    return dict(id=name,x=.2,y=.3,sources=[[c,"key"] for c in cams])


class Guards(unittest.TestCase):
    def test_protect_even_after_reordering_and_split(self):
        duel=[[point("x",1,2),point("y",3)]]
        base=[[point("a",2),point("b",3),point("c",1)]]
        self.assertEqual(protected(duel,base,[dict(t=0,i=0)]),[dict(t=0,i=0),dict(t=0,i=2)])
        with self.assertRaises(ValueError):
            protected(duel,[base[0][:2]],[])

    def test_two_people_and_missing_feet_veto_whole_segment(self):
        joint=[point("a",1,2,3)]
        split=[point("a",1,2),point("b",3)]
        frames=[joint,split,split,joint]
        events=[dict(first=1,last=2,owner="a",other="b")]
        feet=[{(1,"key"):(.2,.3),(3,"key"):(.1,.3)} for _ in frames]
        self.assertEqual(len(expand(frames,events,feet=feet)),2)
        feet[1][3,"key"]=(.8,.3)
        self.assertEqual(expand(frames,events,feet=feet),[])
        del feet[1][3,"key"]
        self.assertEqual(expand(frames,events,feet=feet),[])
