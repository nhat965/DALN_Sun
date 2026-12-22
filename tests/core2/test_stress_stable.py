"""S05. Dịch camera, mất khung và khởi động lại có giữ nguồn."""
from unittest import TestCase
from scripts.core2 import stress_stable as stable
from packages.core2.perturb import Intervention


class TestStressStable(TestCase):
    def test_clock_reset(self):
        z = (1,"a")
        sources = [{z:(0,i==1)} for i in range(5)]
        frames = [[],[(0,*z,0)],[(1,*z,0)],[],[(3,*z,0)]]
        rule = Intervention(camera=1,shift=1)
        self.assertEqual(stable.clocks(frames,sources,rule),[{}, {z:1},{z:2},{},{z:4}])
        for bad in (Intervention(),Intervention(off=(1,),camera=1,shift=1)):
            with self.assertRaises(ValueError):
                stable.clocks(frames,sources,bad)
        frames[1].append(frames[1][0])
        with self.assertRaises(ValueError):
            stable.clocks(frames,sources,rule)

    def test_changed_detection(self):
        with self.assertRaises(ValueError):
            stable.clocks([[(0,1,"a",1)]],[{(1,"a"):(0,False)}],Intervention())
