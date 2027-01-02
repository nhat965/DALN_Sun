"""In-memory camera geometry and authorization. No Retail 0 files required."""
from dataclasses import replace
import tempfile
from pathlib import Path
import unittest
import zipfile

import numpy as np

from packages.dataset_manifest.spatial_retail0 import Retail0, camera_parameters, pinned_frames
from packages.shopmap.capture import Capture, digest, protocol
from packages.shopmap.projection_support import project, projection_window, repeat_support
from scripts.spatial_retail0 import pair_totals


def view(i, center=(0, 0, 0)):
    k, e = camera_parameters(dict(ExtrinsicParameters=dict(Rotation=np.eye(3).ravel(), Translation=center),
                                  IntrinsicParameters=dict(Fx=10, Fy=10, Cx=12, Cy=12)))
    return Capture(digest(b"synthetic"), "view"+str(i), "sensor"+str(i), digest(bytes([i])),
                   np.zeros((24, 24), np.uint8), np.ones((24, 24), bool), k, "SYNTHETIC", 0, e)


class ProjectionTest(unittest.TestCase):
    def test_archive_replacement_has_no_effect_on_held_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"two.zip"
            for s in (b"first", b"later"):
                with zipfile.ZipFile(path, "w") as archive:
                    archive.writestr("train.jpg", b"training")
                    archive.writestr("held.jpg", s)
                if s == b"first":
                    pin = digest(path.read_bytes())
                    selected = pinned_frames(path, pin, ["held.jpg"], 2)
            self.assertEqual(selected, {"held.jpg": b"first"})
            with self.assertRaisesRegex(ValueError, "ASSET_PIN"):
                pinned_frames(path, pin, ["held.jpg"], 2)

    def test_unsupported_pairs_are_not_negative_evidence(self):
        def row(i, n):
            ref = dict(accepted=1, symmetricEpipolarPx=dict(n=2))
            return dict(ids=["a", str(i)], reference=dict(all=ref, separated=ref),
                        candidate=None if n is None else dict(all=dict(accepted=n), separated=dict(accepted=n)))
        report = pair_totals({"A": [row(1, 0), row(2, 2)], "B": [row(1, 1), row(2, None)]})
        self.assertEqual(report["common"]["separated"], dict(matches=2, reference=1, A=0, B=1))
        self.assertIsNone(report["slots"][1]["all"]["B"])
        self.assertIsNone(pair_totals({"A": [row(1, None)]})["common"]["all"]["A"])
        with self.assertRaisesRegex(ValueError, "UNPAIRED"):
            pair_totals({"A": [row(1, 0)], "B": [row(2, 1)]})

    def test_requires_local_grant(self):
        with tempfile.TemporaryDirectory() as root:
            with self.assertRaisesRegex(ValueError, "RETAIL0_SOURCE"):
                Retail0(Path(root), Path(root))

    def test_inverse_rotation_and_center(self):
        k, e = camera_parameters(dict(
            ExtrinsicParameters=dict(Rotation=[0, 0, 1, 1, 0, 0, 0, 1, 0], Translation=[3, 7, 8]),
            IntrinsicParameters=dict(Fx=10, Fy=11, Cx=9, Cy=10)))
        v = replace(view(0), k=k, reference_e=e)
        front, inside, pixel = project(v, np.array([[5, 8, 10], [2, 7, 8], [4, 9, 8]]))
        self.assertEqual(front.tolist(), [True, False, True])
        self.assertEqual(inside.tolist(), [True, False, False])
        np.testing.assert_allclose(pixel[0], [14., 21.])
        with self.assertRaisesRegex(ValueError, "CALIBRATION"):
            camera_parameters(dict(ExtrinsicParameters=dict(Rotation=np.diag([-1., 1., 1.]), Translation=[0, 0, 0]),
                                   IntrinsicParameters=dict(Fx=10, Fy=11, Cx=9, Cy=10)))

    def test_reference_coverage_is_not_occlusion(self):
        space = dict(MinU=-1, MinV=-1, MaxU=1, MaxV=1, MinW=1, VoxelSizeInMM=1)
        a, b = view(1), view(2, (1, 0, 0))
        result = projection_window([a, b], space, 1)
        self.assertEqual((result["nodes"], result["valid"], result["invalid"]), (9, 15, 3))
        self.assertEqual((result["oneOrMore"], result["twoOrMore"]), (9, 6))
        self.assertIsNone(result["occluded"])
        self.assertEqual(result["cameras"][0]["withoutCamera"]["oneOrMore"], 6)
        with self.assertRaisesRegex(ValueError, "REFERENCE_VIEWS"):
            projection_window([a, replace(b, scope=digest(b"other"))], space, 1)
        sample = [replace(v, image_id=f"f{t}{v.camera_id}", frame=t) for t in range(3) for v in (a, b)]
        repeat = repeat_support(sample, protocol()["matching"], 8)
        self.assertEqual((repeat["matches"], repeat["repeated"]), (0, 0))
        with self.assertRaisesRegex(ValueError, "REPEAT_SCOPE"):
            repeat_support(sample[1:], protocol()["matching"], 8)
