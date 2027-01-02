"""Three-view line and plane checks. Unknown samples never contribute zero residual."""
import cv2
import numpy as np

from .capture import require, stats
from .coverage import lattice, runs
from .display_bundle import homogeneous, unit
from .floor_screen import FLOOR, FURNITURE, region_at


def ridge_samples(view, segment, cfg):
    """Search along the normal for both sides of a light upright. No object prediction."""
    a, b = np.asarray(segment, dtype=float)
    normal = unit((b-a)[::-1]*[1., -1.])
    n, span = cfg["railSamples"], cfg["searchPx"]
    lo, hi = cfg["halfWidthRange"]
    radius, minimum = cfg["centerOffsetPx"], cfg["minContrast"]
    require(2 <= n <= 128 and 3 <= span <= 24 and 0 <= radius < span and
            0 < lo <= hi < span and minimum > 0, "RIDGE_LIMIT")
    p = a+(b-a)*((np.arange(n)+.5)/n)[:, None]
    offsets = np.arange(-span, span+1)
    uv = np.float32(p[:, None, :]+normal*offsets[:, None])
    mask = cv2.remap(view.mask.astype(np.float32), uv, None, cv2.INTER_LINEAR)
    stripe = cv2.remap(view.gray, uv, None, cv2.INTER_LINEAR).astype(float)
    gradient = np.diff(stripe, axis=1)
    left, right = np.triu_indices(len(offsets)-1, k=1)
    center = (offsets[left]+offsets[right]+1)/2
    width = (right-left)/2
    eligible = (np.abs(center) <= radius) & (width >= lo) & (width <= hi)
    require(eligible.any(), "RIDGE_RANGE")
    left, right, center = left[eligible], right[eligible], center[eligible]
    support = np.minimum(gradient[:, left], -gradient[:, right])
    ids = np.argmax(support, axis=1)
    selected = (np.min(mask, axis=1) == 1.) & (support[np.arange(n), ids] >= minimum)
    return p[selected]+normal*center[ids[selected], None]


def image_support(images, specs, cfg):
    require(2 <= len(images) == len(specs) <= 8 and len({i.scope for i in images}) == 1 and
            len({i.frame for i in images}) == 1 and len({i.camera_id for i in images}) == len(images),
            "DISPLAY_SUPPORT_SCOPE")
    return [[ridge_samples(v, a, cfg) for a in s["uprights"]] for v, s in zip(images, specs, strict=True)]


def evidence(values, total, px):
    x = np.asarray(values, dtype=float)
    require(np.isfinite(x).all() and np.all(x >= 0) and len(x) <= total and px > 0, "DISPLAY_RESIDUAL")
    return dict(total=total, assessed=len(x), unavailable=total-len(x), within=int(np.sum(x <= px)),
                errorPx=stats(x))


def check_support(model, support, cfg):
    lines = model.lines()
    per_view = []
    all_errors = []
    for i, rows in enumerate(support):
        errors = [float(x) for points, line in zip(rows, lines[i, :len(rows)], strict=True)
                  for x in abs(homogeneous(points) @ line)]
        per_view.append(evidence(errors, len(rows)*cfg["railSamples"], cfg["repeatabilityPx"]))
        all_errors.extend(errors)
    return dict(views=per_view, all=evidence(all_errors, sum(v["total"] for v in per_view), cfg["repeatabilityPx"]))


def transfer(matrices, start, end, pixels, resolution):
    """Intersect only forward rays and project only in front of the other camera."""
    xy = np.asarray(pixels, dtype=float)
    require(len(matrices) <= 8 and 0 <= start < len(matrices) and 0 <= end < len(matrices)
            and start != end and xy.shape == (len(xy), 2) and 0 < len(xy) <= 1000 and
            np.all((xy >= 0) & (xy < resolution)), "DISPLAY_TRANSFER")
    coordinates = homogeneous(xy) @ np.linalg.inv(matrices[start]).T
    front = coordinates[:, 2] > 1e-8
    out = coordinates @ matrices[end].T
    front &= out[:, 2] > 1e-8
    result = np.divide(out[:, :2], out[:, 2:], where=front[:, None], out=np.full_like(xy, np.nan))
    result[~np.all((result >= 0) & (result < resolution), axis=1)] = np.nan
    return result


