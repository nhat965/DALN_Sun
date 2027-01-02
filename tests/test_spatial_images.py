"""Geometry controls independent of raw store assets."""
from dataclasses import replace
from io import BytesIO
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image

from packages.dataset_manifest.spatial_site import Site03, pinned_json, published_recipe, video_stamp
from packages.dataset_manifest.spatial_stills import load_stills
from packages.shopmap.capture import Capture, digest, protocol
from packages.shopmap.affine_sfm import Endpoints, index_matches, settings, affine_sequence
from scripts.spatial_images import exclusion
from packages.shopmap.experiment import capture_report


def sample():
    img = np.zeros((100, 150), np.uint8)
    stream = BytesIO()
    Image.fromarray(img).save(stream, format="PNG")
    payload = stream.getvalue()
    k = np.array([[120., 0., 75.], [0., 119., 50.], [0., 0., 1.]])
    v = Capture(digest(b"test"), "photo", "camera", digest(payload), img, np.ones_like(img, bool), k,
                "PUBLISHER_RECTIFIED", reference_e=np.eye(3, 4))
    return v, {"photo": payload}


class TestStills(unittest.TestCase):
    def test_changed_video_is_rejected_before_decoding(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            path = root/"metadata"
            path.write_bytes(b'{"version":1}')
            pin = digest(path.read_bytes())
            self.assertEqual(pinned_json(path, pin, "PIN"), {"version": 1})
            site = Site03.__new__(Site03)
            site.dataset, site.sources, site.videos = root, {"A": {}}, {"A": (path, video_stamp(path))}
            path.write_bytes(b'{"version":20}')
            with self.assertRaisesRegex(ValueError, "PIN"):
                pinned_json(path, pin, "PIN")
            with self.assertRaisesRegex(ValueError, "SENSOR_CHANGED"):
                site._decode({"id": "A", "video": path.name}, 0, False, [45])

    def test_no_prior_is_unknown(self):
        src, raw = sample()
        views, intake = load_stills([src], raw, False)
        report, _, _ = capture_report(views, protocol(), intake)
        for data in report["candidates"].values():
            self.assertIsNone(data["prefixes"][0]["referenceAccepted"])

    def test_direct_recipe_and_intrinsic_isolation(self):
        recipe = published_recipe(protocol())
        self.assertEqual(sum(len(v["images"]) for v in recipe["views"]), 18)
        src, raw = sample()
        unknown, _ = load_stills([src], raw, False)
        supplied, _ = load_stills([src], raw, True)
        for views in [unknown, supplied]:
            self.assertIsNone(views[0].reference_e)
        self.assertEqual(unknown[0].intrinsic_source, "ESTIMATED_INTRINSICS")
        self.assertEqual(supplied[0].intrinsic_source, "SUPPLIED_INTRINSICS_UNVERIFIED")
        np.testing.assert_allclose(src.k, supplied[0].k)
        self.assertNotEqual(unknown[0].scope, supplied[0].scope)
        with self.assertRaisesRegex(ValueError, "EXAMPLE_CHECKSUM"):
            load_stills([src], {"photo": b"corrupt"}, True)
        with self.assertRaisesRegex(ValueError, "IMAGE_ONLY"):
            affine_sequence([src], protocol(), settings())

    def test_no_transitive_drift_or_duplicate_endpoint(self):
        pool = Endpoints(2.)
        self.assertEqual([pool.add(np.array([1., n])) for n in (0, 1.7, 3.4)], [0, 0, 1])
        src, _ = sample()
        views = [replace(src, image_id=str(i)) for i in range(3)]
        groups = {(0, 1): np.array([[10., 11., 30., 30.], [11., 11., 31., 39.]]),
                  (0, 2): np.array([[10., 12., 5., 6.]]), (1, 2): np.array([[29., 31., 5., 7.]])}
        feat, pairs = index_matches(views, groups, [0]*3, settings())
        self.assertEqual(len(pairs[0, 1]), 1)
        self.assertEqual(pairs[0, 1][0][0], pairs[0, 2][0][0])
        self.assertEqual(pairs[0, 1][0][1], pairs[1, 2][0][0])
        self.assertEqual(len(feat[2].xy), 1)
        # Rejected controls still exclude their neighborhood.
        masks = exclusion([groups], 3)
        self.assertEqual(masks[1].query([31., 39.])[0], 0)
