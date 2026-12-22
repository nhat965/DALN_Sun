"""M23 · So độ nhạy của kệ khi cùng đám mây bị mất điểm. Chỉ kiểm ngoại tuyến."""
from argparse import ArgumentParser
from datetime import datetime, timezone
import json
from pathlib import Path

import numpy as np

from scripts import shopmap_reference_study as ref, shopmap_frame_study as named
from packages.shopmap import grid_orientation as grid

M17 = "4f70c708311377d16c89d2bb830ca0091bd730f084b4effac99e8042560c57e1"
M21 = "18bb2b7823cb272fc0a5edbe22c073ba38e9a6d9ccd9fe6569a9c470ef64990c"
SIZES = (90, 75, 50)
KINDS = ("points", "blocks")
SEEDS = 32
driver = ref.base.driver


def partition(xyz, src, step):
    """Một khối trên sàn, một nguồn. Cùng XY chia sẻ mặt nạ cho mọi cao độ."""
    if (xyz.ndim != 2 or xyz.shape != (len(src),3) or src.shape != (len(xyz),)
            or not np.isfinite(xyz).all() or not np.isfinite(step) or step <= 0
            or src.dtype.kind not in "iu" or not len(src) or src.min() < 0):
        raise ValueError("Sai đầu vào lưới")
    flat = np.floor(xyz[:,:2]/(4*step)).astype(np.int64)
    x, y = (flat-flat.min(axis=0)).T
    packed = (src.astype(np.int64)*(int(y.max())+1)+y)*(int(x.max())+1)+x
    return np.unique(packed, return_inverse=True)[1].reshape(-1)


def masks(kind, seed, blocks):
    if kind not in KINDS or type(seed) is not int or not 0 <= seed < SEEDS:
        raise ValueError("Sai loại nhiễu hoặc hạt giống")
    rng = np.random.Generator(np.random.PCG64([seed, KINDS.index(kind)]))
    values = rng.random(len(blocks)) if kind == "points" else rng.random(int(blocks.max())+1)[blocks]
    for target in SIZES:
        yield target, values < target/100


def collect(rec, scene, cloud, scope):
    cameras = scene["cameras"]
    width, depth, step = scene["width"], scene["depth"], scene["quality"]["grid_m"]
    basis = ref.trial.freeze(scope,width,depth,step,cameras,bound=.01)
    if basis is None:
        raise ValueError("Hệ quy chiếu mơ hồ")
    names = {c["id"] for c in cameras}

    def extract(data):
        result = {}
        for mode in ("origin","canonical","centroid"):
            try:
                if mode == "origin":
                    objects = rec.extract_objects(*data, width, depth, step)[0]
                elif mode == "canonical":
                    objects = named.module.extract(data,width,depth,step,cameras,rec.extract_objects,enabled=True)
                else:
                    objects = ref.trial.extract(basis, scope, cameras, data, rec.extract_objects, enabled=True)
            except ValueError as exc:
                if not str(exc).startswith(grid.metric._NO_OBJECTS):
                    raise
                objects = []
            result[mode] = grid.metric._describe(objects, names, width, depth)
        return result

    control = extract(cloud)
    return control, extract


def study(shopmap, parent, until):
    rec, info, scene, cloud = driver.verified(shopmap)
    meta = driver.metadata(info, scene)
    scope = meta["site"], meta["frameId"], meta["sceneCalibration"]
    if driver.adapter.sha(parent) != M17:
        raise ValueError("Khác M17")
    prev = json.loads(parent.read_bytes())
    if any(prev[k]!=meta[k] for k in ("site","frameId","sceneCalibration","grid","revision")):
        raise ValueError("Khác hiệu chuẩn hoặc phiên bản")
    original, extract = collect(rec, scene, cloud, scope)
    baseline = prev["results"][0]
    if baseline["omitted"]:
        raise ValueError("Thiếu đầy đủ nguồn đối chứng")
    for mode in ("origin", "canonical"):
        boxes = original[mode]
        clean = [{k:v for k,v in obj.items() if k not in ("areaM2","viewCount")} for obj in boxes.values()]
        if clean != baseline["boxes"][mode]:
            raise ValueError("Đối chứng khác M17 "+mode)
    reference = parent.with_name("M21-audit.json")
    if driver.adapter.sha(reference) != M21:
        raise ValueError("Khác M21")
    previous = json.loads(reference.read_bytes())
    ref_full = previous["results"]["folds"][0]
    w, h, cams = scene["width"], scene["depth"], scene["cameras"]
    axes = ref.trial.model.choose(w,h,cams,bound=previous["bound"])
    oracle = ref.base.extract(cloud,cams,w,h,meta["grid"],axes,rec.extract_objects)
    if (any(previous[k]!=meta[k] for k in ("site","frameId","sceneCalibration","grid","revision"))
            or ref_full["removed"] or not ref_full["verified"] or oracle != original["centroid"]
            or len(oracle)!=ref_full["objects"] or len(grid.shelves(oracle))!=ref_full["shelves"]):
        raise ValueError("Khác hệ quy chiếu của M21")
    blocks = partition(cloud[0], cloud[2], meta["grid"])
    reports = []
    for seed in range(SEEDS):
        for kind in KINDS:
            for percentage, mask in masks(kind, seed, blocks):
                if datetime.now(timezone.utc) >= until:
                    raise TimeoutError("Hết giờ M23")
                data = tuple(v[mask] for v in cloud)
                now = extract(data)
                scores = {}
                for mode, items in now.items():
                    scores[mode] = dict(objects=grid.compare(original[mode], items),
                        shelves=grid.compare(grid.shelves(original[mode]), grid.shelves(items)),
                        sameBase=grid.compare(grid.shelves(original["origin"]), grid.shelves(items)))
                reports.append(dict(seed=seed, family=kind, percent=percentage,
                                    remaining=int(mask.sum()), scores=scores))
        print(seed+1, len(reports), flush=True)
    return dict(meta, experiment="M23b", parent=M17, centroid=M21, intervention="synthetic", cases=reports,
        controlPoints=len(blocks), blockCount=int(blocks.max())+1, seeds=SEEDS, numpy=np.__version__,
        scripts={Path(s).name:driver.adapter.sha(s) for s in
                 (__file__,named.module.__file__,ref.base.__file__,ref.trial.__file__,ref.trial.model.__file__,grid.__file__,grid.metric.__file__)})


if __name__ == "__main__":
    p = ArgumentParser(description=__doc__)
    p.add_argument("shopmap", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("target", type=Path)
    p.add_argument("--until", required=True, type=datetime.fromisoformat)
    args = p.parse_args()
    if (not args.until.tzinfo or args.target.exists()
            or args.target.resolve().is_relative_to(args.shopmap.resolve())):
        p.error("Sai thời gian hoặc thư mục đích")
    result = study(args.shopmap, args.parent, args.until)
    with args.target.open("x", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, allow_nan=False, indent=2)
    print(driver.adapter.sha(args.target))
