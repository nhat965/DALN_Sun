"""Đo lại mặt sàn trên cache Crop có phiên bản. Chỉ phục vụ kiểm định hình học."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
from time import perf_counter

import numpy as np
from scipy.spatial.distance import pdist

from packages.shopmap import floor_fit

ROOT = Path(__file__).resolve().parents[1]
PINS = {
    "ShopMap-Source/shopmap/__init__.py": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "ShopMap-Source/shopmap/reconstruct.py": "719104bda23a42a09b1001d5d49d8fc937d037030c90c47765cc31c0c6afb96e",
    "Site03/Crop/predictions-VGGT.npz": "19db1a66d4ac0779a5f44bcabd319755cadae8b6677f41a6de4cb55365c32e89",
    "Site03/Crop/segment.json": "5b6596c4365d87e4e90903a909388f90d297829b595d8d700f22de937891338e",
    "Site03/Crop/segment.npz": "507d3be7306dce9af358f9641b21a357ed206fc8fd7e16d60e90235924b7a3f9",
    "Site03/input.json": "f0b3df80b44c095b09e95175178077585c8faeaa2e0546ea34e746c3c945e888",
    "Site03/Crop/VGGT-Height/scene.json": "e4fd4fd36287333bc0871db308a25234d627a00d78f9a15679173721f14bfe61",
    "Site03/Crop/VGGT-Height/support.npz": "4d8c1e4e9ce1455720f41f9c948d7c889b48bfc344220bcfcaa51ce9f4c88410",
}


def sha(path):
    with Path(path).open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def load_site(root):
    """Adapter riêng của Site03. Không suy ra liên kết nguồn từ số thứ tự camera."""
    from PIL import Image
    root = Path(root).resolve()
    for rel, pin in PINS.items():
        require(sha(root/rel) == pin, "Sai phiên bản " + rel)
    src = root/"ShopMap-Source"
    sys.path.insert(0, str(src))
    try:
        from shopmap import reconstruct as rec
    finally:
        sys.path.pop(0)
    require(Path(rec.__file__).resolve() == src/"shopmap/reconstruct.py", "Nạp nhầm ShopMap")
    site = root/"Site03"
    info = json.loads((site/"input.json").read_bytes())
    manifest = ROOT/"datasets/manifests/perceive-site03-scenario007.json"
    require(info["manifest"] == sha(manifest) and not info["physicalSyncVerified"], "Sai nguồn")
    doc = json.loads(manifest.read_bytes())
    dataset = ROOT/doc["root"]
    require(info["sceneCalibration"] == sha(dataset/doc["scene_calibration_file"]), "Sai hiệu chuẩn")
    views = json.loads((site/"Crop/segment.json").read_bytes())["views"]
    for record, camera, view in zip(doc["cameras"], info["views"], views, strict=True):
        require(record["id"] == camera["source"] and camera["id"] == view["id"]
                and record["sha256"] == camera["sha256"]
                and sha(dataset/record["calibration"]) == camera["calibration"]
                and set(view["files"]) == set(camera["images"]), "Sai liên kết camera")
        for name, pin in camera["images"].items():
            original = site/"Inputs"/name
            require(sha(original) == pin, "Sai ảnh nguồn")
            with Image.open(original) as image, Image.open(site/"Crop/Inputs"/name) as cropped:
                require(np.array_equal(image.crop((56, 50, 584, 430)), cropped), "Sai crop")
    with np.load(site/"Crop/predictions-VGGT.npz", allow_pickle=False) as data:
        raw = dict(data)
    with np.load(site/"Crop/segment.npz", allow_pickle=False) as seg:
        require(all(np.array_equal(raw[k], seg[k]) for k in ("A", "labels")), "Sai phép biến đổi")
    require(raw["labels"].shape == raw["z"].shape == raw["confidence"].shape == (len(views),378,518),
            "Sai raster")
    return rec, info, views, raw


def audit(rec, info, raw):
    pts, labels, cams, centers = rec.unproject(raw["z"], raw["K"], raw["E"],
                                              raw["labels"], raw["confidence"])
    floor = np.isin(labels, rec.FLOOR)
    p, v = pts[floor], cams[floor]
    ids = [c["id"] for c in info["views"]]
    calibrated = np.asarray([c["xyz"] for c in info["views"]])
    height = info["heightMedian"]
    result = {}
    for method in ("baseline", "huber", "balanced"):
        start = perf_counter()
        plane = floor_fit.fit(p, v, centers, rec.plane, method=method)
        ratio = height/np.median(plane.heights)
        camera_error = pdist(centers)*ratio-pdist(calibrated)
        full = floor_fit.residuals(p, plane, height)
        groups, held = {}, {}
        for i, key in enumerate(ids):
            test = v == i
            groups[key] = floor_fit.residuals(p[test], plane, height)
            if not test.any():
                held[key] = None
                continue
            # Loại camera khỏi cả tập điểm lẫn tâm dùng khi khớp mặt sàn.
            # Dự đoán VGGT vẫn là suy luận chung từ mọi ảnh.
            train = ~test
            source = v[train] - (v[train] > i)
            try:
                other = floor_fit.fit(p[train], source, np.delete(centers,i,axis=0),
                                      rec.plane, method=method)
                scale = float(np.median(calibrated[np.arange(len(ids)) != i,2]))
                held[key] = floor_fit.residuals(p[test], other, scale)
            except ValueError as exc:
                held[key] = dict(failed=str(exc))
        valid = [r for r in held.values() if r and "failed" not in r]
        result[method] = dict(full=full, cameras=groups, leaveOneOut=held, validFolds=len(valid),
            meanHeldCoverage=float(np.mean([r["fraction"] for r in valid])) if valid else None,
            meanHeldMedian=float(np.mean([r["median"] for r in valid])) if valid else None,
            cameraPairRMSE=float(np.mean(camera_error**2)**.5), medianScale=float(ratio),
            initialFraction=plane.initial_fraction, seconds=perf_counter()-start)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shopmap", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    rec, info, views, raw = load_site(args.shopmap)
    result = audit(rec, info, raw)
    report = dict(provenance="reconstructed", source="real", status="MAP_ONLY",
                  physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False,
                  inputs=PINS, seed=7, driver=sha(__file__), module=sha(floor_fit.__file__),
                  results=result)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, allow_nan=False, indent=2)
    for name, data in result.items():
        print(name, data["full"], data["meanHeldCoverage"], data["meanHeldMedian"],
              data["cameraPairRMSE"], data["validFolds"])


if __name__ == "__main__":
    main()
