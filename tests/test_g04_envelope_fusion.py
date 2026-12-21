"""T16 · Nguồn synthetic nhìn cùng một khối ở hai góc."""
from copy import deepcopy
import unittest
import numpy as np

from packages.identity import envelope_fusion as f
from test_g04_box_envelope import camera,synthetic


def scene():
    rig={1:camera(),2:camera()}
    rig[2].center[0]+=1.
    local={}
    for c,v in rig.items():
        v.extent=np.array([8.,8.])
        box=synthetic(f.model.projection(v),"square")
        local[c]=[[["u",*box,.8]]]
    frames=[[dict(id="g",x=1.95,y=3.5,sources=[[1,"u"],[2,"u"]])]]
    return frames,local,rig


class Fusion(unittest.TestCase):
    def test_fit_all_branches(self):
        frames,local,rig=scene()
        saved=deepcopy(frames)
        self.assertIs(f.refine(frames,None,None)[0],frames)
        samples=f.scan(frames,local,rig,(640,360))
        for mode in ("full","partial","agree"):
            out,events=f.refine(frames,samples,rig[1].extent,mode=mode)
            self.assertEqual(len(events),1)
            self.assertAlmostEqual(out[0][0]["x"],1.7)
            self.assertAlmostEqual(out[0][0]["y"],3.5)
            self.assertEqual(out[0][0]["sources"],frames[0][0]["sources"])
        self.assertEqual(saved,frames)

    def test_cut_and_reversal(self):
        frames,local,rig=scene()
        local[1][0][0][2]=0.
        samples=f.scan(frames,local,rig,(640,360))
        self.assertFalse(f.refine(frames,samples,rig[1].extent,mode="full")[1])
        for _ in range(2):
            frames[0][0]["sources"].reverse()
            out,events=f.refine(frames,samples,rig[1].extent,mode="partial")
            self.assertEqual(events[0]["sides"],7)
            self.assertAlmostEqual(out[0][0]["x"],1.7)

    def test_refusal(self):
        frames,local,rig=scene()
        samples=f.scan(frames,local,rig,(640,360))
        frames[0][0]["x"]=7.
        self.assertEqual(f.refine(frames,samples,rig[1].extent,mode="partial"),(frames,[]))
        frames[0][0]["sources"].append([1,"v"])
        with self.assertRaises(ValueError):
            f.refine(frames,samples,rig[1].extent,mode="partial")
        local[1][0].append(local[1][0][0])
        with self.assertRaises(ValueError):
            f.scan(frames,local,rig,(640,360))
        local.pop(2)
        with self.assertRaises(ValueError):
            f.scan(frames,local,rig,(640,360))
