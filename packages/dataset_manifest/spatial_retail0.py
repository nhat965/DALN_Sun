"""Owner-local geometry diagnostics. No downloads, media persistence, label access or appearance model."""
from __future__ import annotations

from hashlib import file_digest
import json
from pathlib import Path
import zipfile

import cv2
import numpy as np

from packages.shopmap.capture import Capture, ROOT, digest, require

PLAN = ROOT / "configs/research/spatial-retail0-projection-v1.json"
PLAN_PIN = "fd1356ec60352b2e83e93667f8cf3d01e37c5a95fea194d70e3e1cdeea00155d"


def checked_file(root, name, limit):
    path = root/name
    require(root.is_absolute() and path.is_file() and path.resolve() == path and
            not any(p.is_symlink() or p.is_junction() for p in (path, *path.parents)) and
            0 < path.stat().st_size <= limit, "RETAIL0_SOURCE")
    return path


def permission(workspace, plan):
    records = {}
    for name, pin in plan["authority"].items():
        data = checked_file(workspace, name, 1 << 20).read_bytes()
        require(digest(data) == pin, "RETAIL0_AUTHORITY")
        if name.endswith(".json"):
            records[Path(name).stem] = json.loads(data)
    doc, auth = records["SOURCE_MANIFEST"], records["mmptrack-local-authorization"]
    s, q, rights = doc["session"], doc["qualification"], auth["capabilities"]
    require(auth["sessionId"] == plan["sessionId"] and
            auth["sourceManifestSha256"] == plan["authority"]["reports/research/mmptrack/SOURCE_MANIFEST.json"]
            and auth["purpose"] == "local_noncommercial_academic_research" and rights["rgbProcessing"] is True
            and all(rights[k] is False for k in ("appearance", "localVideoExport", "rawAudienceDemo")),
            "RETAIL0_AUTHORIZATION")
    require(doc["source_name"] == "MMPTRACK" and doc["asset_class"] == "real" and
            (s["split"], s["site"], s["recording"], s["name"]) == ("train", "retail", "63am", "retail_0")
            and s["first_frame"] == 0 and s["last_frame"] == 2817 and s["frame_count"] == 2818
            and s["nominal_fps"] == 15 and s["physical_clock_status"] == "unverified"
            and s["alignment_status"] == "matching_frame_indices" and
            s["camera_ids"] == plan["cameraIds"] == list(range(1, 7))
            and all(s["camera_rasters"][str(i)] == dict(width=640, height=360) for i in plan["cameraIds"])
            and q["decoded_jpegs"] == 16908 and q["missing_frame_camera_keys"] == 0
            and q["crc_pass_entries"]["rgb"] == 16909, "RETAIL0_QUALIFICATION")
    return doc


def camera_parameters(item):
    pose, lens = item["ExtrinsicParameters"], item["IntrinsicParameters"]
    r = np.asarray(pose["Rotation"], dtype=float).reshape(3, 3)
    c = np.asarray(pose["Translation"], dtype=float).reshape(3)
    k = np.array([[lens["Fx"], 0., lens["Cx"]], [0., lens["Fy"], lens["Cy"]], [0., 0., 1.]])
    require(np.allclose(r.T @ r, np.eye(3), atol=1e-9, rtol=0) and np.linalg.det(r) > 0
            and np.isfinite(c).all() and np.isfinite(k).all() and k[0, 0] > 0 and k[1, 1] > 0
            and 0 <= k[0, 2] < 640 and 0 <= k[1, 2] < 360, "RETAIL0_CALIBRATION")
    return k, np.column_stack((r.T, -r.T @ c))


def pinned_frames(path, pin, names, entries):
    """Use one file handle. Retain only the selected compressed JPEGs, never a reopened path."""
    require(0 < len(names) <= 42 and len(set(names)) == len(names), "RETAIL0_SELECTION")
    with path.open("rb") as handle:
        require(file_digest(handle, "sha256").hexdigest() == pin, "RETAIL0_ASSET_PIN")
        handle.seek(0)
        result = {}
        with zipfile.ZipFile(handle) as source:
            require(len(source.infolist()) == len(set(source.namelist())) == entries, "RETAIL0_ARCHIVE")
            for name in names:
                spec = source.getinfo(name)
                require(0 < spec.file_size <= 2_000_000 and not spec.is_dir(), "RETAIL0_JPEG")
                result[name] = source.read(spec)
        handle.seek(0)
        require(file_digest(handle, "sha256").hexdigest() == pin, "RETAIL0_CHANGED_DURING_READ")
    return result


class Retail0:
    def __init__(self, workspace, data):
        raw = PLAN.read_bytes().replace(b"\r\n", b"\n")
        require(digest(raw) == PLAN_PIN, "RETAIL0_PLAN")
        self.plan = plan = json.loads(raw)
        doc = permission(workspace, plan)
        sources = {}
        for part in ("calibration", "rgb"):
            spec = doc["assets"][part]
            path = checked_file(data, spec["path"], spec["size_bytes"])
            require(path.stat().st_size == spec["size_bytes"] and
                    spec["sha256"] == plan[part], "RETAIL0_ASSET_PIN")
            sources[part] = path
        payload = sources["calibration"].read_bytes()
        require(digest(payload) == plan["calibration"], "RETAIL0_ASSET_PIN")
        calibration = json.loads(payload)
        cameras = {c["CameraId"]: c for c in calibration["Cameras"]}
        require(len(calibration["Cameras"]) == 6 and sorted(cameras) == plan["cameraIds"], "RETAIL0_CAMERA_SET")
        self.poses = {i: camera_parameters(cameras[i]) for i in plan["cameraIds"]}
        self.space = calibration["Space"]
        self.scope = plan["authority"]["reports/research/mmptrack/SOURCE_MANIFEST.json"]
        self.frames = [*plan["training"], *plan["evaluation"]]
        require(len(set(self.frames)) == len(self.frames) == 7 and min(self.frames) == 0
                and max(self.frames) == 2817, "RETAIL0_SPLIT")
        names = [f"retail_0/rgb_{t:05}_{i}.jpg" for t in self.frames for i in self.poses]
        self.compressed = pinned_frames(sources["rgb"], plan["rgb"], names, 16909)

    def read(self, frames):
        require(frames in (self.plan["training"], self.plan["evaluation"]), "RETAIL0_FRAME_SELECTION")
        result = []
        for frame in frames:
            for camera, (k, e) in self.poses.items():
                raw = self.compressed[f"retail_0/rgb_{frame:05}_{camera}.jpg"]
                gray = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE |
                                    cv2.IMREAD_IGNORE_ORIENTATION)
                require(gray is not None and gray.shape == (360, 640), "RETAIL0_RASTER")
                result.append(Capture(self.scope, f"C{camera}_f{frame:04}", f"camera-{camera}",
                                      digest(raw), gray, np.ones_like(gray, bool), k,
                                      "PUBLISHER_DISTORTION_UNKNOWN", frame, e))
        return result
