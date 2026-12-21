"""T05b · Phạm vi của bí danh ngắn, trường hợp synthetic."""
import unittest

from packages.identity.camera_reset import repair


def clip(gap):
    frames, local = [], {3:[], 7:[]}
    for j in range(12):
        frame = []
        for seq in local.values():
            seq.append([])
        if j!=gap:
            for i,x in enumerate((10,120)):
                name = ("p" if j<5 else "q")+str(i)
                frame.append(dict(id=str(i),x=1+i,y=0.,sources=[[3,name],[7,str(i)]]))
                for c,k in frame[-1]["sources"]:
                    local[c][j].append([k,x,8,x+30,90,.9])
        frames.append(frame)
    return frames,local


class ScopeTest(unittest.TestCase):
    def test_only_first_run_changes(self):
        frames, local = clip(9)
        out, events = repair(frames,local,15,mode="segment")
        self.assertEqual([e["stop"] for e in events],[9,9])
        self.assertEqual(out[5:9],frames[0:4])
        self.assertEqual(out[9:],frames[9:])
        self.assertEqual(out[:5],frames[:5])

    def test_disturbed_owner_rejected(self):
        frames, local = clip(1)
        self.assertEqual(repair(frames,local,15,mode="segment"),(frames,[]))
