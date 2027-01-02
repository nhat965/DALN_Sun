"""Pinned Site03 sensor adapter. Validates the entire session before decoding any pixels."""
from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from time import perf_counter

import cv2
import numpy as np

from packages.calibration.camera_models import Polynomial8Model
from packages.calibration.verification import _sensor1_from_sensor0
from packages.shopmap.capture import Capture, ROOT, digest, file_sha, protocol, require
from packages.spatial_foundation import recovery_camera
from scripts.site03_multiview_inputs import rectify_mapping


@dataclass(frozen=True)
class StereoView:
    scope: str
    camera_id: str
    capture_ids: list[str]
    pairs: list[tuple[np.ndarray, np.ndarray]]
    masks: tuple[np.ndarray, np.ndarray]
    k: np.ndarray
    eye0_to_world: np.ndarray
    eye1_to_eye0: np.ndarray


def homogeneous(pose):
    t = np.eye(4)
    t[:3, :3], t[:3, 3] = pose.rotation, pose.translation
    return t


def pinned_json(path, pin, error):
    # Parse the actual bytes that passed validation, never a second read of a path.
    with path.open("rb") as stream:
        raw = stream.read(4_000_001)
    require(len(raw) <= 4_000_000 and digest(raw) == pin, error)
    return json.loads(raw)


def video_stamp(path):
    info = path.stat()
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


class RasterIndex:
    """Compare the same decoded representation for PNG-backed and video-only frames."""

    def __init__(self):
        self.by_slot = {}
        self.by_raster = {}

    def add(self, camera, frame, eye, gray):
        require(gray.dtype == np.uint8 and gray.ndim == 2, "RASTER_DOMAIN")
        slot = f"{camera}_f{frame:04}_eye{eye}"
        raster = digest(f"gray8:{gray.shape[0]}:{gray.shape[1]}:".encode()+gray.tobytes())
        require(self.by_slot.get(slot, raster) == raster, "RASTER_CHANGED")
        require(self.by_raster.get(raster, slot) == slot, "REPEATED_SENSOR_IMAGE")
        self.by_slot[slot] = raster
        self.by_raster[raster] = slot


def published_recipe(cfg):
    """Rebuild the six-camera recipe from the committed pins. No calibration is inferred."""
    plan = json.loads((ROOT / "configs/research/spatial-site03-image-only-v1.json").read_bytes())
    payload = (ROOT / "reports/tasks/spatial_intelligence_digital_twin_v1/reconstruction_results.json"
               ).read_bytes().replace(b"\r\n", b"\n")
    require(digest(payload) == plan["parentLF"], "RECTIFICATION_REPORT_PIN")
    data = json.loads(payload)
    scope, selection, source = data["scope"], data["selection"], data["intake"]
    require(cfg["scope"] == scope and cfg["selection"] == selection
            and len(set(source["cameraOrder"])) == 6, "RECTIFICATION_SCOPE")
    views = []
    for i, key in enumerate(source["cameraOrder"], 1):
        rows = [r for r in data["inputQuality"] if r["cameraId"] == key and r["checksumDomain"] == "rectified_png"]
        require([r["frame"] for r in rows] == selection["existingFrames"] and
                all(r["sensor"] == 0 and r["resolution"] == [640, 480] and
                    r["imageId"] == f"C{i}_f{r['frame']:04}" for r in rows), "RECTIFIED_RASTER_SCOPE")
        images = {f"frame{r['frame']:04}_{i}.png": r["sourceChecksum"] for r in rows}
        views.append(dict(id=f"C{i}", source=key, sha256=source["videos"][key],
                          calibration=source["calibrationPins"][key], images=images,
                          validFraction=rows[0]["validFraction"]))
    return dict(manifest=scope["manifestLF"], revision=scope["revision"][:7], license=scope["license"],
                K=dict(width=640, height=480, fx=360, fy=360, cx=319.5, cy=239.5), sensor=0,
                physicalSyncVerified=False, frames=selection["existingFrames"], fps=15,
                sceneCalibration=source["sceneCalibration"], views=views)


