"""Compare independent local rig graphs on Perceive Site03, session 007. CPU only."""
from __future__ import annotations

import argparse
from dataclasses import replace
import json
import os
from pathlib import Path
import sys
from time import perf_counter, process_time

import cv2
import numpy as np
import psutil
import scipy

from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.dataset_manifest.spatial_site import Site03
from packages.shopmap.capture import ROOT, PROTOCOL, digest, protocol, require
from packages.shopmap.repeatability import stable_medians
from packages.shopmap.rig_evaluation import agreement, evaluation_pairs, fit, score
from packages.shopmap.rig_matching import match_rigs
from packages.shopmap.rig_pose import stereo_support
from packages.shopmap.stereo_depth import measure_depth

STUDY = PROTOCOL.with_name("spatial-site03-rig-study-v1.json")


def run(source, shopmap):
    start, cpu = perf_counter(), process_time()
    study = json.loads(STUDY.read_bytes())
    parent = protocol()
    cfg = study["selection"]
    cv2.setNumThreads(cfg["threads"])
    cv2.setRNGSeed(cfg["seed"])
    site = Site03(source, shopmap)
    views, rigs = site.load(stereo=True, rig_study=True)
    split = study["data"]
    selected = [v for v in views if v.frame in split["fitFrames"]]
    held = [v for v in views if v.frame in split["evaluationOnly"]]
    first = [v for v in selected if v.frame == split["fitFrames"][0]]
    require(len(first) == 6 and len(selected) == 24 and len(held) == 12 and
            not set(v.source_hash for v in held).intersection(v.source_hash for v in selected), "FRAME_SPLIT")
    timing = {"load": perf_counter()-start}
    mark = perf_counter()
    matches = match_rigs(first, stable_medians(selected), cfg)
    timing["matching"] = perf_counter()-mark
    mark = perf_counter()
    lookups = []
    for rig in rigs:
        group = [v for v in selected if v.camera_id == rig.camera_id]
        n = len(group)
        require([v.image_id for v in group] == rig.capture_ids[:n], "TRAIN_DEPTH_ONLY")
        train = replace(rig, capture_ids=rig.capture_ids[:n], pairs=rig.pairs[:n])
        lookups.append(stereo_support(group, measure_depth(train, parent["calibrated"]), cfg))
    timing["depth"] = perf_counter()-mark
    mark = perf_counter()
    fitted = [fit(method, first, matches, lookups, cfg, parent["matching"]) for method in ("affine", "planeAndAffine")]
    timing["pose"] = perf_counter()-mark
    mark = perf_counter()
    test = evaluation_pairs(first, held, parent["matching"])
    methods = []
    for result, parts, raw in fitted:
        result["scores"] = score(first, test, raw, parts, parent["matching"])
        result["comparison"] = agreement(result["scores"])
        methods.append(result)
    timing["evaluation"] = perf_counter()-mark
    files = [Path(__file__).resolve(), STUDY, PROTOCOL, ROOT/"packages/dataset_manifest/spatial_site.py",
             *[ROOT/("packages/shopmap/"+k+".py") for k in
               ("capture", "multiview", "repeatability", "rig_matching", "rig_pose", "rig_evaluation",
                "sparse_sfm", "stereo_depth", "review_export")]]
    return dict(schemaVersion=study["schemaVersion"], scope=parent["scope"], sourceMode="real",
                binding="UNBOUND", status="EXPLORATORY", releaseState="RESEARCH_ONLY", evidenceStatus="MAP_ONLY",
                origin="Fixed poses, privacy-processed stereo. No published translations used to fit inter-rig poses. "
                "The plane variant uses source rotation priors. Absolute scale and physical synchronization unverified.",
                split=split, scaleVerified=False, surveyError=None, inputImages=len(views), sensor1Frames=sum(
                    len(r.pairs) for r in rigs), stereoFits=24, sensor1HeldOutDecodedOnly=12,
                sourceChecksums={v.image_id: v.source_hash for v in views}, videoChecksums=site.metrics["videos"],
                code={p.relative_to(ROOT).as_posix(): digest(p.read_bytes().replace(b"\r\n", b"\n")) for p in files},
                interpretation="A camera in a separate component has no relation to another component. "
                "Only compare the same held-out correspondences. Separated excludes all incident fit inputs, "
                "including rejected outliers. Repeated textures, orientation priors and camera drift limit transfer.",
                methods=methods, seconds=timing,
                runtime=dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__,
                             opencv=cv2.__version__, threads=cv2.getNumThreads(), wallSeconds=perf_counter()-start,
                             cpuSeconds=process_time()-cpu, peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    report = run(args.source, args.shopmap)
    for r in report["methods"]:
        print(r["method"], r["comparison"])
        for row in r["pairs"]:
            print(row["cameras"], row["matches"], row["status"], row.get("selected", "-"))
    print(report["runtime"])
    if not args.no_save:
        print(json.dumps(publish({"site03-rig-study.json": encode_json(report, pretty=True)})))


if __name__ == "__main__":
    main()
