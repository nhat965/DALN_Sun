"""T31 · Điểm chân một góc khớp với hai góc của một nhóm duy nhất."""
from collections import Counter
from math import dist, isfinite

from . import paired_tracks as pairs, independent_fusion

MODES = ("rays","one_side","two_sides","short_id")


def _valid(x):
    return x is not None and len(x) == 2 and all(map(isfinite,x))


def _proposal(frames, feet, segment, hz):
    start,i,j = segment[0]
    end = segment[-1][0]
    anchor, other = frames[start][i], frames[start][j]
    core = pairs.keys(anchor)
    if len(core)<2 or len(other["sources"])!=1:
        return None
    radius, deviation = pairs.geometry(frames,segment)
    if radius>.82 or deviation>.25:
        return None
    source, = pairs.keys(other)
    common = set(core)
    events = []
    tokens = core | {source}
    def supports(k):
        return any(p["id"] == anchor["id"] and tokens <= pairs.keys(p) for p in frames[k])
    before = [k for k in range(max(0,start-hz),start) if supports(k)]
    after = [k for k in range(end+1,min(len(frames),end+hz+1)) if supports(k)]
    for t,a,b in segment:
        foot = feet[t].get(source)
        if not _valid(foot):
            return None
        common = {z for z in common if _valid(feet[t].get(z)) and dist(foot,feet[t][z])<=.25}
        if len(common)<2:
            return None
        events.append(dict(t=t,origin=b,moves=[dict(source=list(source),target=a,foot=list(foot),
                          error=dist(foot,pairs.xy(frames[t][a])),supportTicks=before+after,
                          left=start,right=end)]))
    return events, bool(before)+bool(after), other["id"]


def refine(frames, feet, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if (mode not in MODES or type(hz) is not int or hz<1 or len(frames)!=len(feet)):
        raise ValueError("Sai cấu hình hoặc số mẫu")
    hypotheses = []
    counts = Counter(p["id"] for row in frames for p in row)
    degree = Counter()
    for segment in pairs.runs(frames):
        proposal = _proposal(frames,feet,segment,hz)
        if proposal is None:
            continue
        writes = {(t,i) for t,a,b in segment for i in (a,b)}
        degree.update(writes)
        hypotheses.append((*proposal,writes))
    accepted = []
    for events, sides, name, writes in hypotheses:
        if any(degree[k]!=1 for k in writes):
            continue
        if mode == "two_sides" and sides != 2:
            continue
        if mode in ("one_side","short_id") and not sides:
            continue
        if mode == "short_id" and counts[name] != len(events):
            continue
        accepted.extend(events)
    return independent_fusion.combine(frames,accepted,[],enabled=True)
