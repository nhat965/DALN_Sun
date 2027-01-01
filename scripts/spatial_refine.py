"""Run the fixed optical rig optimization study. Retain every disconnected camera."""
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
import scipy
import psutil

from packages.dataset_manifest.spatial_site import Site03
from packages.dataset_manifest.spatial_outputs import encode_json, publish
from packages.shopmap.capture import ROOT, PROTOCOL, protocol, digest, require
from packages.shopmap.repeatability import stable_medians
from packages.shopmap.review_export import build_review, gltf, svg, revision
from packages.shopmap.rig_evaluation import agreement, evaluation_pairs, score
from packages.shopmap.rig_refinement import training_matches, diagnostics, fit_component
from packages.shopmap.rig_pose import estimate, forest, stereo_support
from packages.shopmap.sparse_sfm import camera_record
from packages.shopmap.stereo_depth import measure_depth
from scripts.spatial_rig_study import STUDY

FOLLOW = STUDY.with_name("spatial-site03-refinement-v1.json")


def input_groups(site, follow):
    train, held, rigs = [], [], []
    require(follow["train"] == site.select["frames"] and follow["evaluation"] == [12, 478], "FIT_SCOPE")
    for i, spec in enumerate(site.doc["cameras"]):
        views, rig = site._decode(spec, i, True, follow["train"]+follow["evaluation"])
        n = len(follow["train"])
        require([v.frame for v in views] == follow["train"]+follow["evaluation"], "FRAME_SCOPE")
        train.extend(views[:n])
        held.extend(views[n:])
        rigs.append(replace(rig, capture_ids=rig.capture_ids[:n], pairs=rig.pairs[:n]))
    require(len({v.source_hash for v in train+held}) == len(train)+len(held), "DUPLICATE_SAMPLES")
    return train, held, rigs


def fit_edges(first, xy, depths, cfg, parent):
    reports, links = [], []
    for pair, values in xy.items():
        record, link = estimate(first, pair, values, depths, cfg, parent)
        if link:
            links.append(link)
        reports.append(record)
    return reports, links


def geometry(first, poses, points, pins, site):
    version = revision([[first[i].key, first[i].k.tolist(), p.tolist()] for i, p in poses.items()])
    frame = "refinement:"+version
    cameras = [camera_record(first[i], p, [], frame, version, "LOCAL_STEREO_CANDIDATE") for i, p in poses.items()]
    cloud = dict(displayed=len(points), samples=points, columns=["x", "y", "z"])
    scope = dict(datasetId=site.doc["dataset_id"], storeId=site.doc["site_id"], sessionId=site.doc["session_id"])
    body = build_review(scope, None, cloud, cameras, pins, frame, "ASSUMED_SCALE", version)
    body.pop("geometryVersion")
    body["scaleSource"] = "STEREO_DEPTH"
    body["axes"] = "anchor optical +X right +Y down +Z forward"
    body["geometryVersion"] = revision(body)
    return body


