"""D01 · Kiểm tra tính duy nhất của phép ghép với tọa độ tổng hợp."""
import unittest
from types import SimpleNamespace

from scripts import g04_spatial_diagnostics as s


def point(key, x, *sources):
    return dict(id=key, x=x, y=0., sources=[[c,"key"] for c in sources])


class Diagnose(unittest.TestCase):
    def test_essential_or_alternative(self):
        refs=[point("ref",0.)]
        frame=[point("a",.1), point("b",.6)]
        self.assertIsNone(s.margin(frame, refs, {0:"ref"}, 0, 0))
        frame[1]["x"]=.5
        self.assertAlmostEqual(s.margin(frame, refs, {0:"ref"}, 0, 0),.4)

    def test_global_cost_accounts_for_alternating_path(self):
        refs=[point("r",0.),point("s",.4)]
        frame=[point("z",.1),point("a",.3)]
        self.assertAlmostEqual(s.margin(frame,refs,{0:"r",1:"s"},0,0),.4)
        frame[1]["x"]=.1
        self.assertAlmostEqual(s.margin(frame,refs,{0:"r",1:"s"},0,0),0.)

    def test_changes_are_separated(self):
        rows=[[point("a",.1,1,2)],[point("b",.1,1)],[],[point("a",.1,2)]]
        truth=[[point("r",0.)] for _ in rows]
        labels=[{(1,"key"):"r",(2,"key"):"s"} for _ in rows]
        output=s.inspect_edges(rows,truth,labels)
        self.assertEqual(output["adjacent"]["counts"]["any_mixed"],1)
        self.assertEqual(output["gap"]["counts"]["any_other"],1)
        self.assertEqual(output["adjacent"]["counts"]["sharedSupported"],1)
        self.assertNotIn("stable",output)
        self.assertIsNone(output["gap"]["alternativeCostM"]["p95"])

    def test_projection_clipped_or_outside(self):
        rig=SimpleNamespace(plane=lambda u,v:(u/10,v/10), extent=(50,30))
        self.assertEqual(s.project(rig,[0,1,2,359],640,360),("bottom",None))
        self.assertEqual(s.project(rig,[0,1,100,300],640,360),("side",None))
        self.assertEqual(s.project(rig,[20,1,100,330],640,360),("outside",None))
        self.assertEqual(s.project(rig,[20,1,100,200],640,360),("valid",(6.,20.)))

    def test_numeric_key_and_ambiguous_key(self):
        rig=SimpleNamespace(plane=lambda u,v:(u/10,v/10), extent=(50,30))
        boxes=[{1:{2:[10,20,15,100]}}]
        args=({1:rig},{1:[[["u",10,20,15,100,.8]]]}, boxes,
              [{(1,"u"):"2"}],[[point("2",1.)]],(640,360))
        self.assertEqual(s.projections(*args)["1"]["counts"]["matched"],1)
        boxes[0][1]["2"]=[10,20,15,101]
        with self.assertRaises((ValueError,RuntimeError,AssertionError)):
            s.projections(*args)

    def test_paired_denominators(self):
        rig=SimpleNamespace(plane=lambda u,v:(u/10,v/10),extent=(50,30))
        boxes=[{1:{"r":[10,20,15,100]}}]*2
        labels=[{(1,"u"):"r"}]*2
        local={1:[[["u",10,20,15,100,.8],["v",50,10,90,200,.5]],[["u",10,20,15,359,.9]]]}
        truth=[[point("r",1.)]]*2
        result=s.projections({1:rig},local,boxes,labels,truth,(640,360))["1"]
        self.assertEqual(result["counts"]["noVote"],1)
        self.assertEqual(result["errorsM"]["reference"]["n"],2)
        self.assertEqual(result["errorsM"]["paired_reference"]["n"],1)
