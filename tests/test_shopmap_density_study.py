"""M23 · Kiểm phân ô và mặt nạ synthetic lặp lại."""
import unittest
import numpy as np

from scripts.shopmap_density_study import masks, partition, KINDS


class Density(unittest.TestCase):
    def test_partition(self):
        xyz = np.array([[0.,0.,0.],[.1,.1,1.],[0.,0.,0.],[1.,2.,0.]])
        result = partition(xyz, np.array([0,0,1,0]), .1)
        self.assertEqual(result[0], result[1])
        self.assertEqual(len(set(result)), 3)

    def test_nested(self):
        a = np.repeat(np.arange(100), 2)
        for kind in KINDS:
            x, y, z = [m for _,m in masks(kind, 0, a)]
            self.assertTrue(np.all(x >= y) and np.all(y >= z))
            self.assertTrue(np.array_equal(x, next(masks(kind,0,a))[1]))
            self.assertFalse(np.array_equal(x, next(masks(kind,1,a))[1]))
        self.assertTrue(np.array_equal(x[::2],x[1::2]))

    def test_invalid(self):
        with self.assertRaises(ValueError):
            partition(np.zeros((2,3)), np.array([0]), .07)
        with self.assertRaises(ValueError):
            next(masks("unknown", 4, np.arange(3)))