def run(site):
    start, cpu = perf_counter(), process_time()
    cfg = json.loads(STUDY.read_bytes())["selection"]
    follow = json.loads(FOLLOW.read_bytes())
    p = protocol()
    parent = p["matching"]
    cv2.setNumThreads(cfg["threads"])
    cv2.setRNGSeed(cfg["seed"])
    train, held, rigs = input_groups(site, follow)
    first = [v for v in train if v.frame == follow["train"][0]]
    stable = stable_medians(train)
    lookups = []
    for rig in rigs:
        rows = [v for v in train if v.camera_id == rig.camera_id]
        lookups.append(stereo_support(rows, measure_depth(rig, p["calibrated"]), cfg))
    timing = {"loadAndDepth": perf_counter()-start}
    mark = perf_counter()
    train_xy = training_matches(first, stable, cfg)
    reports, links = fit_edges(first, train_xy, lookups, cfg, parent)
    base = forest(len(first), links)
    timing["fit"] = perf_counter()-mark
    mark = perf_counter()
    singletons = {next(iter(m)) for m, _, _ in base if len(m) == 1}
    wider = training_matches(first, stable, {**cfg, **follow["augmentation"]}, only=singletons) if singletons else {}
    additional, extra = fit_edges(first, wider, lookups, cfg, parent)
    timing["wideBaseline"] = perf_counter()-mark
    mark = perf_counter()
    # Exclude all original and all augmentation inputs, uniformly across the three comparisons.
    for key, values in wider.items():
        train_xy[key] = np.vstack((train_xy[key], values))
    edges = links+extra
    groups = forest(len(first), edges)
    refined, diagnostics_log, exports = [], [], {}
    for poses, tree, loops in groups:
        solution, info = fit_component(first, poses, edges, lookups, follow["refinement"])
        refined.append((solution, tree, loops))
        before, _ = diagnostics(first, poses, edges, parent)
        after, samples = diagnostics(first, solution, edges, parent)
        row = dict(ids=[first[i].camera_id for i in poses], before=before, after=after, optimizer=info,
                   pointCount=len(samples), geometry=None)
        if len(poses) >= 2 and samples:
            review = geometry(first, solution, samples, [site.info["manifest"], *site.metrics["videos"].values()], site)
            name = "component-"+str(len(refined))
            exports.update({name+"-review.json": encode_json(review), name+".gltf": encode_json(gltf(review)),
                            name+".svg": svg(review)})
            row["geometry"] = {k: review[k] for k in ("coordinateFrame", "geometryVersion", "calibrationVersion",
                                                        "scaleSource", "scaleVerified", "axes", "cameras")}
        diagnostics_log.append(row)
    timing["optimize"] = perf_counter()-mark
    mark = perf_counter()
    evaluation = evaluation_pairs(first, held, parent)
    comparisons = {}
    for name, parts in [("affine", base), ("expanded", groups), ("refined", refined)]:
        rows = score(first, evaluation, train_xy, parts, parent)
        comparisons[name] = dict(agreement=agreement(rows), scores=rows)
    timing["evaluate"] = perf_counter()-mark
    files = [Path(__file__).resolve(), FOLLOW, STUDY, PROTOCOL, ROOT/"packages/dataset_manifest/spatial_site.py",
             *[ROOT/("packages/shopmap/"+k+".py") for k in
               ("capture", "multiview", "repeatability", "rig_matching", "rig_pose", "rig_evaluation",
                "rig_refinement", "sparse_sfm", "stereo_depth", "review_export")]]
    report = dict(schemaVersion=follow["schemaVersion"], scope=p["scope"], sourceMode="real",
                  status="EXPLORATORY", releaseState="RESEARCH_ONLY", binding="UNBOUND", evidenceStatus="MAP_ONLY",
                  fitFrames=follow["train"], evaluationFrames=follow["evaluation"], scaleVerified=False,
                  parent=follow["parent"], inputs={v.image_id: v.source_hash for v in train+held},
                  primaryImages=len(train)+len(held), stereoFitPairs=len(train), auxiliaryDecodedOnly=len(held),
                  code={q.relative_to(ROOT).as_posix(): digest(q.read_bytes().replace(b"\r\n", b"\n")) for q in files},
                  sourceReferences=list(site.metrics["videos"].values()), methods=comparisons, seconds=timing,
                  fitEdges=[dict(cameras=r["cameras"], matches=r["matches"], selected=r.get("selected")) for r in reports],
                  widerSearch=additional, components=diagnostics_log, physicalError=None,
                  artifacts={k: dict(sha256=digest(v), bytes=len(v)) for k, v in exports.items()},
                  limits=["REPEATED_TEXTURE", "LOCAL_OPTICAL_FRAME", "NO_SURVEY", "NO_INVENTORY_LINK", "NO_PHYSICAL_SYNC"],
                  runtime=dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__,
                               opencv=cv2.__version__, threads=cv2.getNumThreads(), wallSeconds=perf_counter()-start,
                               cpuSeconds=process_time()-cpu, peakRSS=getattr(psutil.Process().memory_info(), "peak_wset", None)))
    return report, exports


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(os.getenv("SMARTSTORE_STORAGE_WORKSPACE", ROOT)))
    parser.add_argument("--shopmap", type=Path, default=Path(os.getenv("SMARTSTORE_SHOPMAP_ROOT", "D:/ShopMap")))
    parser.add_argument("--no-save", action="store_true")
    args = parser.parse_args()
    report, exports = run(Site03(args.source, args.shopmap))
    print(json.dumps({k: v["agreement"] for k, v in report["methods"].items()}))
    print(report["seconds"], report["runtime"])
    for group in report["components"]:
        print(group["ids"], group["optimizer"])
    if not args.no_save:
        exports["site03-refinement.json"] = encode_json(report, pretty=True)
        print(json.dumps(publish(exports)))


if __name__ == "__main__":
    main()
