"""Phiếu kiểm tra tại máy, chỉ biên ảnh đã giảm chi tiết và mã dự đoán. Không xuất RGB."""
import argparse
from pathlib import Path
from zlib import crc32

from scripts.core2 import runtime, source
runtime.bootstrap()
import cv2
import numpy as np
from scripts import g04_duel_video as review


def label(img, text, position, ink):
    for color, width in [((15, 19, 23), 3), (ink, 1)]:
        cv2.putText(img, text, position, cv2.FONT_HERSHEY_SIMPLEX, .47, color, width, cv2.LINE_AA)


def contour(image, detections, names, cam):
    if image.shape != (360, 640):
        raise ValueError("Khác độ phân giải A01")
    reduced = cv2.resize(image, (160, 90), interpolation=cv2.INTER_AREA)
    smoothed = cv2.GaussianBlur(reduced, (3, 3), .9)
    gradient = cv2.magnitude(cv2.Sobel(smoothed, cv2.CV_32F, 1, 0), cv2.Sobel(smoothed, cv2.CV_32F, 0, 1))
    grey = cv2.resize(np.minimum(140, gradient*.72).astype(np.uint8), (640, 360))
    panel = np.stack((grey+26, grey+21, grey+17), axis=2)
    for item in detections:
        if item["camera"] != cam:
            continue
        local = item["local"]
        global_id = names.get((cam, local), "-")
        x, y, X, Y = [int(round(v)) for v in item["box"]]
        if global_id == "-":
            color = (160, 160, 160)
        else:
            hue = crc32(global_id.encode()) % 180
            color = tuple(map(int, cv2.cvtColor(np.uint8([[[hue, 135, 255]]]), cv2.COLOR_HSV2BGR)[0, 0]))
        label(panel, f"{local}/{global_id}", (max(1, min(x, 535)), max(15, y-4)), color)
        cv2.rectangle(panel, (x, y), (X, Y), color, 1)
        cv2.circle(panel, ((x+X)//2, Y), 3, color, -1)
    label(panel, "C"+str(cam), (4, 346), (221, 251, 234))
    return panel


def run(a01, prev, pin, arm, key, ticks, out):
    cv2.setNumThreads(1)
    seal = runtime.verify(prev/"seal.json", pin)
    if (seal["config"]["trace"] != source.TRACE or seal["config"]["release"] is not False
            or arm not in seal["config"]["modes"] or not arm.replace("_", "").isalnum()
            or len(ticks) != len(set(ticks)) or not 1 <= len(ticks) <= 12 or key not in source.RECORDS):
        raise ValueError("Sai phạm vi")
    index = source.index(a01)[key]
    meta = index["meta"]
    if any(t < meta["start"] or t >= meta["stop"] for t in ticks):
        raise ValueError("Ngoài khoảng phát lại")
    record = seal["index"][key]
    if record["input"] != index["trace"] or record["meta"] != meta:
        raise ValueError("Lệch camera hoặc phiên")
    rows = runtime.verify(prev/key/(arm+".json"), record["files"][arm]["prediction"])
    import gzip
    import json
    with gzip.open(a01/key/"source.jsonl.gz", "rt", encoding="utf8") as f:
        data = {row["frame"]: row["observations"] for row in map(json.loads, f) if row["frame"] in ticks}
    name, count, asset = review.source(key)
    out.mkdir(exist_ok=False)
    files = {}
    with review.q.indexed(review.q.ROOT, asset, name, "rgb") as (archive, idx):
        if review.q.grid(idx, review.q.CAMS) != (review.q.CAMS, count) or meta["stop"] > count:
            raise ValueError("Lưới ảnh không khớp")
        for tick in ticks:
            assigned = {tuple(z): p["id"] for p in rows[tick-meta["start"]] for z in p["sources"]}
            if not assigned.keys() <= {(o["camera"], o["local"]) for o in data[tick]}:
                raise ValueError("Mất nguồn dự đoán")
            panels = []
            for c in review.q.CAMS:
                image = cv2.imdecode(np.frombuffer(archive.read(idx[tick, c]), np.uint8), cv2.IMREAD_GRAYSCALE)
                panels.append(contour(image, data[tick], assigned, c))
            canvas = np.vstack([np.hstack(panels[i:i+3]) for i in range(0, len(panels), 3)])
            label(canvas, f"{key}   t={tick}   {arm}   Local ID / Global ID   |   -  chua ghep",
                  (8, 25), (244, 249, 250))
            dst = out/f"{tick}.png"
            ok, buf = cv2.imencode(".png", canvas)
            if not ok:
                raise IOError("Không xuất được phiếu")
            with dst.open("xb") as f:
                f.write(buf.tobytes())
            files[dst.name] = runtime.pin(dst)
            print(key, tick, len(assigned), len(data[tick]), flush=True)
    print(runtime.write(out/"seal.json", dict(pin=pin, arm=arm, key=key, images=files, input=asset.pin.sha256,
                                              script=runtime.pin(Path(__file__)), asset="real", release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("prev", type=Path)
    p.add_argument("pin")
    p.add_argument("arm")
    p.add_argument("key", choices=source.RECORDS)
    p.add_argument("out", type=Path)
    p.add_argument("ticks", nargs="+", type=int)
    args = p.parse_args()
    run(args.a01, args.prev, args.pin, args.arm, args.key, args.ticks, args.out)
