"""M03 · Tầm nhìn khả dĩ, kiểm trên cảnh synthetic độc lập với bộ tối ưu."""
import argparse
from dataclasses import asdict
from math import cos, radians, sin
from pathlib import Path

import numpy as np

from packages.core2 import capture as cap
from scripts.core2 import runtime


def inspect(root, pin, plan):
    seal = runtime.verify(root/"seal.json", pin)
    if seal["release"] is not False or runtime.pin(root/"geometry.npz") != seal["files"]["geometry.npz"]:
        raise ValueError("Sai bản dựng")
    data = runtime.verify(root/"report.json", seal["files"]["report.json"])
    if data["scope"] != seal["scope"] or data["validation"] != "MAP_ONLY" or data["release"] is not False:
        raise ValueError("Sai nguồn mặt bằng")
    with np.load(root/"geometry.npz", allow_pickle=False) as a:
        blocked = a["blocks"] | (a["obstacle_views"] > 0)
        views, state = cap.proposals(a["states"], blocked, a["walkable_candidate"],
                                     a["area"], a["step"].item(), plan)
        free = (a["states"] == "unknown") & ~blocked
        area = float(a["area"][free].sum())
        for view in views:
            ij = view["row"], view["column"]
            if a["floor_views"][ij] < 2 or blocked[ij] or not a["walkable_candidate"][ij]:
                raise ValueError("Không đủ bằng chứng sàn cho điểm đứng")
    potential = sum(v["potentialArea"] for v in views)
    if not 0 <= potential <= area+1e-8:
        raise ValueError("Lặp diện tích mục tiêu")
    return dict(scope=seal["scope"], validation="MAP_ONLY", state=state, views=views, measuredGain=None,
                requiresFieldCheck=True, potentialUnion=potential, eligibleUnknown=area,
                initialUnknown=data["evidence"]["unknown"]["area"], release=False)


def simulation(seed):
    """Nhiều tỷ lệ mặt bằng, dải quan sát và kệ ẩn. Chỉ trả mặt nạ mà bộ chọn được phép thấy."""
    rng = np.random.default_rng(seed)
    step = .20
    w, h = (int(v) for v in rng.integers(38, 68, size=2))
    y, x = np.indices((h, w))
    xx, yy = (x+.5)*step, (y+.5)*step
    w, h = w*step, h*step
    # Lối đã khảo sát dọc hoặc ngang, hai khu vực đã quét gần nhau.
    known = (np.abs((xx-w/2) if seed % 2 else (yy-h/2)) < 1.3)
    for _ in range(3):
        cx, cy = rng.uniform([.15*w, .15*h], [.85*w, .85*h])
        known |= (xx-cx)**2 + (yy-cy)**2 < rng.uniform(1., 2.)**2
    occluders = []
    occupied = np.zeros_like(known)
    for j in range(8):
        dx, dy = rng.uniform(.4, .8), rng.uniform(1.2, 2.3)
        if (j+seed) % 3 == 0:
            dx, dy = dy, dx
        u, v = rng.uniform([.1, .1], [w-dx-.1, h-dy-.1])
        occluders.append((u, v, u+dx, v+dy))
        occupied |= (xx >= u) & (xx <= u+dx) & (yy >= v) & (yy <= v+dy)
    states = np.where(known, np.where(occupied, "obstacle", "floor"), "unknown")
    perceived = (states, states == "obstacle", states == "floor", np.full(known.shape, step**2), step)
    truth = (xx, yy, (~known) & ~occupied, occluders)
    return perceived, truth


def segment_blockage(x, y, u, v, rect):
    """Giao khoảng trên hai trục, độc lập với cách lấy mẫu tia rời rạc."""
    enter, leave = np.zeros_like(u), np.ones_like(v)
    for start, delta, low, high in ((x, u, rect[0], rect[2]), (y, v, rect[1], rect[3])):
        moving = np.abs(delta) > 1e-12
        d = np.where(moving, delta, 1.)
        p, q = (low-start)/d, (high-start)/d
        enter = np.maximum(enter, np.where(moving, np.minimum(p, q),
                                        -np.inf if low <= start <= high else np.inf))
        leave = np.minimum(leave, np.where(moving, np.maximum(p, q), np.inf))
    return enter <= leave


def observed(views, truth, plan, step):
    xx, yy, target, rectangles = truth
    seen = np.zeros_like(target)
    for view in views:
        x, y, yaw = view["x"], view["y"], radians(view["yawDeg"])
        u, v = xx-x, yy-y
        length = np.sqrt(u*u+v*v)
        visible = (length >= plan.near) & (length <= plan.far)
        visible &= (u*cos(yaw)+v*sin(yaw)) >= length*cos(radians(plan.fov/2))
        for rect in rectangles:
            visible &= ~segment_blockage(x, y, u, v, rect)
        seen |= visible
    return float(np.sum(seen & target)*step**2)


def experiment(seed, plan):
    perceived, truth = simulation(seed)
    views, state = cap.proposals(*perceived, plan)
    # Giữ tâm, thứ tự, tầm và độ rộng góc. Chỉ thay hướng.
    cardinal = [dict(v, yawDeg=i*90.) for i, v in enumerate(views)]
    opposite = [dict(v, yawDeg=0.) for v in views]
    def measure(d):
        return observed(d, truth, plan, perceived[-1])
    return dict(seed=seed, asset="synthetic", status=state, count=len(views), views=views,
                shape=list(perceived[0].shape), step=perceived[-1],
                hiddenObstacleCells=int(((perceived[0] == "unknown") & (~truth[2])).sum()),
                available=float(truth[2].sum()*perceived[-1]**2), fixed=measure(opposite),
                cardinal=measure(cardinal), proposed=measure(views),
                forecast=sum(v["potentialArea"] for v in views))


def run(folder, pin, dest):
    plan = cap.CameraPlan()
    cfg = dict(plan=asdict(plan), source=pin, runner=runtime.pin(Path(__file__)),
               package=runtime.pin(Path(cap.__file__)), seeds=list(range(24)))
    data = inspect(folder, pin, plan)
    tests = [experiment(seed, plan) for seed in cfg["seeds"]]
    summary = {k: float(np.mean([v[k] for v in tests])) for k in
               ("proposed", "forecast", "cardinal", "fixed", "available")}
    summary.update({k+"Wins": sum(v["proposed"] > v[k] for v in tests) for k in ("cardinal", "fixed")})
    if any(t["hiddenObstacleCells"] < 1 or t["count"] != plan.budget for t in tests):
        raise ValueError("Bố cục thiếu vật cản ẩn hoặc số góc không đúng giao thức")
    if (runtime.pin(folder/"seal.json") != pin or cfg["package"] != runtime.pin(Path(cap.__file__))
            or cfg["runner"] != runtime.pin(Path(__file__))):
        raise ValueError("Đầu vào thay đổi")
    print(summary, data["state"], data["potentialUnion"], flush=True)
    print(runtime.write(dest, dict(config=cfg, simulation=tests, summary=summary, map=data, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder", type=Path)
    p.add_argument("pin")
    p.add_argument("dest", type=Path)
    args = p.parse_args()
    run(args.folder, args.pin, args.dest)
