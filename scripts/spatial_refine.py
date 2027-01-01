"""Run the fixed optical rig optimization study. Retain every disconnected camera."""
from __future__ import annotations

import argparse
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
from packages.shopmap.rig_evaluation import agreement, evaluation_pairs, score, fit
from packages.shopmap.rig_consensus import (STUDY, FOLLOW, CORRECTION, check_protocol, observations, supported_points)
from packages.shopmap.rig_matching import match_rigs
from packages.shopmap.rig_refinement import training_matches, fit_component
from packages.shopmap.rig_pose import estimate, forest
from packages.shopmap.sparse_sfm import camera_record

def fit_edges(first, xy, depths, cfg, parent):
    reports, links = [], []
    for pair, values in xy.items():
        record, link = estimate(first, pair, values, depths, cfg, parent)
        if link:
            links.append(link)
        reports.append(record)
    return reports, links


def geometry(first, poses, points, pins, site, errors):
    version = revision([[first[i].key, first[i].k.tolist(), p.tolist()] for i, p in poses.items()])
    frame = "refinement:"+version
    cameras = [camera_record(first[i], p, errors[i], frame, version, "LOCAL_STEREO_CANDIDATE") for i, p in poses.items()]
    cloud = dict(displayed=len(points), samples=points, columns=["x", "y", "z"])
    scope = dict(datasetId=site.doc["dataset_id"], storeId=site.doc["site_id"], sessionId=site.doc["session_id"])
    body = build_review(scope, None, cloud, cameras, pins, frame, "ASSUMED_SCALE", version)
    body.pop("geometryVersion")
    body["scaleSource"] = "STEREO_DEPTH"
    body["axes"] = "anchor optical +X right +Y down +Z forward"
    body["geometryVersion"] = revision(body)
    return body


def recheck(first, test, inputs, parts, parent):
    rows = score(first, test, inputs, parts, parent)
    return dict(agreement=agreement(rows), scores=rows)


def execute_fit(first, train, cfg, parent, follow, policy, depths):
    stable = stable_medians(train)
    matches = match_rigs(first, stable, cfg)
    fits = [fit(name, first, matches, depths, cfg, parent) for name in ("affine", "planeAndAffine")]
    _, base, inputs = fits[0]
    singletons = {next(iter(m)) for m, _, _ in base if len(m) == 1}
    wider = training_matches(first, stable, {**cfg, **follow["augmentation"]}, only=singletons) if singletons else {}
    wide_reports, extra = fit_edges(first, wider, depths, cfg, parent)
    _, links = fit_edges(first, inputs, depths, cfg, parent)
    # All three methods use a common exclusion mask in each refinement comparison.
    combined = {pair: np.vstack((xy, wider[pair])) if pair in wider else xy for pair, xy in inputs.items()}
    edges = links+extra
    expanded = forest(len(first), edges)
    refined, records = [], []
    settings = {**follow["refinement"], "maxEvaluations": policy["refinement"]["maxEvaluations"]}
    for poses, tree, loops in expanded:
        solution, info = fit_component(first, poses, edges, depths, settings, tree=tree, criteria=cfg, weighted=True)
        checks, samples, errors = supported_points(first, solution, edges, depths, cfg, tree)
        refined.append((solution, tree, loops))
        records.append((info, checks, samples, errors))
    return fits, combined, wide_reports, {"affine": base, "expanded": expanded, "refined": refined}, records


def export_components(first, parts, records, site):
    diagnostics, exports = [], {}
    for n, ((solution, tree, loops), (info, checks, samples, errors)) in enumerate(zip(parts, records, strict=True), 1):
        row = dict(ids=[first[i].camera_id for i in solution], optimizer=info, selectedEdgeTests=checks,
                   pointCount=len(samples), geometry=None)
        if len(solution) >= 2 and samples:
            pins = [site.info["manifest"], *site.metrics["videos"].values(), *site.metrics["calibrationPins"].values()]
            review = geometry(first, solution, samples, pins, site, errors)
            name = "component-"+str(n)
            exports.update({name+"-review.json": encode_json(review), name+".gltf": encode_json(gltf(review)),
                            name+".svg": svg(review)})
            row["geometry"] = {k: review[k] for k in ("coordinateFrame", "geometryVersion", "calibrationVersion",
                                                        "scaleSource", "scaleVerified", "axes", "cameras")}
        diagnostics.append(row)
    return diagnostics, exports


