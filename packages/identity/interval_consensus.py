"""T24 · Chỉ giữ nguyên đoạn đủ bằng chứng của hai phép kiểm độc lập trên cùng đầu vào."""
from collections import Counter, defaultdict

from . import coobserved_edges, whole_interval
from .view_hypotheses import keys

MODES = ("protected","plurality","dominant")


def signature(e):
    return (e["t"], e["origin"], tuple(sorted((tuple(m["source"]),m["target"]) for m in e["moves"])))


def accepted(frames, hz, mode):
    _,proposals = whole_interval.refine(frames,hz,mode="flank")
    history = defaultdict(Counter)
    for row in frames:
        for p in row:
            for token in keys(p):
                history[token][p["id"]] += 1
    secondary = {}
    if mode=="protected":
        _,proof = coobserved_edges.refine(frames,hz,mode="protected")
        secondary = {signature(e):e for e in proof}

    def permits(e):
        if mode=="protected":
            return signature(e) in secondary
        for move in e["moves"]:
            counts = history[tuple(move["source"])]
            owner = frames[e["t"]][move["target"]]["id"]
            if mode=="dominant":
                if counts[owner] < 2*(counts.total()-counts[owner]):
                    return False
            elif any(counts[owner]<=v for k,v in counts.items() if k!=owner):
                return False
        return True

    for _,segment in whole_interval._runs(frames,proposals):
        if not all(permits(e) for e in segment):
            continue
        for event in segment:
            if mode=="protected":
                extra = {tuple(m["source"]):m["supportTicks"]
                         for m in secondary[signature(event)]["moves"]}
                moves = [dict(m,supportTicks=sorted(set(m["supportTicks"])|set(extra[tuple(m["source"])])))
                         for m in event["moves"]]
                yield dict(event,moves=moves)
            else:
                yield event


def refine(frames, hz, *, mode="off"):
    if mode=="off":
        return frames,[]
    if type(hz) is not int or hz<1 or mode not in MODES:
        raise ValueError("Sai cấu hình")
    idx = coobserved_edges._prepare(frames)
    actions = sorted(accepted(frames,hz,mode),key=lambda x:(x["t"],x["origin"]))
    out = [dict(enumerate(row)) for row in frames]
    for e in actions:
        row = out[e["t"]]
        del row[e["origin"]]
        for m in e["moves"]:
            i = m["target"]
            row[i] = dict(row[i],sources=sorted(row[i]["sources"]+[m["source"]]))
    revised = [list(row.values()) for row in out]
    if any(a.keys()!=b.keys() for a,b in zip(idx,coobserved_edges._prepare(revised),strict=True)):
        raise ValueError("Thay đổi tập nguồn")
    return revised,actions
