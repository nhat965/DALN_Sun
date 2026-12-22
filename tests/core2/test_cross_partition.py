"""K08. Không tráo các lần chạy khác phân hoạch."""
from unittest import TestCase
from scripts.core2 import cross_partition as bench


class TestCrossPartition(TestCase):
    def test_scope_and_roles(self):
        for key, (folder, pin, reference) in bench.SOURCES.items():
            c = bench.config(key)
            self.assertEqual((c["folder"], c["sourcePin"], c["primary"]), (folder, pin, reference))
            self.assertEqual(len(pin), 64)
            self.assertFalse(c["release"] or c["oracle"])
            self.assertTrue(c["modes"]["control"]["online"])
            self.assertFalse(c["modes"]["lifted"]["online"])
            self.assertEqual(c["modes"]["peer_duel"]["peers"], ["duel"])
        with self.assertRaises(KeyError):
            bench.config("oracle")

    def test_raw_consistency(self):
        def row(a, c, i):
            return dict(id=a, sources=[[c, i]])
        bench.check_rows([[row(1, 1, "a"), row(2, 2, "a")]], 1)
        for frame in ([row(1, 1, "a"), row(1, 2, "b")],
                      [row(1, 1, "a"), row(2, 1, "a")],
                      [dict(id=1, sources=[[1, "a"], [1, "b"]])]):
            with self.assertRaises(ValueError):
                bench.check_rows([frame], 1)
        with self.assertRaises(ValueError):
            bench.check_rows([[]], 2)
