"""Kiểm đồng hồ và nghiệm tối ưu đồng hạng bằng hai quỹ đạo giả lập."""
from unittest import TestCase

from scripts.core2 import transfer_hall as hall


class Hall(TestCase):
    def test_delays(self):
        s = ([[1],[2],[3]],[{"a":1},{"b":2},{"c":3}])
        self.assertEqual(hall.delay(s,1),([[],[1],[2]],[{},{"a":1},{"b":2}]))
        self.assertEqual(hall.delay(s,None),([[],[],[]],[{},{},{}]))
        self.assertEqual(hall.delay(s,0),s)
        for bad in (-1,3,True,.5):
            self.assertRaises(ValueError,hall.delay,s,bad)
        self.assertRaises(ValueError,hall.delay,([[]],[]),0)

    def test_tied_identity_assignment(self):
        self.assertEqual(hall.allocation({},{}),(0,[(0,0),(0,0)]))
        self.assertEqual(hall.allocation({"a":3},{"a":3}),(3,[(0,3),(0,3)]))
        self.assertEqual(hall.allocation({"a":7,"b":4},{"a":6,"b":2}),(10,[(4,4),(6,6)]))
        self.assertEqual(hall.allocation({"a":7,"b":4},{"a":6,"b":3}),(10,[(4,7),(3,6)]))