class Site03:
    def __init__(self, source: Path, shopmap: Path):
        start = perf_counter()
        cfg = protocol()
        scope = cfg["scope"]
        self.select = cfg["selection"]
        manifest = (ROOT / "datasets/manifests/perceive-site03-scenario007.json").read_bytes()
        require(digest(manifest.replace(b"\r\n", b"\n")) == scope["manifestLF"], "SITE_MANIFEST")
        self.doc = doc = json.loads(manifest)
        self.dataset = source / doc["root"]
        self.site = shopmap / "Site03"
        cached = self.site / "input.json"
        self.video_only = not cached.exists() and not cached.is_symlink()
        if self.video_only:
            info = published_recipe(cfg)
        else:
            info = pinned_json(cached, scope["shopMapInput"], "SHOPMAP_SOURCE")
        self.info = info
        require(doc["site_id"] == scope["siteId"] and doc["session_id"] == scope["sessionId"] and
                doc["dataset_id"] == scope["datasetId"] and doc["license"] == info["license"] == scope["license"]
                and doc["dataset_revision"] == info["revision"] == scope["revision"][:7]
                and info["manifest"] == scope["manifestLF"] and info["physicalSyncVerified"] is False
                and info["K"] == recovery_camera.VIEW and info["sensor"] == 0
                and info["frames"] == self.select["existingFrames"]
                and doc["timebase"]["fps"] == info["fps"] == 15
                and doc["timebase"]["expected_frames"] == 500 and all(0 <= f < 500 for f in self.select["frames"]),
                "SITE_SCOPE")
        scene_path = self.dataset / doc["scene_calibration_file"]
        scene = pinned_json(scene_path, info["sceneCalibration"], "SCENE_CALIBRATION")
        require(scene["hist-aabb"] == doc["layout"]["floor_extent_m"], "DIAGNOSTIC_EXTENT")
        calibrations, self.sources, self.videos = [], {}, {}
        for i, (spec, view) in enumerate(zip(doc["cameras"], info["views"], strict=True)):
            key = spec["id"]
            path = self.dataset / spec["calibration"]
            video = self.dataset / spec["video"]
            stamp = video_stamp(video)
            require(view["source"] == key and key not in self.sources and
                    file_sha(video) == spec["sha256"] == view["sha256"] and stamp == video_stamp(video), "SENSOR_PIN")
            self.videos[key] = video, stamp
            cal = pinned_json(path, view["calibration"], "SENSOR_PIN")
            calibrations.append(dict(camera_id=key, payload=cal))
            for f in ([] if self.video_only else self.select["existingFrames"]):
                name = f"frame{f:04}_{i+1}.png"
                require(file_sha(self.site / "Inputs" / name) == view["images"][name], "RECTIFIED_IMAGE_PIN")
            self.sources[key] = view
        require(scene["bcam-keys"] == list(self.sources) and len(calibrations) == 6, "SENSOR_ORDER")
        self.contract = dict(scene=dict(payload=scene), calibrations=calibrations)
        self.cameras = [recovery_camera.Camera(self.contract, key) for key in self.sources]
        for camera, view in zip(self.cameras, self.sources.values(), strict=True):
            require(np.allclose(homogeneous(camera.pose) @ homogeneous(camera.inverse), np.eye(4),
                                atol=1e-9, rtol=0), "POSE_INVERSE")
            if not self.video_only:
                require(np.allclose(camera.pose.rotation, view["R"], atol=1e-9, rtol=0)
                        and np.allclose(camera.pose.translation, view["xyz"], atol=1e-9, rtol=0), "POSE_DIRECTION")
        k = info["K"]
        self.k = np.array([[k["fx"], 0., k["cx"]], [0., k["fy"], k["cy"]], [0., 0., 1.]])
        self.rasters = RasterIndex()
        self.metrics = dict(verifyMs=(perf_counter()-start)*1000, rectificationMs=[], decodeMs=[],
                            equalRectified=0, maxInversionResidualPx=0., cameraOrder=list(self.sources),
                            sceneCalibration=info["sceneCalibration"], manifest=info["manifest"],
                            calibrationPins={k: v["calibration"] for k, v in self.sources.items()},
                            videos={k: v["sha256"] for k, v in self.sources.items()},
                            inputPath="VIDEO_ONLY" if self.video_only else "VIDEO_AND_CACHE")

    def _decode(self, spec, i, stereo, frame_order, *, on_png=None):
        require(0 <= i < len(self.sources) and list(self.sources)[i] == spec["id"] and
                0 < len(frame_order) <= 32 and len(set(frame_order)) == len(frame_order) and
                all(type(f) is int and 0 <= f < 500 for f in frame_order), "DECODE_SCOPE")
        view = self.sources[spec["id"]]
        path, stamp = self.videos[spec["id"]]
        require(self.dataset / spec["video"] == path and video_stamp(path) == stamp, "SENSOR_CHANGED")
        camera = self.cameras[i]
        calibration = self.contract["calibrations"][i]["payload"]
        begin = perf_counter()
        models = [camera.model]
        if stereo:
            models.append(Polynomial8Model.from_publisher_json(calibration["sensor1"]))
        maps = [rectify_mapping(m, recovery_camera) for m in models]
        require(abs(maps[0][2].mean()-view["validFraction"]) < 1e-9, "RASTER_SUPPORT")
        self.metrics["maxInversionResidualPx"] = max([self.metrics["maxInversionResidualPx"]] + [m[3] for m in maps])
        self.metrics["rectificationMs"].append((perf_counter()-begin)*1000)
        video = cv2.VideoCapture(str(path))
        captures, pairs = [], []
        try:
            require(video.isOpened() and [video.get(p) for p in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT,
                    cv2.CAP_PROP_FPS, cv2.CAP_PROP_FRAME_COUNT)] == [1792, 672, 15, 500], "SENSOR_FORMAT")
            for frame in frame_order:
                begin = perf_counter()
                require(video.set(cv2.CAP_PROP_POS_FRAMES, frame), "FRAME_SEEK")
                ok, raw = video.read()
                require(ok and raw.shape == (672, 1792, 3) and video.get(cv2.CAP_PROP_POS_FRAMES) == frame+1,
                        "FRAME_DECODE")
                images = []
                image_id = f"{view['id']}_f{frame:04}"
                for j, (u, v, mask, _) in enumerate(maps):
                    rect = cv2.remap(raw[:, j*896:(j+1)*896], u, v, cv2.INTER_LINEAR)
                    rect[~mask] = 0
                    if not j:
                        pin = digest(raw[:, :896].tobytes())
                        if frame in self.select["existingFrames"]:
                            name = f"frame{frame:04}_{i+1}.png"
                            pin = view["images"][name]
                            if self.video_only:
                                ok, encoded = cv2.imencode(".png", rect)
                                require(ok and digest(encoded) == pin, "RECTIFIED_IMAGE_PIN")
                                png = encoded.tobytes()
                            else:
                                png = (self.site / "Inputs" / name).read_bytes()
                                require(digest(png) == pin, "RECTIFIED_IMAGE_PIN")
                                existing = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
                                require(np.array_equal(rect, existing), "RECTIFIED_IMAGE_DISAGREEMENT")
                            if on_png is not None:
                                on_png(image_id, png)
                            self.metrics["equalRectified"] += 1
                    images.append(cv2.cvtColor(rect, cv2.COLOR_BGR2GRAY))
                    self.rasters.add(view["id"], frame, j, images[-1])
                captures.append(Capture(self.info["manifest"], image_id, spec["id"], pin, images[0], maps[0][2], self.k,
                                        "PUBLISHER_RECTIFIED", frame, homogeneous(camera.inverse)[:3],
                                        dict(checksumDomain="rectified_png" if frame in self.select["existingFrames"]
                                             else "decoded_sensor0_bgr", sensor=0)))
                if stereo:
                    pairs.append(tuple(images))
                self.metrics["decodeMs"].append((perf_counter()-begin)*1000)
        finally:
            video.release()
        require(video_stamp(path) == stamp and file_sha(path) == view["sha256"], "SENSOR_CHANGED")
        rig = StereoView(self.info["manifest"], spec["id"], [v.image_id for v in captures], pairs, tuple(m[2] for m in maps),
                         self.k, homogeneous(camera.pose), homogeneous(_sensor1_from_sensor0(calibration))) if stereo else None
        return captures, rig

    def load(self, *, stereo=False, rig_study=False):
        order_frames = self.select["frames"]
        if rig_study:
            study = json.loads((ROOT / "configs/research/spatial-site03-rig-study-v1.json").read_bytes())["data"]
            extra = study["evaluationOnly"]
            require(study["fitFrames"] == order_frames and extra == [137, 363]
                    and study["frameOrder"] == order_frames+extra and not set(order_frames).intersection(extra),
                    "RIG_STUDY_SCOPE")
            order_frames = study["frameOrder"]
        inputs, rigs = [], []
        for i, spec in enumerate(self.doc["cameras"]):
            rows, rig = self._decode(spec, i, stereo, order_frames)
            inputs.extend(rows)
            if rig:
                rigs.append(rig)
        order = list(self.sources)
        return sorted(inputs, key=lambda c: (order_frames.index(c.frame), order.index(c.camera_id))), rigs
