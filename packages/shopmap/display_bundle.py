"""Recover an upright display from line segments, without a store box or a metric prior.

Local gauge: bottom left on the front face, X right, Y into the fixture, Z up.
The front has Y=0, width 1. Depth and the actual height of the room are unknown.
Each input segment describes a line, not two homologous points across views.
"""
from dataclasses import dataclass

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

from .capture import require
from .conditional_pose import robust_image_residuals


def unit(v):
    lengths = np.linalg.norm(v, axis=-1, keepdims=True)
    require(np.all(np.isfinite(lengths) & (lengths > 1e-9)), "DEGENERATE_DIRECTION")
    return v/lengths


def homogeneous(xy):
    return np.concatenate((xy, np.ones((*xy.shape[:-1], 1))), axis=-1)


def observations(s):
    a, b = (np.array(s[k], dtype=float) for k in ("uprights", "rails"))
    require(a.ndim == b.ndim == 3 and a.shape[1:] == b.shape[1:] == (2, 2)
            and 3 <= len(a) <= 16 and 2 <= len(b) <= 12, "PANEL_SEGMENTS")
    pts = np.concatenate((a, b))
    require(np.isfinite(pts).all() and np.max(np.abs(pts)) < 32768 and
            np.min(np.linalg.norm(pts[:, 0]-pts[:, 1], axis=1)) > 5, "PANEL_LENGTH")
    return homogeneous(pts)


def intersection(x, y):
    p = np.cross(x, y)
    require(np.all(np.abs(p[..., 2]) > 1e-8), "PARALLEL_LINES")
    return p/p[..., 2:]


def plane(e, k, *, floor=False):
    return k @ e[..., [0, 1 if floor else 2, 3]]


def line_equations(pts):
    return unit(np.cross(pts[:, 0], pts[:, 1]))


def corners(spec):
    n = len(spec["uprights"])
    lines = line_equations(observations(spec))
    return intersection(lines[[0, n-1]], lines[n])


def initial(spec, k):
    n = len(spec["uprights"])
    points = observations(spec)
    normals = unit(line_equations(points) @ k)

    def vanishing(normals):
        _, s, v = np.linalg.svd(normals, full_matrices=True)
        require(s[1] > 1e-4, "VANISHING_RANK")
        return v[-1]

    # The pitches and yaws of separate views are unconstrained.
    z = vanishing(normals[:n])
    x = vanishing(normals[n:])
    require(abs(x @ z) < .9, "VANISHING_PAIR")
    radii = np.linalg.solve(k, corners(spec).T).T
    if x @ (radii[1]-radii[0]) < 0:
        x *= -1
    if z @ np.linalg.solve(k, np.mean(points[:n, 0]-points[:n, 1], axis=0)) < 0:
        z *= -1
    y = unit(np.cross(z, x))
    x = np.cross(y, z)
    d, _, rank, _ = np.linalg.lstsq(np.stack([-radii[0], radii[1]], axis=1), x, rcond=None)
    require(rank == 2 and np.min(d) > 0, "BASE_CHEIRALITY")
    r = np.column_stack([x, y, z])
    return np.column_stack([r, radii[0]*d[0]])


@dataclass(frozen=True)
class Display:
    poses: np.ndarray
    k: np.ndarray
    columns: np.ndarray
    heights: np.ndarray

    @property
    def centers(self):
        return -np.einsum("nij,ni->nj", self.poses[:, :, :3], self.poses[:, :, 3])

    def matrices(self, *, floor=False):
        return plane(self.poses, self.k, floor=floor)

    def lines(self):
        h = self.matrices()
        right, up, offset = (h[:, None, :, i] for i in range(3))
        vertical = np.cross(offset+right*self.columns[None, :, None], up)
        horizontal = np.cross(offset+up*self.heights[None, :, None], right)
        coeff = np.concatenate([vertical, horizontal], axis=1)
        return coeff/np.maximum(np.linalg.norm(coeff[:, :, :2], axis=2, keepdims=True), 1e-10)

    def validate(self):
        r = self.poses[:, :, :3]
        require(np.isfinite(self.poses).all() and np.allclose(np.linalg.det(r), 1., atol=1e-7, rtol=0)
                and np.allclose(r.transpose(0, 2, 1) @ r, np.eye(3), atol=1e-7, rtol=0), "DISPLAY_POSE")
        require(np.all(np.diff(self.columns) > .001) and np.all(np.diff(self.heights) > .001)
                and self.columns[0] == self.heights[0] == 0 and self.columns[-1] == 1, "DISPLAY_ORDER")
        require(np.all(self.centers[:, 1] < -1e-5) and np.all(self.centers[:, 2] > 1e-5), "DISPLAY_ORIENTATION")
        vertices = np.array([[x, 0, z, 1] for x in (0, 1) for z in (0, self.heights[-1])])
        require(np.all(self.poses[:, 2] @ vertices.T > 1e-5), "DISPLAY_CHEIRALITY")
        return self


