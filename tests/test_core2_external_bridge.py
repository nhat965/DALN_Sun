"""Góc nối giả lập. Không chọn góc dựa trên quyết định gán ID."""
from unittest import TestCase

from scripts.core2 import transfer_bridge as bridge
from scripts.core2.transfer_gap_events import Pair


class SharedTrack(TestCase):
    def test_restart_and_missing(self):
        z = Pair("P",0,2,(1,"a"),(1,"b"),"stable","all",True,True)
        h = [{2:{"P":((2,"x"),True)}} for _ in range(3)]
        t = [{(2,"x"):0} for _ in h]
        self.assertEqual(bridge.anchors(z,h,t),(True,{(2,"x")}))
        t[-1][2,"x"] = 2
        self.assertEqual(bridge.anchors(z,h,t),(True,set()))
        h[1][2]["P"] = ((2,"x"),False)
        self.assertEqual(bridge.anchors(z,h,t),(False,set()))

    def test_one_and_multiple_views(self):
        z = Pair("P",0,2,(1,"a"),(1,"b"),"stable","all",True,True)
        x,y = (2,"x"),(3,"y")
        owners = [{z.left:1,x:1,y:2},{x:1,y:2},{z.right:2,x:1,y:2}]
        self.assertEqual(bridge.status(z,{x},owners),("start",True))
        self.assertEqual(bridge.status(z,{y},owners),("end",True))
        self.assertEqual(bridge.status(z,{x,y},owners),("disagree",True))
        owners[1][y] = 1
        self.assertEqual(bridge.status(z,{x,y},owners),("changed",True))
        owners[2][z.right] = 1
        self.assertEqual(bridge.status(z,{x},owners),("both",False))
        self.assertEqual(bridge.status(z,set(),owners),("noTracklet",False))
