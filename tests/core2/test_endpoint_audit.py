"""D13S. Một đầu mất phân biệt không đồng nghĩa hai đầu cùng chuyển sai."""
from unittest import TestCase
from scripts.core2.endpoint_audit import flags


class TestEndpoint(TestCase):
    def test_orders_and_ties(self):
        self.assertEqual(flags(["100","111"]),(True,False))
        self.assertEqual(flags(["111","100"]),(False,True))
        self.assertEqual(flags(["110","100"]),(True,True))
        self.assertEqual(flags(["1==","100"]),(False,True))
        self.assertIsNone(flags(["111","101"]))
        self.assertIsNone(flags(["000","100"]))
        with self.assertRaises(ValueError):
            flags(["100"])
