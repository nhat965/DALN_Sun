"""Bounded, image-only intake. No location metadata or file paths leave the loader."""
from __future__ import annotations

from dataclasses import dataclass, field
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
from time import perf_counter

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from .photo_lens import correct

ROOT = Path(__file__).resolve().parents[2]
PROTOCOL = ROOT / "configs/research/spatial-site03-v1.json"
MAX_PIXELS = 32_000_000
MAX_BYTES = 32 << 20
ID = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def file_sha(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def protocol():
    return json.loads(PROTOCOL.read_bytes())


def stats(values):
    vals = np.asarray(values, dtype=float).reshape(-1)
    require(np.isfinite(vals).all(), "NONFINITE_STATISTIC")
    return dict(n=len(vals), **{k: float(np.percentile(vals, p)) if len(vals) else None
                                for k, p in (("p50", 50), ("p90", 90), ("p95", 95), ("p99", 99))})


@dataclass(frozen=True)
class Capture:
    scope: str
    image_id: str
    camera_id: str
    source_hash: str
    gray: np.ndarray
    mask: np.ndarray
    k: np.ndarray
    intrinsic_source: str
    frame: int | None = None
    # When supplied by the dataset, E is only for the separate calibrated branch and evaluation.
    reference_e: np.ndarray | None = None
    metadata: dict = field(default_factory=dict)

    def __post_init__(self):
        require(re.fullmatch("[0-9a-f]{64}", self.scope) and ID.fullmatch(self.image_id) and ID.fullmatch(self.camera_id) and
                re.fullmatch("[0-9a-f]{64}", self.source_hash), "CAPTURE_IDENTITY")
        require(self.gray.ndim == 2 and self.gray.dtype == np.uint8 and self.gray.size <= 2_000_000
                and self.mask.shape == self.gray.shape and self.mask.dtype == bool and self.mask.any(), "RASTER")
        require(self.k.shape == (3, 3) and np.isfinite(self.k).all() and self.k[0, 0] > 0 and self.k[1, 1] > 0
                and np.array_equal(self.k[2], [0, 0, 1]), "INTRINSICS")
        if self.reference_e is not None:
            e = self.reference_e
            require(e.shape == (3, 4) and np.isfinite(e).all() and np.isclose(np.linalg.det(e[:, :3]), 1)
                    and np.allclose(e[:, :3] @ e[:, :3].T, np.eye(3), atol=1e-8), "CAMERA_POSE")
        for array in (self.gray, self.mask, self.k, self.reference_e):
            if array is not None:
                array.setflags(write=False)

    @property
    def key(self):
        return self.scope, self.image_id, self.camera_id, self.source_hash, self.intrinsic_source

    def quality(self):
        gray = self.gray
        mask = cv2.erode(self.mask.astype("uint8"), np.ones((5, 5), np.uint8)) != 0
        require(mask.sum() >= 100, "INSUFFICIENT_VALID_RASTER")
        pixels = gray[mask]
        sharpness = float(cv2.Laplacian(gray, cv2.CV_32F)[mask].var())
        contrast = float(np.std(pixels))
        edges = float(np.mean(cv2.Canny(gray, 50, 150)[mask] != 0))
        dark, light = float(np.mean(pixels < 10)), float(np.mean(pixels > 245))
        flags = []
        if sharpness < 50:
            flags.append("CHECK_FOCUS")
        if dark > .25 or light > .25:
            flags.append("CHECK_EXPOSURE")
        if contrast < 15 or edges < .02:
            flags.append("LOW_TEXTURE")
        return dict(imageId=self.image_id, cameraId=self.camera_id, frame=self.frame, sourceChecksum=self.source_hash,
                    rasterChecksum=digest(gray.tobytes()), resolution=list(gray.shape[::-1]),
                    validFraction=float(self.mask.mean()), laplacianVariance=sharpness, contrast=contrast,
                    edgeFraction=edges, clippedDark=dark, clippedLight=light, flags=flags, **self.metadata)


def validate_sequence(views):
    require(0 < len(views) <= 32 and len({v.image_id for v in views}) == len(views)
            and len({(v.scope, v.intrinsic_source) for v in views}) == 1, "VIEW_SCOPE")


def inspect_images(views):
    if views:
        validate_sequence(views)
    rows, seen = [], {}
    for view in views:
        row = view.quality()
        key = (*row["resolution"], row["rasterChecksum"])
        row["duplicateOf"] = seen.get(key)
        if key in seen:
            row["flags"].append("EXACT_GRAY_DUPLICATE")
        else:
            seen[key] = row["imageId"]
        rows.append(row)
    return rows


def decode_photo(raw, image_id, scope, lens=None):
    """Limit decode before reading pixels. Intrinsics refer to the oriented and downsampled raster."""
    require(0 < len(raw) <= MAX_BYTES, "PHOTO_BYTES")
    with Image.open(BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as photo:
        require(photo.width * photo.height <= MAX_PIXELS and min(photo.size) >= 64
                and getattr(photo, "n_frames", 1) == 1, "PHOTO_DIMENSIONS")
        orientation = photo.getexif().get(274, 1)
        require(orientation in range(1, 9), "PHOTO_ORIENTATION")
        oriented = ImageOps.exif_transpose(photo).convert("L")
        size = oriented.size
        oriented.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
        # A thin panorama may satisfy the source limit but collapse to a
        # single column in the working raster, invalidating the ORB pyramid.
        require(min(oriented.size) >= 64, "PHOTO_DIMENSIONS")
        gray, mask, k, source, meta = correct(np.asarray(oriented).copy(), size, lens)
        return Capture(scope, image_id, image_id, digest(raw), gray, mask, k, source,
                       metadata={"originalSize": list(photo.size), "orientation": orientation, **meta})


def local_folder(folder):
    folder = folder.absolute()
    require(folder.is_dir() and folder.resolve() == folder and
            not any(p.is_symlink() or p.is_junction() for p in (folder, *folder.parents)), "CAPTURE_ROOT")
    return folder


def photo_path(folder, name):
    require(isinstance(name, str) and re.fullmatch(
        r"[^/\\:*?\"<>|\x00-\x1f]{1,150}\.(?:jpe?g|png|webp)", name, re.I)
        and not re.match(r"^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *[.]", name, re.I), "CAPTURE_ENTRY")
    path = folder / name
    require(not path.is_symlink() and not path.is_junction() and path.resolve().parent == folder, "CAPTURE_PATH")
    return path


def read_capture(folder):
    """Explicit local image collection only, never enumerates a store handoff or follows links."""
    begin = perf_counter()
    folder = local_folder(folder)
    manifest = folder / "capture.json"
    require(folder.is_dir() and not folder.is_symlink() and not folder.is_junction()
            and manifest.is_file() and not manifest.is_symlink() and manifest.stat().st_size <= 65536, "CAPTURE_MANIFEST")
    with manifest.open("rb") as stream:
        data = stream.read(65537)
    require(len(data) <= 65536, "CAPTURE_MANIFEST")
    config, scope = json.loads(data), digest(data)
    require(isinstance(config, dict) and set(config) == {"schemaVersion", "sourceMode", "collectionId", "images"}
            and config.get("schemaVersion") == "shopmap.capture.v1" and config.get("sourceMode") == "real"
            and isinstance(config.get("collectionId"), str)
            and ID.fullmatch(config.get("collectionId", "")) and isinstance(config.get("images"), list)
            and 1 <= len(config["images"]) <= 32, "CAPTURE_SCOPE")
    seen, views, failures = set(), [], []
    lenses = set()
    for spec in config["images"]:
        require(isinstance(spec, dict) and set(spec) in ({"imageId", "file", "sha256"},
                {"imageId", "file", "sha256", "lens"}), "CAPTURE_ENTRY")
        key, name, pin = spec["imageId"], spec["file"], spec["sha256"]
        require(isinstance(key, str) and ID.fullmatch(key) and key not in seen and isinstance(pin, str)
                and re.fullmatch("[0-9a-f]{64}", pin), "CAPTURE_ENTRY")
        lenses.add(spec.get("lens") is not None)
        require(len(lenses) == 1, "MIXED_INTRINSICS")
        seen.add(key)
        path = photo_path(folder, name)
        if not path.is_file() or path.stat().st_size > MAX_BYTES:
            failures.append(dict(imageId=key, error="MISSING_OR_OVERSIZED"))
            continue
        with path.open("rb") as stream:
            raw = stream.read(MAX_BYTES+1)
        require(digest(raw) == pin, "CAPTURE_CHECKSUM")
        try:
            views.append(decode_photo(raw, key, scope, spec.get("lens")))
        except (OSError, ValueError, Image.DecompressionBombError, UnidentifiedImageError, SyntaxError, cv2.error) as exc:
            reason = str(exc) if str(exc) in ("LENS_CONVENTION", "LENS_FINITE", "LENS_DOMAIN", "LENS_VALID_REGION",
                                               "PHOTO_ORIENTATION", "PHOTO_DIMENSIONS") else "CORRUPT_OR_UNSUPPORTED"
            failures.append(dict(imageId=key, error=reason))
    return views, dict(collectionId=config["collectionId"], manifestChecksum=scope, failed=failures,
                       loadMs=1000*(perf_counter()-begin), authorizationStatus="LOCAL_REVIEW_ONLY")
