"""Independent analytic and image-only fixtures. No external datasets."""
import base64
from dataclasses import replace
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from xml.etree import ElementTree

import cv2
import numpy as np
from PIL import Image

from packages.shopmap.capture import Capture, digest, protocol, read_capture, inspect_images
from packages.shopmap.coverage import runs, lattice, metrics
from packages.shopmap.experiment import capture_report
from packages.shopmap.multiview import Edge, Features, match_sequence, solve_pair, triangulate
from packages.shopmap.review_export import build_review, gltf, svg
from packages.shopmap.sparse_sfm import reconstruct
from packages.shopmap.stereo_depth import plane_ransac, measure_depth
from packages.dataset_manifest.spatial_site import StereoView
from scripts.spatial_prepare import prepare

CFG = protocol()
K = np.array([[400., 0., 320.], [0., 400., 240.], [0., 0., 1.]])
SCOPE = digest(b"synthetic acquisition")


def camera(index):
    gray = np.zeros((480, 640), np.uint8)
    return Capture(SCOPE, f"image{index}", f"camera{index}", digest(bytes([index])), gray,
                   np.ones_like(gray, bool), K, "SYNTHETIC")


def exact_scene():
    rng = np.random.default_rng(17)
    xyz = rng.uniform([-1.8, -1.7, 4], [1.8, 1.7, 8.5], size=(160, 3))
    centers = np.array([[0., 0., 0.], [1., 0., 0.], [.2, .55, .03]])
    views = [camera(i) for i in range(3)]
    features, edges = [], []
    for i, c in enumerate(centers):
        pix = (xyz-c) @ K.T
        uv = pix[:, :2]/pix[:, 2:]
        features.append(Features(views[i].key, "SIFT", uv, None, 0))
    for i, j, n in [(0, 1, 160), (0, 2, 145), (1, 2, 140)]:
        vec = centers[i]-centers[j]
        relation = np.column_stack([np.eye(3), vec/np.linalg.norm(vec)])
        edges.append(Edge((views[i].key, views[j].key, "SIFT"), i, j, np.column_stack(
            [np.arange(n), np.arange(n)]), relation, {}))
    return views, features, edges, xyz