def run(site):
    start, cpu = perf_counter(), process_time()
    p = protocol()
    parent = p["matching"]
    policy = json.loads(CORRECTION.read_bytes())
    cfg, follow, frames = check_protocol(policy, p["scope"])
    cv2.setNumThreads(cfg["threads"])
    cv2.setRNGSeed(cfg["seed"])
    train, held, first, depths = observations(site, frames, cfg, p["calibrated"])
    timing = {"loadAndDepth": perf_counter()-start}
    mark = perf_counter()
    fits, masks, wider, alternatives, records = execute_fit(first, train, cfg, parent, follow, policy, depths)
    components, exports = export_components(first, alternatives["refined"], records, site)
    timing["fitAndExport"] = perf_counter()-mark
    mark = perf_counter()

    def scoring(frame_ids):
        chosen = [v for v in held if v.frame in frame_ids]
        require(len(chosen) == len(first)*len(frame_ids), "FRAME_DENOMINATOR")
        return evaluation_pairs(first, chosen, parent)

    test = scoring(policy["recheck"]["registration"])
    registration = []
    for result, parts, raw in fits:
        for component in result["components"]:
            component.pop("samples", None)
        registration.append({**result, **recheck(first, test, raw, parts, parent)})
    comparisons = {}
    for key, frame_ids in [("refinement", policy["recheck"]["refinement"]), ("additional", policy["additional"])]:
        test = scoring(frame_ids)
        comparisons[key] = {name: recheck(first, test, masks, parts, parent) for name, parts in alternatives.items()}
    timing["evaluation"] = perf_counter()-mark
    files = [Path(__file__).resolve(), FOLLOW, STUDY, PROTOCOL, CORRECTION,
             ROOT/"packages/dataset_manifest/spatial_site.py", ROOT/"packages/dataset_manifest/spatial_outputs.py",
             *[ROOT/("packages/shopmap/"+k+".py") for k in
               ("capture", "multiview", "repeatability", "rig_matching", "rig_pose", "rig_evaluation",
                "rig_refinement", "rig_consensus", "sparse_sfm", "stereo_depth", "review_export")]]
    report = dict(schemaVersion=policy["schemaVersion"], scope=p["scope"], sourceMode="real",
                  status=policy["status"], releaseState="RESEARCH_ONLY", binding="UNBOUND", evidenceStatus="MAP_ONLY",
                  fitFrames=policy["training"], recheck=policy["recheck"], additional=policy["additional"],
                  scaleVerified=False, parentsLF=policy["parentsLF"], inputs={v.image_id: v.source_hash for v in train+held},
                  primaryImages=len(train)+len(held), stereoFitPairs=len(train), auxiliaryDecodedOnly=len(held),
                  code={q.relative_to(ROOT).as_posix(): digest(q.read_bytes().replace(b"\r\n", b"\n")) for q in files},
                  sourceReferences=list(site.metrics["videos"].values()), methods=comparisons, seconds=timing,
                  registration=registration, widerSearch=wider, components=components, physicalError=None,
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
    for k, methods in report["methods"].items():
        print(k, json.dumps({name: row["agreement"] for name, row in methods.items()}))
    print(report["seconds"], report["runtime"])
    for group in report["components"]:
        print(group["ids"], group["optimizer"]["status"], group["pointCount"])
    if not args.no_save:
        exports["site03-consensus.json"] = encode_json(report, pretty=True)
        print(json.dumps(publish(exports)))


if __name__ == "__main__":
    main()
