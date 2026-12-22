"""Chọn góc khảo sát trên lưới. Đây là giả thuyết về tầm nhìn, không ghi vào bản đồ."""
from dataclasses import dataclass
from math import ceil, cos, isfinite, radians

import numpy as np
from scipy.ndimage import distance_transform_edt


@dataclass(frozen=True)
class CameraPlan:
    near: float = .5
    far: float = 4.
    fov: float = 75.
    clearance: float = .30
    spacing: float = .75
    directions: int = 12
    budget: int = 4
    max_positions: int = 60

    def __post_init__(self):
        if (not all(isfinite(x) and x > 0 for x in (self.near, self.far, self.fov, self.clearance, self.spacing))
                or not self.near < self.far or self.fov >= 180.
                or any(type(k) is not int or not 1 <= k <= 360 for k in
                       (self.directions, self.budget, self.max_positions))):
            raise ValueError("Sai quy ước góc, khoảng nhìn hoặc số lần chụp")


def positions(states, blocked, candidate, step, plan):
    """Vùng đệm chỉ là điều kiện khảo sát, cần người thực địa xác nhận trước khi đặt camera."""
    mask = (states == "floor") & ~blocked
    safe = distance_transform_edt(np.pad(mask, 1))[1:-1, 1:-1]*step
    y, x = np.nonzero(candidate & (safe >= plan.clearance + step*2**-.5))
    if not len(y):
        return []
    closest = np.full(len(y), np.inf)
    found = []
    idx = np.argmax(safe[y, x])
    while len(found) < plan.max_positions:
        found.append((int(y[idx]), int(x[idx])))
        closest = np.minimum(closest, (x-x[idx])**2 + (y-y[idx])**2)
        idx = np.argmax(closest)
        if closest[idx]*step*step < plan.spacing**2:
            break
    return found


def sight(y, x, targets, blocked, step, plan):
    """Ước lượng ô thấy được bằng lấy mẫu nửa ô trên tia, vật cản được coi là đặc."""
    ty, tx = targets
    u, v = (tx-x)*step, (ty-y)*step
    d2 = u*u + v*v
    idx, = np.nonzero((d2 >= plan.near**2) & (d2 <= plan.far**2))
    if not len(idx):
        return idx, np.empty(0)
    limit = ceil(2*min(plan.far, float(np.sqrt(d2[idx].max())))/step)
    # Khống chế bộ nhớ kể cả khi sàn lớn và góc nhìn rộng.
    for k in range(1, limit+1):
        ii = y + np.rint((ty[idx]-y)*(k/limit)).astype(int)
        jj = x + np.rint((tx[idx]-x)*(k/limit)).astype(int)
        idx = idx[~blocked[ii, jj]]
        if not len(idx):
            break
    return idx, np.arctan2(v[idx], u[idx])


def proposals(states, blocked, candidate, area, step, plan=CameraPlan()):
    """Bài toán phủ có ngân sách, chọn lần lượt theo diện tích chưa được nhắm đến."""
    if (states.ndim != 2 or not all(m.shape == states.shape for m in (blocked, candidate, area))
            or states.size > 1_000_000 or blocked.dtype.kind != "b" or candidate.dtype.kind != "b"
            or not np.isin(states, ("unknown", "floor", "obstacle", "conflict")).all()
            or not isfinite(step) or step <= 0 or not np.isfinite(area).all()
            or np.any(area <= 0) or np.any(area > step*step + 1e-9)):
        raise ValueError("Lớp khảo sát không khớp")
    blocked = blocked | np.isin(states, ("obstacle", "conflict"))
    eligible = positions(states, blocked, candidate, step, plan)
    target = np.nonzero((states == "unknown") & ~blocked)
    weights = area[target].copy()
    if not len(weights):
        return [], "no_target"
    if not eligible:
        return [], "no_position"
    options = []
    for y, x in eligible:
        idx, angles = sight(y, x, target, blocked, step, plan)
        for i in range(plan.directions):
            yaw = 360*i/plan.directions
            seen = idx[np.cos(angles-radians(yaw)) >= cos(radians(plan.fov/2))]
            if len(seen):
                options.append((y, x, yaw, seen))
    chosen = []
    for _ in range(plan.budget):
        if not options:
            break
        gain = [weights[v[3]].sum() for v in options]
        j = int(np.argmax(gain))
        if gain[j] <= 0:
            break
        y, x, yaw, cells = options.pop(j)
        chosen.append(dict(x=(x+.5)*step, y=(y+.5)*step, yawDeg=yaw, row=y, column=x,
                           potentialArea=float(gain[j]), newCells=int(np.count_nonzero(weights[cells]))))
        weights[cells] = 0
    return chosen, "proposed" if chosen else "no_sight"