def check_transfer(model, checks, cfg):
    spec = cfg["checks"]
    results = {}
    parts = {p["id"]: p for p in checks}
    require(len(parts) == len(checks) == 10 and set(parts) ==
            {f"J{i+1}" for i in range(7)} | {f"D{i+1}" for i in range(3)}, "DISPLAY_CHECK_IDS")

    def record(key, names, source, target, matrices, index):
        positions = transfer(matrices, 0, index, source, cfg["resolution"])
        distances = np.linalg.norm(positions-np.asarray(target), axis=1)
        ok = np.isfinite(distances)
        rows = [dict(id=name, sourcePx=source[i], targetPx=target[i],
                     projectedPx=positions[i].tolist() if ok[i] else None,
                     residualPx=float(distances[i]) if ok[i] else None)
                for i, name in enumerate(names)]
        results[key] = dict(marks=rows, **evidence(distances[ok], len(ok), cfg["limits"]["repeatabilityPx"]))

    front = model.matrices()
    for initial, title in (("J", "junctions"), ("D", "details")):
        names = sorted(k for k in parts if k.startswith(initial))
        a = [parts[k]["sourcePx"] for k in names]
        record(title, names, a, [parts[k]["targetPx"] for k in names], front, 1)
        if initial == "J":
            record("distant", names, a, [spec["c5"][k] for k in names], front, 2)
    a, b = map(list, zip(*spec["rug"], strict=True))
    record("rug", [f"R{i+1}" for i in range(len(a))], a, b, model.matrices(floor=True), 1)
    return results


def floor_votes(model, labels, cfg):
    """Diagnostic cell centres only. A projected furniture mark can veto a floor patch."""
    x, y = cfg["origin"]
    rows, cols = cfg["shape"]
    step = cfg["step"]
    require(0 < step <= 1 and 0 < rows <= 512 and 0 < cols <= 512 and rows*cols <= 40000 and
            len(labels) == len(model.poses), "DISPLAY_GRID")
    grid, shape = lattice([x, y, x+cols*step, y+rows*step], step)
    floor = np.zeros(len(grid), dtype=np.int16)
    furniture = np.zeros_like(floor)
    per_view = []
    projected = homogeneous(grid[:, :2])
    for mask, homography in zip(labels, model.matrices(floor=True), strict=True):
        xyz = projected @ homography.T
        front = xyz[:, 2] > 1e-8
        uv = np.divide(xyz[:, :2], xyz[:, 2:], where=front[:, None], out=np.full((len(grid), 2), -1.))
        allowed = np.all((uv >= 0) & (uv < mask.shape[::-1]), axis=1)
        uv[~allowed] = -1
        codes = region_at(mask, uv)
        floor += codes == FLOOR
        furniture += codes == FURNITURE
        per_view.append(dict(inRaster=int(allowed.sum()), floor=int((codes == FLOOR).sum()),
                             furniture=int((codes == FURNITURE).sum())))
    cells = dict(agreement=(floor >= 2) & (furniture == 0), single=(floor == 1) & (furniture == 0),
                 conflict=(floor >= 1) & (furniture > 0), unknown=(floor == 0))
    require(np.all(np.sum(list(cells.values()), axis=0) == 1), "DISPLAY_GRID_PARTITION")
    return dict(origin=[x, y], shape=list(shape), step=step, perView=per_view,
                counts={k: int(v.sum()) for k, v in cells.items()},
                patches={k: runs(v.reshape(shape)) for k, v in cells.items() if k != "unknown"},
                evidenceStatus="USER_ANNOTATED_GEOMETRY", boundary=None, walkableAreas=None)
