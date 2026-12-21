"""Đối chứng M03. Không dùng dự đoán hay hiệu chuẩn của cửa hàng khác."""
import argparse
import json
from pathlib import Path

import numpy as np

from packages.shopmap import view_consistency
from scripts.shopmap_floor_audit import load_site, require, sha, PINS

STEREO = "2041c04d023743081aaeb6b37da6d220fb29d85a69b88cf125c6bbaa6cc1799a"


def remap_stereo(stereo, transforms, shape, crop):
    """Quay lại pixel của ảnh pinhole đã khử méo. Dùng lân cận gần nhất."""
    n, h, w = shape
    x0, y0, width, height = crop
    require(stereo.ndim == 3 and len(stereo) == n and np.shape(transforms) == (n, 3, 3)
            and x0 >= 0 and y0 >= 0 and min(width,height) > 0
            and width+x0 <= stereo.shape[2] and height+y0 <= stereo.shape[1], "Miền cắt sai")
    y,x = np.indices((h,w))
    pixels = np.stack((x,y,np.ones_like(x))).reshape(3,-1)
    result = np.zeros(shape, dtype=float)
    for i, a in enumerate(transforms):
        src = np.linalg.solve(a, pixels)
        require(np.isfinite(src).all() and np.all(src[2] > 0), "Raster ngoài miền")
        u,v = np.rint(src[:2]/src[2]).astype(int)
        valid = (u >= 0) & (v >= 0) & (u < width) & (v < height)
        result[i].flat[np.nonzero(valid)[0]] = stereo[i, v[valid]+y0, u[valid]+x0]
    return result


def scale_split(raw, target, side=32):
    z, codes = raw["z"], raw["labels"]
    require(target.shape == codes.shape == z.shape and type(side) is int and side > 0, "Miền độ sâu")
    valid = (np.isfinite(target) & (target > 0) & np.isfinite(z) & (z > 0)
             & (codes != 12) & (codes != 255))
    y,x = np.indices(z.shape[1:])
    train = ((x//side+y//side) % 2) == 0
    return valid & train, valid & ~train


def ratios(z, target, mask):
    require(mask.dtype == np.bool_ and z.shape == mask.shape == target.shape, "Sai mặt nạ")
    require(np.all(mask.sum((1,2)) >= 180), "Thiếu mẫu tỷ lệ ở một hoặc nhiều góc")
    result = np.asarray([np.median(b[m]/a[m]) for a,b,m in zip(z,target,mask,strict=True)])
    require(np.isfinite(result).all() and (result > 0).all(), "Tỷ lệ không hợp lệ")
    return result


def errors(z, target, mask):
    if not mask.any():
        return None
    rel = np.abs(z[mask]/target[mask]-1)
    return dict(n=len(rel), median=float(np.median(rel)), p95=float(np.percentile(rel,95)))


def alternatives(raw, known, target, nominal):
    train, test = scale_split(raw,target)
    fitted = ratios(raw["z"],target,train)
    original = dict(raw, z=raw["z"].astype(float)*nominal,
                    E=np.concatenate([raw["E"][:,:,:3],raw["E"][:,:,3:4]*nominal],axis=2))
    global_ratio = np.full(len(fitted),np.median(fitted))
    for name, scale, calibration in (("original", None, None), ("known", None, known),
                                     ("shared",global_ratio,known), ("per_view",fitted,known)):
        data = dict(original)
        if calibration is not None:
            data.update(calibration)
        if scale is not None:
            data["z"] = raw["z"] * scale[:,None,None]
        yield name, data, test, train.sum((1,2)).tolist()


def audit(root):
    rec, info, views, raw = load_site(root)
    path = root/"Site03/stereo.npz"
    require(sha(path) == STEREO, "Stereo khác revision")
    with np.load(path, allow_pickle=False) as stereo:
        z = remap_stereo(stereo["z"],raw["A"],raw["z"].shape,(56,50,528,380))
        k = stereo["K"]
        extrinsics = stereo["E"]
    require(np.allclose(k,[[360,0,319.5],[0,360,239.5],[0,0,1]]), "K không khớp")
    for e,c in zip(extrinsics,info["views"],strict=True):
        require(np.allclose(e[:,:3].T,c["R"]) and np.allclose(-e[:,:3].T@e[:,3],c["xyz"]),
                "Camera không khớp")
    known = dict(K=raw["A"]@np.array([[1,0,-56],[0,1,-50],[0,0,1.]])@k, E=extrinsics)
    pts,labels,v,c = rec.unproject(raw["z"], raw["K"], raw["E"], raw["labels"],raw["confidence"])
    nominal = info["heightMedian"]/np.median(rec.plane(pts,labels,v,c)[2])
    del pts, labels, v, c
    result, variants = {}, {}
    for name,data,test,train_counts in alternatives(raw,known,z,nominal):
        variants[name] = data
        consistent = view_consistency.compare_views(data, enabled=True)
        row = dict(held=errors(data["z"],z,test), trainSupport=train_counts,
                   heldByCamera={vm["id"]:errors(data["z"][i],z[i],test[i])
                                 for i,vm in enumerate(views)}, consistency=consistent)
        try:
            scene,_,_ = rec.reconstruct(raw if name == "original" else data,views,info["heightMedian"])
            row.update(floorSample=scene["quality"]["floor_inlier_fraction"],
                       connected=scene["quality"]["connected"], objects=len(scene["objects"]),
                       single=scene["quality"]["single_view_objects"])
        except ValueError as exc:
            row["failure"] = str(exc)
        result[name] = row
    common = view_consistency.common_support(variants, enabled=True)
    for name, evidence in common.items():
        result[name]["commonSupport"] = evidence
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("shopmap", type=Path)
    cli.add_argument("out", type=Path)
    args=cli.parse_args()
    results=audit(args.shopmap)
    report=dict(inputs=PINS, stereo=STEREO, driver=sha(__file__), camera=sha(view_consistency.__file__),
                adapter=sha(Path(__file__).with_name("shopmap_floor_audit.py")),
                source="real",provenance="reconstructed",status="MAP_ONLY",
                physicalAccuracy=None, physicalSyncVerified=False, scaleVerified=False, results=results)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(report,f,ensure_ascii=False,allow_nan=False,indent=2)
    for key, value in results.items():
        print(key,value["held"],value["consistency"]["aggregate"],value.get("floorSample"),
              value.get("connected"),value.get("objects"),value.get("failure"))


if __name__ == "__main__":
    main()
