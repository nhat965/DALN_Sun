import unittest

from scripts.phase2_partition import allow
from packages.identity.pre_group import index


class TestInvariant(unittest.TestCase):
    def test_parts(self):
        a,b,c=(1,"a"),(2,"b"),(3,"c")
        old=[(a,b),(c,)]
        new=[(a,),(b,c)]
        side=index([new])
        self.assertFalse(allow(old,[(a,b,c)],side,side,"count"))
        self.assertFalse(allow(old,[(a,),(b,)],side,side,"tokens"))
        self.assertTrue(allow(old,new,side,[],"tokens"))
        self.assertFalse(allow(old,new,side,[],"confirmed"))
        self.assertTrue(allow(old,new,side,side,"confirmed"))
        self.assertFalse(allow(old,new,side,side,"off"))
