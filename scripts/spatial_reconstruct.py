"""Run a pinned Site03 study or review a bounded, explicitly selected local image manifest."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from time import perf_counter, process_time
import sys

import cv2
import numpy as np
from PIL import __version__ as pillow
import psutil
import scipy

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.shopmap.capture import ROOT, PROTOCOL, digest, protocol, read_capture
from packages.shopmap.affine_sfm import settings
from packages.shopmap.experiment import evaluate_site, capture_report
from packages.shopmap.review_export import svg, gltf


def run(args):
    start, cpu = perf_counter(), process_time()
    cfg = protocol()
    cv2.setNumThreads(cfg["selection"]["threads"])
    payloads = {}
    if args.capture is not None or args.example:
        if args.example:
            from packages.dataset_manifest.spatial_stills import photo_example
            views, intake = photo_example(args.source, args.shopmap, args.example == "site03-k")
        else:
            views, intake = read_capture(args.capture)
        result, trace, review = capture_report(views, cfg, intake, affine=settings() if args.affine else None)
        name = "capture"
        print(json.dumps(dict(status=result["status"], images=len(views), invalid=len(intake["failed"]),
                              advice=result["advice"]), ensure_ascii=False))
    else:
        from packages.dataset_manifest.spatial_site import Site03
        site = Site03(args.source, args.shopmap)
        result, registration, quality, trace, review, maps = evaluate_site(site, cfg)
        payloads["camera-registration.json"] = encode_json(registration, pretty=True)
        payloads["geometry-quality.json"] = encode_json(quality, pretty=True)
        if maps:
            payloads["cached-maps.json"] = encode_json(maps)
        name = "site03"
        print(json.dumps(dict(images=len(result["inputQuality"]), stereoGraphCameras=result["stereoGraphCameras"],
                              coverage=registration["stereoCoverage"]["allFrames"])))
    if review:
        payloads[name+"-review.json"] = encode_json(review)
        payloads[name+".svg"] = svg(review)
        payloads[name+".gltf"] = encode_json(gltf(review))
    payloads[name+"-diagnostics.json"] = encode_json(trace)
    memory = psutil.Process().memory_info()
    result["runtime"] = dict(python=sys.version.split()[0], opencv=cv2.__version__, numpy=np.__version__,
                             scipy=scipy.__version__, pillow=pillow, psutil=psutil.__version__,
                             wallSeconds=perf_counter()-start, cpuSeconds=process_time()-cpu,
                             peakRSS=getattr(memory, "peak_wset", None), rss=memory.rss,
                             gpu=None, parallelism=cv2.getNumThreads())
    result["code"] = {str(p.relative_to(ROOT).as_posix()): digest(p.read_bytes().replace(b"\r\n", b"\n"))
                      for p in [Path(__file__).resolve(), PROTOCOL,
                                PROTOCOL.with_name("spatial-site03-followup-v1.json"),
                                PROTOCOL.with_name("spatial-site03-image-only-v1.json"),
                                ROOT / "packages/dataset_manifest/spatial_site.py",
                                ROOT / "packages/dataset_manifest/spatial_stills.py",
                                ROOT / "packages/dataset_manifest/spatial_outputs.py",
                                *[ROOT / ("packages/shopmap/"+k+".py") for k in
                                  ("capture", "photo_lens", "coverage", "experiment", "multiview", "repeatability", "review_export",
                                   "affine_sfm", "rig_matching", "sparse_sfm", "stereo_depth", "stereo_graph")]]}
    result["artifacts"] = {k: dict(sha256=digest(data), bytes=len(data)) for k, data in payloads.items()}
    payloads[name+"-results.json"] = encode_json(result, pretty=True)
    if not args.no_save:
        print(json.dumps(dict(artifacts=publish(payloads))))
    print(json.dumps(result["runtime"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    collection = parser.add_mutually_exclusive_group()
    collection.add_argument("--capture", type=Path, help="Folder containing capture.json for image-only offline review.")
    collection.add_argument("--example", choices=("site03", "site03-k"), help="Six images, estimated or supplied K.")
    parser.add_argument("--affine", action="store_true", help="Also try multi-seed affine RootSIFT on up to 20 images.")
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true", help="Measure in memory without writing research artifacts.")
    args = parser.parse_args()
    if args.affine and not (args.capture or args.example):
        parser.error("--affine requires --capture or --example")
    run(args)


if __name__ == "__main__":
    main()
