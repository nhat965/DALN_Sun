"""T34 · Bảo vệ chủ đã hiện trong lịch bám của một phiên."""
from . import independent_fusion as apply, whole_interval as intervals

MODES = {"seen":(10,1), "multi":(10,2), "recent":(1,2)}


def refine(frames, events, hz, *, mode="off"):
    if mode == "off":
        return frames, []
    if mode not in MODES or type(hz) is not int or hz<1:
        raise ValueError("Sai nhịp hoặc nhánh")
    apply._write_set(frames,events)
    seconds, count = MODES[mode]
    accepted = []
    for (name,_), segment in intervals._runs(frames,events):
        t = segment[0]["t"]
        if any(p["id"]==name and len(p["sources"])>=count
               for row in frames[max(0,t-seconds*hz):t] for p in row):
            continue
        accepted.extend(segment)
    return apply.combine(frames,accepted,[],enabled=True)
