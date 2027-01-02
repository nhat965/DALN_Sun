"""Calibration-independent checks for the real camera motion experiment."""
from dataclasses import replace
import tempfile
from pathlib import Path
import unittest

import numpy as np

from packages.shopmap.capture import Capture, digest, protocol
from packages.shopmap.motion_check import Probe, agreement, probes
from packages.dataset_manifest.spatial_public_video import plan, verify


def setup():
    k = np.array([[200., 0., 95.5], [0., 200., 63.5], [0., 0., 1.]])
    world = np.array([[-.5, .1, 3.], [.7, -.2, 4.], [.1, .3, 3.5], [.25, -.1, 2.4]])
    gray = np.random.default_rng(99).integers(0, 256, (128, 192), dtype=np.uint8)
    poses = []
    views, pixels = [], []
    for i in range(3):
        cam = np.column_stack([np.eye(3), [-.1*i, 0., 0.]])
        xyz = (world + cam[:, 3]) @ k.T
        pixels.append(xyz[:, :2]/xyz[:, 2:])
        key = f"img-{i}"
        views.append(Capture("a"*64, key, key, str(i)*64, gray, np.ones_like(gray, bool), k, "ESTIMATED_INTRINSICS"))
        poses.append(dict(imageId=key, cameraId=key, resolution=[192, 128],
                          intrinsicMatrix=k.tolist(), worldToCamera=cam.tolist()))
    return views, np.stack(pixels), poses


class MotionChecks(unittest.TestCase):
    def test_transfer_keeps_failed_and_unsolved_triples_in_pool(self):
        views, pixels, cameras = setup()
        keys = tuple(v.key for v in views)
        check = Probe(keys, pixels, np.array([True, True, False, False]), 120)
        cfg = protocol()["matching"]
        def score():
            return agreement(views, [check], dict(registeredCameras=len(cameras), cameras=cameras), cfg)
        good = score()
        self.assertEqual(good["separated"]["transferred"], 2)
        self.assertLess(good["all"]["midReprojectionPx"]["p95"], 1.e-8)
        pixels[1, 0, 0] += 20
        bad = score()
        self.assertEqual(bad["separated"]["transferred"], 1)
        self.assertEqual(bad["all"]["transferred"], 3)
        self.assertAlmostEqual(bad["separated"]["midReprojectionPx"]["p95"], 19.)
        cameras.pop(1)
        lost = score()
        self.assertEqual(lost["availableTriples"], 0)
        self.assertEqual(lost["separated"]["probes"], 2)
        self.assertEqual(lost["all"]["fractionOfPool"], 0.)
        self.assertIsNone(lost["separated"]["fractionOfAssessed"])
        self.assertIsNone(lost["all"]["midReprojectionPx"]["p50"])
        views[0] = replace(views[0], source_hash="f"*64)
        with self.assertRaisesRegex(ValueError, "PROBE_SCOPE"):
            score()

    def test_projected_camera_identity_lens_and_seedless_trial_denominator(self):
        from scripts.spatial_focus import compare
        views, xy, cameras = setup()
        check = Probe(tuple(v.key for v in views), xy, np.array([True, True, False, True]), 120)
        cfg = protocol()["matching"]
        for key, value in (("cameraId", "wrong"), ("resolution", [128, 192]),
                           ("intrinsicMatrix", np.eye(3).tolist())):
            altered = [{**cameras[0], key: value}, *cameras[1:]]
            with self.assertRaisesRegex(ValueError, "PROBE_INTRINSICS"):
                agreement(views, [check], dict(registeredCameras=3, cameras=altered), cfg)
        from packages.shopmap.multiview import Features
        features = [Features(v.key, "WALK_ROOTSIFT", pts, None, 0.) for v, pts in zip(views, xy)]
        previous = dict(seedImages=None, registeredCameras=0, pointCount=0, usableEdges=0)
        record, fit = compare(views, features, [], [check], previous, cfg)
        self.assertIsNone(fit)
        self.assertEqual(len(record["models"]), 3)
        for summary in record["models"].values():
            self.assertEqual(summary["adjustment"]["status"], "NOT_RUN")
            self.assertEqual(summary["check"]["separated"]["probes"], 3)
            self.assertEqual(summary["check"]["separated"]["transferred"], 0)

    def test_static_texture_is_not_a_baseline_and_nearby_keypoints_are_excluded(self):
        views, _, cameras = setup()
        frames = [views[0].gray]*2
        centers = [np.empty((0, 2)) for _ in views]
        cfg = plan()["assessment"]
        raw = probes(views, frames, centers, cfg)[0]
        self.assertGreater(len(raw.separated), 30)
        self.assertTrue(raw.separated.all())
        centers[1] = raw.xy[1, :2]
        filtered = probes(views, frames, centers, cfg)[0]
        self.assertEqual(int((~filtered.separated).sum()), 2)
        result = agreement(views, [filtered], dict(registeredCameras=3, cameras=cameras), protocol()["matching"])
        self.assertEqual(result["all"]["assessed"], 0)

    def test_time_split_source_checks_and_file_integrity(self):
        spec = plan()
        seen = set()
        for clip in spec["clips"]:
            indices = range(clip["first"], clip["first"]+19*clip["step"]+1, clip["step"]//2)
            frames = {(clip["source"], i) for i in indices}
            self.assertEqual(len(frames), 39)
            self.assertFalse(seen & frames)
            seen |= frames
            source = spec["sources"][clip["source"]]
            self.assertEqual(source["bindingStatus"], "UNBOUND")
            self.assertEqual(len(source["sha256"]), 64)
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp)/"source"
            file.write_bytes(b"data")
            with file.open("rb") as stream:
                verify(stream, {"bytes": 4, "sha256": digest(b"data")})
                self.assertEqual(stream.tell(), 0)
                with self.assertRaisesRegex(ValueError, "VIDEO_CHECKSUM"):
                    verify(stream, {"bytes": 4, "sha256": digest(b"else")})
