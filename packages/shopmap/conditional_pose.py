"""Derived optical poses with explicit installation priors. No mutation of calibration."""
from itertools import combinations
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from .capture import require, validate_sequence
from .rig_pose import assess_pose, points_at, relative
from .rig_refinement import sampson
from .sparse_sfm import reproject


def centre(e):
    return -e[:, :3].T @ e[:, 3]


def in_camera(first, second):
    """World-to-optical transforms composed as optical first -> optical second."""
    rotation = second[:, :3] @ first[:, :3].T
    return np.column_stack((rotation, second[:, 3]-rotation @ first[:, 3]))


def robust_image_residuals(x, scale):
    """Squared norm implements soft-L1 on imagery. Keep prior terms quadratic."""
    return x * np.sqrt(2/(1+np.hypot(1., x/scale)))


def controls(views, poses, links, lookups, cfg, tree):
    prepared = []
    for edge in links:
        i, j = edge.i, edge.j
        if i not in poses or j not in poses:
            continue
        xy = edge.xy[:cfg["controlCapPerEdge"]]
        require(0 <= i < j < len(views) and xy.ndim == 2 and xy.shape[1] == 4 and
                np.isfinite(xy).all() and 0 < len(xy) <= 600, "OPTICAL_CONTROLS")
        x, y = (np.ascontiguousarray(a) for a in (xy[:, :2], xy[:, 2:]))
        depths = lookups[i](x), lookups[j](y)
        transfers = []
        for source, target, u, v, z in ((i, j, x, y, depths[0]), (j, i, y, x, depths[1])):
            keep = np.isfinite(z) & (z > 0)
            if keep.any():
                transfers.append((source, target, points_at(views[source], u[keep], z[keep]), v[keep]))
        prepared.append((i, j, x, y, depths, transfers))
    keys = {(item[0], item[1]) for item in prepared}
    require(len(keys) == len(prepared) and len(tree) == len(poses)-1 and set(tree) <= keys, "OPTICAL_EDGES")
    reached = {next(iter(poses))}
    for _ in tree:
        for i, j in tree:
            if {i, j} & reached:
                reached.update((i, j))
    require(reached == set(poses), "DISCONNECTED_TREE")
    return prepared


def conditional_fit(views, component, links, lookups, cfg, criteria, *, movable):
    """A candidate always has its own calibration version and coordinate frame downstream."""
    validate_sequence(views)
    init, tree, _ = component
    ids = list(init)
    require(3 <= len(ids) <= 8 and len({v.camera_id for v in views}) == len(views) and
            len(set(v.frame for v in views)) == 1 and all(v.reference_e is not None for v in views)
            and all(0 <= i < len(views) for i in ids), "CONDITIONAL_SCOPE")
    require(0 < cfg["sigmaRotationDeg"] < 90 and 0 < cfg["sigmaCentre"] <= 1 and
            0 < cfg["lossScalePx"] <= 10 and 0 < cfg["maxEvaluations"] <= 300, "CONDITIONAL_SETTINGS")
    data = controls(views, init, links, lookups, cfg, tree)
    priors = np.asarray([views[i].reference_e for i in ids])
    centres = np.array([centre(e) for e in priors])
    require(all(np.linalg.norm(a-b) > 1e-6 for a, b in combinations(centres, 2)), "DEGENERATE_CENTRES")
    rotations = priors[:, :, :3]
    # Express each initial orientation relative to its own sensor prior.
    initial = [in_camera(init[ids[0]], init[i])[:, :3] @ rotations[0] @ r.T
               for i, r in zip(ids, rotations, strict=True)]
    p = Rotation.from_matrix(initial).as_rotvec()
    if movable:
        p = np.column_stack((p, np.zeros_like(p)))
    k_inv = [np.linalg.inv(v.k) for v in views]

    def unpack(params):
        delta = params.reshape(len(ids), -1)
        matrices = Rotation.from_rotvec(delta[:, :3]).as_matrix() @ rotations
        shifted = centres+delta[:, 3:] if movable else centres
        return {i: np.column_stack((r, -r @ c)) for i, c, r in zip(ids, shifted, matrices, strict=True)}

    def cost(params):
        poses = unpack(params)
        errs = []
        for i, j, x, y, _, transfers in data:
            t = in_camera(poses[i], poses[j])
            errs.append(sampson(x, y, k_inv[i], k_inv[j], t))
            for a, b, xyz, xy in transfers:
                uv, front = reproject(xyz, views[b].k, t if a == i else in_camera(poses[a], poses[b]))
                errs.append(cfg["depthWeight"]*np.where(front[:, None], uv-xy, 1000.).ravel())
        delta = params.reshape(len(ids), -1)
        return np.concatenate([robust_image_residuals(np.concatenate(errs), cfg["lossScalePx"]),
                               delta[:, :3].ravel()/np.deg2rad(cfg["sigmaRotationDeg"]),
                               delta[:, 3:].ravel()/cfg["sigmaCentre"]])

    initial_r = cost(p.ravel())
    before = float(initial_r @ initial_r)/2
    result = least_squares(cost, p.ravel(), max_nfev=cfg["maxEvaluations"], x_scale="jac")
    poses = unpack(result.x)
    failures = []
    if not result.success:
        failures.append("NO_CONVERGENCE")
    if not np.isfinite(result.cost) or result.cost >= before:
        failures.append("NO_COST_IMPROVEMENT")
    reports = []
    if any(np.linalg.norm(centre(a)-centre(b)) <= 1e-6 for a, b in combinations(poses.values(), 2)):
        failures.append("COINCIDENT_CENTRES")
    else:
        for i, j, x, y, d, _ in data:
            row, _, _ = assess_pose(views[i], views[j], x, y, relative(poses[i], poses[j]), *d, criteria)
            row.update(pair=[views[i].camera_id, views[j].camera_id], spanning=(i, j) in tree)
            if row["spanning"] and not row["accepted"]:
                failures.append("LOST_STEREO_SUPPORT")
            reports.append(row)
    shifts = [dict(cameraId=views[i].camera_id, centre=float(np.linalg.norm(centre(poses[i])-c)),
                   angleDeg=float(np.rad2deg(Rotation.from_matrix(poses[i][:, :3] @ r.T).magnitude())))
              for i, c, r in zip(ids, centres, rotations, strict=True)]
    return poses, dict(eligible=not failures, rejectedBy=sorted(set(failures)), shifts=shifts, edges=reports,
                       controls=sum(len(d[2]) for d in data), movable=movable, converged=bool(result.success),
                       evaluations=result.nfev, before=before, after=float(result.cost))
