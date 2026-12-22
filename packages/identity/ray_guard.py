"""T32 · Không gộp mốc lẻ của một ID từng có nhiều nguồn."""
from . import ray_consensus as rays, whole_interval

MODES = ("adjacent","single_owner","guarded","continuous")


def _keep(frames, key, segment, protected, mode):
    name, moves = key
    if len(moves) != 1:
        return False
    source, owner = moves[0]
    first, last = segment[0]["t"], segment[-1]["t"]
    supports = segment[0]["moves"][0]["supportTicks"]
    before = max(t for t in supports if t<first)
    after = min(t for t in supports if t>last)
    if mode in ("adjacent","guarded") and (before!=first-1 or after!=last+1):
        return False
    if mode!="adjacent" and name in protected:
        return False
    if mode == "continuous":
        core = rays.pairs.keys(frames[first][segment[0]["moves"][0]["target"]])
        for t in range(before, after+1):
            row = frames[t]
            if not any(p["id"] == owner and core <= rays.pairs.keys(p) for p in row):
                return False
            if first <= t <= last:
                continue
            if any(p["id"] == name or (p["id"] != owner and source in rays.pairs.keys(p)) for p in row):
                return False
    return True


def refine(frames, feet, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if mode not in MODES:
        raise ValueError("Sai điều kiện bảo vệ")
    _, proposals = rays.refine(frames,feet,hz,mode="two_sides")
    protected = {p["id"] for row in frames for p in row if len(p["sources"])>1}
    accepted = [e for key, segment in whole_interval._runs(frames, proposals)
                if _keep(frames,key,segment,protected,mode) for e in segment]
    return rays.independent_fusion.combine(frames,accepted,[],enabled=True)
