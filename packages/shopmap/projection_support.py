"""Pinhole projection and repeat support. No inference that a raster covers a walkable surface."""
from itertools import combinations
import numpy as np

from .capture import require, stats, validate_sequence
from .multiview import extract, mutual, triangulate
from .repeatability import relative_pose


def project(view, points, yaw_degrees=0.):
    e = view.reference_e
    require(e is not None, "REFERENCE_REQUIRED")
    v = points @ e[:, :3].T + e[:, 3]
    if yaw_degrees:
        r = np.deg2rad(yaw_degrees)
        c, s = np.cos(r), np.sin(r)
        v = v @ np.array([[c, 0., s], [0., 1., 0.], [-s, 0., c]])
    q = v @ view.k.T
    positive = q[:, 2] > 1e-10
    xy = q[:, :2]/np.where(positive, q[:, 2], 1)[:, None]
    h, w = view.gray.shape
    inside = positive & (xy[:, 0] >= 0) & (xy[:, 0] < w) & (xy[:, 1] >= 0) & (xy[:, 1] < h)
    return positive, inside, xy


def projection_window(views, space, yaw):
    require(len(set((v.scope, v.frame) for v in views)) == 1 and
            len(set(v.camera_id for v in views)) == len(views) and len(views) >= 2, "REFERENCE_VIEWS")
    step = space["VoxelSizeInMM"]
    require(step > 0, "LATTICE_INTERVAL")
    shape = [int((space["Max"+k]-space["Min"+k])//step)+1 for k in ("U", "V")]
    require(min(shape) > 1 and shape[0]*shape[1] <= 1_000_000, "WINDOW_SIZE")
    uv = np.indices(shape).reshape(2, -1).T * step + [space["MinU"], space["MinV"]]
    xyz = np.column_stack((uv, np.full(len(uv), space["MinW"])))
    rows = []
    support = np.zeros(len(xyz), dtype=np.int16)
    for view in views:
        front, inside, xy = project(view, xyz)
        _, rotated, shifted = project(view, xyz, yaw)
        common = rotated & inside
        rows.append(dict(camera=view.camera_id, positive=int(front.sum()), inside=int(inside.sum()),
                         outside=int((front & ~inside).sum()), behind=int((~front).sum()),
                         changed=int((inside ^ rotated).sum()),
                         shiftPx=stats(np.linalg.norm(shifted[common]-xy[common], axis=1))))
        support += inside
    for view, row in zip(views, rows, strict=True):
        left = support-project(view, xyz)[1]
        row["withoutCamera"] = dict(oneOrMore=int((left > 0).sum()), twoOrMore=int((left >= 2).sum()))
    valid = int(support.sum())
    return dict(provenance="synthetic", basis="PUBLISHER_REFERENCE_WINDOW", nodes=len(uv), yawDeg=yaw,
                totalRays=len(uv)*len(views), valid=valid, validRatio=valid/(len(uv)*len(views)),
                invalid=len(uv)*len(views)-valid, oneOrMore=int((support > 0).sum()),
                twoOrMore=int((support >= 2).sum()), missing=int((support == 0).sum()), cameras=rows,
                physicalAccuracy=None, occluded=None, occlusionReason="NO_VERIFIED_DEPTH_OR_OCCLUDER_LABELS")


def repeat_support(views, cfg, block):
    """Repeated projection support requires two different nominal times in the same image block."""
    times = list(dict.fromkeys(v.frame for v in views))
    first = [v for v in views if v.frame == times[0]]
    require(len(times) >= 3 and 0 < block <= 128 and all(v.gray.shape == first[0].gray.shape for v in views),
            "REPEAT_RASTERS")
    validate_sequence(views)
    pairs = {ij: [] for ij in combinations(range(len(first)), 2)}
    for t in times:
        group = [v for v in views if v.frame == t]
        require(len(group) == len(first) and all(a.camera_id == b.camera_id and np.array_equal(a.k, b.k) and
                np.array_equal(a.reference_e, b.reference_e) for a, b in zip(group, first)), "REPEAT_SCOPE")
        features = [extract(v, "SIFT", cfg["maxFeatures"]) for v in group]
        for (i, j), series in pairs.items():
            a, b = features[i], features[j]
            indices = mutual(a.desc, b.desc, cfg["ratio"])
            series.append((t, a.xy[indices[:, 0]], b.xy[indices[:, 1]]))
    sy, sx = (int(np.ceil(x/block)) for x in first[0].gray.shape)
    mask = np.zeros((len(times), len(first), sy, sx), dtype=bool)
    matches, accepted = 0, 0
    for (i, j), series in pairs.items():
        a, b = first[i], first[j]
        e = relative_pose(a, b)
        for t, x, y in series:
            matches += len(x)
            if not len(x):
                continue
            _, front, residual, angle = triangulate(a, b, np.eye(3, 4), e, x, y)
            good = front & (residual <= cfg["maxReprojectionPx"]) & (angle >= cfg["minParallaxDeg"])
            accepted += int(good.sum())
            for k, points in [(i, x), (j, y)]:
                u, v = np.floor(points[good]/block).astype(int).T
                mask[times.index(t), k, v, u] = True
    count = mask.sum(axis=0)
    return dict(blockPx=block, blockSlots=count.size, matches=matches, accepted=accepted,
                anySupport=int((count > 0).sum()), repeated=int((count >= 2).sum()),
                repeatedByCamera=[int((row >= 2).sum()) for row in count],
                leaveOneFrameOut={str(t): int(((count-mask[i]) >= 2).sum()) for i, t in enumerate(times)})