class SpatialReconstruction(unittest.TestCase):
    def test_capture_creator_and_lens_convention(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            photo = Image.new("RGB", (900, 1600))
            exif = Image.Exif()
            exif[274] = 6
            photo.save(root/"góc 1.jpg", exif=exif)
            with self.assertRaisesRegex(ValueError, "CAPTURE_ENTRY"):
                prepare(root, "trial", ["../else.jpg"])
            data = prepare(root, "trial")
            with self.assertRaisesRegex(ValueError, "EXISTING_CAPTURE_MANIFEST"):
                prepare(root, "trial")
            views, _ = read_capture(root)
            self.assertEqual(views[0].intrinsic_source, "ESTIMATED_INTRINSICS")
            lens = dict(orientedSize=[1600, 900], fx=1100, fy=1070, cx=799.5, cy=449.5,
                        model="OPENCV_BROWN_5", parameters=[.1, .001, 0, 0, 0])
            data["images"][0]["lens"] = lens
            (root/"capture.json").write_text(json.dumps(data))
            views, _ = read_capture(root)
            self.assertEqual(views[0].intrinsic_source, "SUPPLIED_INTRINSICS_UNVERIFIED")
            np.testing.assert_allclose(views[0].k, [[880., 0., 639.5], [0., 856., 359.5], [0., 0., 1.]])
            self.assertLess(views[0].mask.mean(), 1.)
            self.assertGreater(views[0].mask.mean(), .5)
            lens["orientedSize"].reverse()
            (root/"capture.json").write_text(json.dumps(data))
            self.assertEqual(read_capture(root)[1]["failed"][0]["error"], "LENS_CONVENTION")
            (root/"góc 1.jpg").write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "CAPTURE_CHECKSUM"):
                read_capture(root)

    def test_duplicate_raster_cannot_inflate_pnp_through_another_view(self):
        first = np.random.default_rng(34).integers(0, 256, (480, 640), np.uint8)
        second = np.vstack([np.roll(band, -20-10*i, axis=1) for i, band in enumerate(np.split(first, 6))])
        k = np.array([[500., 0., 320.], [0., 500., 240.], [0., 0., 1.]])
        views = [replace(camera(i), k=k, gray=im, intrinsic_source="ESTIMATED_INTRINSICS")
                 for i, im in enumerate([first, second, first.copy()])]
        report, trace, model = capture_report(views, CFG, dict(collectionId="fixture", manifestChecksum=SCOPE,
            failed=[dict(imageId="image3", error="CORRUPT_OR_UNSUPPORTED")]))
        self.assertEqual(report["images"][2]["duplicateOf"], "image0")
        self.assertEqual(report["solverImageIds"], ["image0", "image1"])
        self.assertEqual(report["submitted"], 4)
        self.assertEqual(report["duplicatesExcluded"], 1)
        self.assertEqual(report["registrationPerSubmitted"], .5)
        self.assertEqual(len(model["cameras"]), 2)
        for method in trace.values():
            self.assertEqual(len(method["pairs"]), 1)

    def test_near_duplicate_cannot_register_from_same_optical_center(self):
        v, f, e, _ = exact_scene()
        # A second exposure from the seed position is resectable via B alone.
        f[2] = replace(f[2], xy=f[0].xy.copy())
        outcome = reconstruct(v, f, [e[0], e[2]], CFG["matching"])
        self.assertEqual(outcome["registeredCameras"], 2)

    def test_order_pose_cheirality_and_ransac(self):
        views, f, edges, xyz = exact_scene()
        pts, mask, err, deg = triangulate(*views[:2], np.eye(3, 4), edges[0].relative, f[0].xy, f[1].xy)
        np.testing.assert_allclose(pts, xyz, atol=1e-10)
        self.assertTrue(mask.all() and err.max() < 1e-9 and deg.min() > 2)
        cv2.setRNGSeed(37)
        y = f[1].xy.copy()
        y[::5] = y[::-5]
        result, pose, ok, status = solve_pair(*views[:2], f[0].xy, y, CFG["matching"])
        self.assertEqual(status, "CANDIDATE")
        self.assertGreater(ok.sum(), 110)
        self.assertLess(result["reprojectionPx"]["p50"], .1)
        np.testing.assert_allclose(pose[:, 3], [-1, 0, 0], atol=.01)

    def test_pnp_bundle_and_frame_identity(self):
        v, f, e, xyz = exact_scene()
        result = reconstruct(v, f, e, CFG["matching"])
        self.assertEqual(result["registeredCameras"], 3)
        np.testing.assert_allclose(result["points"], xyz, atol=1e-7)
        np.testing.assert_allclose(result["cameras"][2]["translation"], [-.2, -.55, -.03], atol=1e-7)
        self.assertLess(result["reprojectionPx"]["p95"], 1e-6)
        self.assertIn(result["bundleAdjustment"]["status"], ["RETAINED_ORIGINAL", "REFINED"])
        other = reconstruct(v, f, e[1:], CFG["matching"])
        self.assertNotEqual(result["coordinateFrame"], other["coordinateFrame"])
        self.assertIsNone(reconstruct(v, f, [], CFG["matching"])["coordinateFrame"])

    def test_mixed_sources_rejected(self):
        v, f, e, _ = exact_scene()
        for bad in (replace(v[1], scope="0"*64), v[0], replace(v[1], intrinsic_source="OTHER")):
            with self.assertRaisesRegex(ValueError, "VIEW_SCOPE"):
                match_sequence([v[0], bad], "SIFT", CFG)
        with self.assertRaisesRegex(ValueError, "FEATURE_SCOPE"):
            reconstruct(v, f[::-1], e, CFG["matching"])
        with self.assertRaisesRegex(ValueError, "EDGE_SCOPE"):
            reconstruct(v, f, [replace(e[0], key=e[1].key)], CFG["matching"])

    def test_image_intake_and_failed_reconstruction(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            photo = Image.new("RGB", (160, 96))
            exif = Image.Exif()
            exif[274] = 6
            buf = BytesIO()
            photo.save(buf, "JPEG", exif=exif)
            records = []
            for i, image in enumerate([buf.getvalue(), buf.getvalue(), b"not a jpeg"]):
                name = f"photo{i}.jpg"
                (root/name).write_bytes(image)
                records.append(dict(file=name, imageId=f"p{i}", sha256=digest(image)))
            doc = dict(schemaVersion="shopmap.capture.v1", sourceMode="real", collectionId="unit", images=records)
            (root/"capture.json").write_text(json.dumps(doc))
            photos, intake = read_capture(root)
            self.assertEqual(photos[0].gray.shape, (160, 96))
            self.assertEqual(inspect_images(photos)[1]["duplicateOf"], "p0")
            self.assertEqual(len(intake["failed"]), 1)
            report, _, review = capture_report(photos, CFG, intake)
            self.assertIsNone(review)
            self.assertEqual(report["status"], "NO_VALID_BASELINE")
            self.assertIn("LOW_TEXTURE", report["images"][0]["flags"])
            records[0]["file"] = "../photo0.jpg"
            (root/"capture.json").write_text(json.dumps(doc))
            with self.assertRaisesRegex(ValueError, "CAPTURE_ENTRY"):
                read_capture(root)

    def test_stereo_signs_and_depth(self):
        rng = np.random.default_rng(8)
        a = rng.integers(0, 256, size=(480, 640), dtype=np.uint8)
        mask = np.ones_like(a, bool)
        for sign in [-1, 1]:
            b = np.roll(a, -sign*20, axis=1)
            eye = np.eye(4)
            eye[0, 3] = sign*.15
            rig = StereoView(SCOPE, "camera1", ["img"], [(a, b)], (mask, mask), K, np.eye(4), eye)
            evidence = next(measure_depth(rig, CFG["calibrated"]))
            self.assertEqual(evidence.metrics["disparitySign"], sign)
            self.assertGreater(len(evidence.world), 150000)
            self.assertAlmostEqual(np.median(evidence.world[:, 2]), 3., places=3)

    def test_plane_unknown_and_coverage_boundaries(self):
        rng = np.random.default_rng(42)
        xyz = rng.uniform(-5, 5, (1200, 3))
        xyz[:1000, 2] = xyz[:1000, 0]*.02 + .1
        fit = plane_ransac(xyz, band=.02)
        np.testing.assert_allclose(fit["normal"], [-.02, 0., 1.]/np.sqrt(1.0004), atol=.001)
        self.assertIsNone(plane_ransac(np.zeros((400, 3)), band=.2))
        centers, shape = lattice([-2, -1, 1, 1], 1)
        self.assertEqual(shape, (2, 3))
        self.assertEqual(centers[0].tolist(), [-1.5, -.5, 0])
        self.assertEqual(runs(np.array([[1, 0, 1], [0, 1, 1]], bool)), [[0, 0, 1], [0, 2, 3], [1, 1, 3]])
        blank = np.zeros(6, bool)
        coverage = metrics([dict(fov=~blank, floor=blank, occluded=blank, beyond=blank)])
        self.assertEqual(coverage["unknownCells"], 6)
        self.assertIsNone(coverage["occludedRayFraction"])

    def test_review_export_preserves_axes_and_gaps(self):
        data = build_review(dict(datasetId="fixture", storeId="store", sessionId="run"),
                            dict(bounds=[0, 0, 3, 2], cellSize=1, floor=[[0, 0, 1]], single=[], foreground=[]),
                            {"samples": [[1, 2, 3, 2]]}, [], ["a"*64], "dataset_world", "ASSUMED_SCALE", "b"*64)
        doc = gltf(data)
        raw = base64.b64decode(doc["buffers"][0]["uri"].split(",")[1])
        np.testing.assert_allclose(np.frombuffer(raw[:12], dtype="<f4"), [1, 3, -2])
        self.assertEqual(doc["accessors"][1]["count"], 6)
        self.assertEqual(doc["asset"]["extras"]["geometryVersion"], data["geometryVersion"])
        self.assertIn("MAP_ONLY", ElementTree.fromstring(svg(data))[0].text)


if __name__ == "__main__":
    unittest.main()
