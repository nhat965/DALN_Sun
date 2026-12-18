"""Synthetic observation contract fixtures, independent of detector or dataset."""
from dataclasses import FrozenInstanceError, replace
import unittest

import numpy as np

from packages.iga.contracts import Observation, observation_id, project_covariance, validate_batch


class ContractTests(unittest.TestCase):
    def setUp(self):
        self.obs = Observation("a", "visit", "cam", 0, 0, (-1, 0, 15, 16), 0.8)

    def test_key_is_unambiguous_and_stable(self):
        key = observation_id("s:a", "b", 0, 1, 23)
        self.assertEqual(key, observation_id("s:a", "b", 0, 1, 23))
        for args in [("s", "a:b", 0, 1, 23), ("s:a", "b", 1, 1, 23),
                     ("s:a", "b", 0, 12, 3), ("s:a", "b", 0, 1, 24)]:
            self.assertNotEqual(key, observation_id(*args))
        for value in [-1, True, 1.0, "0"]:
            with self.assertRaises(ValueError):
                observation_id("shop", "cam", 0, value, 1)

    def test_immutable_snapshot(self):
        box, xy, cov = [0, 1, 20, 30], np.array([-5., 1.]), [2, -1, 2]
        obs = replace(self.obs, box=box, xy=xy, cov=cov)
        box[0] = xy[0] = cov[0] = 999
        self.assertEqual((obs.box, obs.xy, obs.cov), ((0, 1, 20, 30), (-5, 1), (2, -1, 2)))
        self.assertFalse(obs.clock_verified)
        with self.assertRaises(FrozenInstanceError):
            obs.t = 4

    def test_invalid_values(self):
        for field, value in [
            ("uid", ""), ("session", "  "), ("camera", None), ("local", 0), ("epoch", -1),
            ("t", -0.1), ("t", np.nan), ("clock_verified", 1), ("confidence", True),
            ("confidence", 1.01), ("confidence", -0.01), ("box", (1, 0, 1, 1)),
            ("box", (0, 1, 3, np.inf)), ("box", (1, 2)), ("xy", (1, 2)), ("cov", (1, 0, 1)),
        ]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                replace(self.obs, **{field: value})
        for cov in [(0, 0, 1), (2, 2, 2), (1, -3, 1), (-1, 0, -1), (1, np.nan, 1)]:
            with self.assertRaises(ValueError):
                replace(self.obs, xy=(0, 0), cov=cov)

    def test_batch(self):
        self.assertEqual(validate_batch([]), ())
        reset = replace(self.obs, uid="b", epoch=1)
        self.assertEqual(validate_batch(iter([reset, self.obs])), (reset, self.obs))
        for item in (self.obs, replace(reset, session="other"), None):
            with self.assertRaises(ValueError):
                validate_batch([self.obs, item])

    def test_propagation(self):
        # J P Jᵀ = [[9, -4.5], [-4.5, 4]], then add two independent world terms.
        result = project_covariance([[2, 1], [0, -1]], [[1, 0.25], [0.25, 4]],
                                    np.eye(2), [[1, 1], [1, 1]])
        self.assertEqual(result, (11, -3.5, 6))

    def test_bad_matrices(self):
        eye = np.eye(2)
        for value in (np.eye(3), [[1, 1], [0, 1]], [[1, 2], [2, 1]], -eye,
                      [[1, 0], [0, np.inf]], [[True, 0], [0, 1]]):
            with self.assertRaises(ValueError):
                project_covariance(eye, eye, value, eye)
        with self.assertRaises(ValueError):
            project_covariance(np.ones(2), eye, eye, eye)