def fit_display(views, intrinsics, settings, samples=None):
    """Soft-L1 fit, one equal-weight term per line. Samples can replace endpoint pairs."""
    n = len(views)
    k = np.asarray(intrinsics, dtype=float)
    require(2 <= n <= 8 and k.shape == (n, 3, 3) and np.isfinite(k).all()
            and np.all(k[:, [0, 1], [0, 1]] > 0) and np.all(k[:, 2] == [0, 0, 1]) and
            np.all(np.abs(np.linalg.det(k)) > 1e-8), "DISPLAY_INTRINSICS")
    width = len(views[0]["uprights"])
    height = max(len(v["rails"]) for v in views)
    require(all(len(v["uprights"]) == width for v in views), "DISPLAY_CORRESPONDENCE")
    e0 = np.stack([initial(v, lens) for v, lens in zip(views, k, strict=True)])
    xy, indices, weights = [], [], []
    for i, v in enumerate(views):
        for j, endpoints in enumerate(observations(v)):
            p = endpoints
            if samples is not None and j < width and samples[i][j] is not None:
                data = np.asarray(samples[i][j], dtype=float)
                require(data.ndim == 2 and data.shape[1] == 2 and 2 <= len(data) <= 128 and
                        np.isfinite(data).all(), "DISPLAY_SUPPORT")
                p = homogeneous(data)
            xy.extend(p)
            indices.extend([(i, j)]*len(p))
            weights.extend([1/np.sqrt(len(p))]*len(p))
    vx, lx = np.asarray(indices).T
    uv = np.array(xy)
    weights = np.array(weights)
    params = np.r_[Rotation.from_matrix(e0[:, :, :3]).as_rotvec().ravel(), e0[:, :, 3].ravel(),
                   np.linspace(0, 1, width)[1:-1], .16*np.arange(1, height)]

    def unpack(a):
        r = Rotation.from_rotvec(a[:n*3].reshape(n, 3)).as_matrix()
        e = np.concatenate([r, a[n*3:n*6].reshape(n, 3, 1)], axis=2)
        return Display(e, k, np.r_[0., a[6*n:6*n+width-2], 1.], np.r_[0., a[6*n+width-2:]])

    def distance(a):
        return np.einsum("ij,ij->i", uv, unpack(a).lines()[vx, lx])

    def residual(a):
        return weights*robust_image_residuals(distance(a), settings["softL1Px"])

    require(0 < settings["softL1Px"] <= 8 and 1 <= settings["optimizerEvaluations"] <= 250, "DISPLAY_LIMIT")
    result = least_squares(residual, params, x_scale="jac", max_nfev=settings["optimizerEvaluations"])
    require(result.success and np.isfinite(result.x).all(), "DISPLAY_CONVERGENCE")
    singular = np.linalg.svd(result.jac, compute_uv=False)
    require(len(singular) == len(params) and singular[-1] > singular[0]*1e-9, "DISPLAY_UNOBSERVABLE")
    display = unpack(result.x).validate()
    return display, dict(method="ORTHOGONAL_LINE_BUNDLE", evaluations=result.nfev,
                         condition=float(singular[0]/singular[-1]), parameters=len(params), lines=len(set(indices)),
                         samples=len(uv), normalResidualPx=np.abs(distance(result.x)))


def prior_display(specs, k, poses):
    """Put fixed calibrated poses in the same width gauge using only the observed bottom edge."""
    e, k = np.asarray(poses), np.asarray(k)
    h = plane(e, k, floor=True)
    rays = np.stack([corners(v) for v in specs])
    floor = rays @ np.linalg.inv(h).transpose(0, 2, 1)
    require(np.min(floor[..., 2]) > 0, "FLOOR_PRIOR_CHEIRALITY")
    a, b = np.mean(floor/floor[..., 2:], axis=0)
    a[2] = 0.
    b[2] = 0.
    width = np.linalg.norm(b-a)
    right, up = unit(b-a), np.array([0., 0., 1.])
    basis = np.column_stack([right, np.cross(up, right), up])
    # X_prior = a + width * basis @ X_local. The scale cancels in the image.
    origin = (e @ np.r_[a, 1])/width
    updated = np.concatenate([e[:, :, :3] @ basis, origin[..., None]], axis=2)
    return Display(updated, k, np.array([0., 1.]), np.array([0.])).validate()
