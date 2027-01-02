"""Revision and scale checks for the isolated Site03 optical camera graph."""
from __future__ import annotations

from dataclasses import replace
import json
from pathlib import Path

import numpy as np

from .capture import ROOT, PROTOCOL, digest, require
from .rig_pose import assess_pose, depth_consensus, homogeneous, relative, stereo_support
from .stereo_depth import measure_depth

CORRECTION = PROTOCOL.with_name("spatial-site03-consensus-v1.json")
STUDY = PROTOCOL.with_name("spatial-site03-rig-study-v1.json")
FOLLOW = STUDY.with_name("spatial-site03-refinement-v1.json")
REPORTS = ROOT/"reports/tasks/spatial_intelligence_digital_twin_v1"


def check_protocol(cfg, scope, *, reports: Path = REPORTS):
    study, follow = (json.loads(p.read_bytes()) for p in [STUDY, FOLLOW])
    base = {}
    for name in ("rig_registration", "rig_refinement"):
        data = (reports/(name+".json")).read_bytes().replace(b"\r\n", b"\n")
        require(digest(data) == cfg["parentsLF"][name], "RIG_STUDY_VERSION")
        record = json.loads(data)
        require(record["scope"] == scope and record["binding"] == "UNBOUND" and
                record["evidenceStatus"] == "MAP_ONLY", "RIG_STUDY_SCOPE")
        base[name] = record
    # The study's full, immutable local output also contains point samples omitted in Git.
    require(base["rig_registration"]["artifact"]["sha256"] ==
            base["rig_refinement"]["parent"] == follow["parent"], "RIG_STUDY_ANCESTRY")
    require(study["data"]["fitFrames"] == cfg["training"] == follow["train"] and
            study["data"]["evaluationOnly"] == cfg["recheck"]["registration"] and
            follow["evaluation"] == cfg["recheck"]["refinement"], "RIG_FRAME_SELECTION")
    frames = cfg["training"] + cfg["recheck"]["registration"] + cfg["recheck"]["refinement"] + cfg["additional"]
    require(len(set(frames)) == len(frames) == 12 and all(type(f) is int and 0 <= f < 500 for f in frames)
            and all(f//125 == i for i, f in enumerate(cfg["additional"])), "RIG_FRAME_OVERLAP")
    return study["selection"], follow, frames


def observations(site, frames, cfg, stereo_cfg):
    """Withhold entire frame indices, including the stereo eye, from every fitting step."""
    train, held, first, depths = [], [], [], []
    n = len(site.select["frames"])
    require(frames[:n] == site.select["frames"], "RIG_TRAINING_ORDER")
    for i, spec in enumerate(site.doc["cameras"]):
        views, rig = site._decode(spec, i, True, frames)
        require([v.frame for v in views] == frames and all(v.camera_id == spec["id"] for v in views), "RIG_INPUT")
        first.append(views[0])
        train.extend(views[:n])
        held.extend(views[n:])
        selected = replace(rig, capture_ids=rig.capture_ids[:n], pairs=rig.pairs[:n])
        depths.append(stereo_support(views[:n], measure_depth(selected, stereo_cfg), cfg))
    require(len(train) == 24 and len(held) == 48 and
            len({digest(v.gray.tobytes()) for v in train+held}) == 72, "RIG_DUPLICATE_RASTER")
    return train, held, first, depths


def supported_points(first, poses, links, depths, cfg, tree):
    """Export triangulations only when every available optical depth also supports the pose."""
    checks, samples = [], []
    errors = {k: [] for k in poses}
    for edge in links:
        i, j = edge.i, edge.j
        if i not in poses or j not in poses:
            continue
        a, b = first[i], first[j]
        x, y = np.ascontiguousarray(edge.xy[:, :2]), np.ascontiguousarray(edge.xy[:, 2:])
        z1, z2 = depths[i](x), depths[j](y)
        pose = relative(poses[i], poses[j])
        row, valid, xyz = assess_pose(a, b, x, y, pose, z1, z2, cfg)
        _, keep, _ = depth_consensus(xyz, pose, z1, z2, valid, cfg["depthRatioTolerance"])
        spanning = (i, j) in tree
        require(not spanning or row["accepted"], "UNSUPPORTED_TREE_POSE")
        row.update(cameras=[a.camera_id, b.camera_id], spanning=spanning,
                   scaleRatio=float(np.linalg.norm(pose[:, 3])/np.linalg.norm(edge.pose[:, 3])))
        checks.append(row)
        if not row["accepted"]:
            continue
        # Triangulated in camera i. Convert back to this component's anchor, never to dataset world.
        inv = np.linalg.inv(homogeneous(poses[i]))
        points = xyz[keep] @ inv[:3, :3].T + inv[:3, 3]
        samples.extend(points.tolist())
        for index, uv in ((i, x), (j, y)):
            t = poses[index]
            px = (points @ t[:, :3].T + t[:, 3]) @ first[index].k.T
            require((px[:, 2] > 0).all(), "BEHIND_OPTICAL_PLANE")
            errors[index].extend(np.linalg.norm(px[:, :2]/px[:, 2:]-uv[keep], axis=1).tolist())
    return checks, samples, errors
