"""Truy ngược ID và cạnh xung đột trên luồng đã khóa. Không lấy nhãn hoặc đặc trưng người."""
import argparse
from collections import Counter
from dataclasses import asdict
import json
from pathlib import Path
from unittest.mock import patch

from scripts.core2 import legacy, manager, source, runtime, stream
from packages.core2 import pipeline, graph, tracklets, guidance


def events(rows, meta, topology, digest):
    trail = {}
    replay = legacy.trace.run.model.g04_main.replay
    def audit(*args, **kwargs):
        assigned, changes = replay(*args, **kwargs)
        for item in changes:
            trail[item["t"], item["i"]] = item
        return assigned, changes
    with patch.object(legacy.trace.run.model.g04_main, "replay", audit):
        if runtime.digest(legacy.duel(rows, meta, topology)) != digest:
            raise ValueError("Không tái lập được quyết định Duel")
    return trail


def point(o):
    s = o.sample
    return dict(id=[o.frame, s.camera, s.detection], camera=s.camera, detection=s.detection, local=s.local,
                start=o.start, tracklet=o.track, previous=o.previous, frame=o.frame,
                clock=[o.timestamp.numerator, o.timestamp.denominator], box=s.box, score=s.score,
                xy=s.xy, covariance=asdict(s.uncertainty) if s.uncertainty else None,
                weight=s.weight, reactivated=s.reactivated, embedding=None, status="observed")


def describe(frame, raw, data, grouped, output, edges, hints, decisions, trail, relative, focus=None):
    nodes = sorted(data, key=lambda o: (o.sample.xy is None, o.sample.token))
    lookup = {o.sample.token: i for i, o in enumerate(nodes)}
    descriptions = [point(o) for o in nodes]
    for i, o in enumerate(nodes):
        descriptions[i].update(before=None, group=None, accepted=False, gid=None, reason="outside")
        if o.track in hints:
            descriptions[i]["hint"] = asdict(hints[o.track])
    for i, g in enumerate(raw):
        for z in g["sources"]:
            descriptions[lookup[tuple(z)]]["before"] = i
    assignment = {tuple(map(tuple, p["sources"])): (i, p) for i, p in enumerate(output)}
    groups, active = [], []
    for j, g in enumerate(grouped):
        xy, tokens, value = g[:2], tuple(map(tuple, g[2])), g[3]
        ids = [lookup[k] for k in tokens]
        assigned = value >= 0
        if assigned:
            idx, p = assignment.pop(tokens)
            if focus == p["id"]:
                active.append(j)
        entry = dict(nodes=ids, gid=p["id"] if assigned else None, logit=value, center=xy,
                     xy=[p["x"], p["y"]] if assigned else None, accepted=assigned)
        if assigned and decisions:
            d = decisions[idx]
            if p["id"] != d["id"]:
                raise ValueError("Sự kiện và mã đích khác nhau")
            entry["decision"] = d
        if assigned and (relative, idx) in trail:
            entry["duel"] = trail[relative, idx]
        for i in ids:
            descriptions[i].update(group=j, accepted=assigned, gid=entry["gid"],
                                   reason="kept" if assigned else "support")
        groups.append(entry)
    if assignment or [d["reason"] == "outside" for d in descriptions] != [o.sample.xy is None for o in nodes]:
        raise ValueError("Chưa giải thích đủ nguồn")
    if focus is not None and not active:
        return None
    links = [{**asdict(e), "selected": descriptions[e.i]["group"] == descriptions[e.j]["group"]}
             for e in edges]
    if any(v["selected"] and v["reason"] != "eligible" for v in links):
        raise ValueError("Cạnh cấm lọt vào nhóm")
    return dict(frame=frame, relative=relative, nodes=descriptions, groups=groups, edges=links,
                focus=active, reasons=Counter(v["reason"] for v in links))


def run(folder, root, sha, out, key, name, start, stop, focus):
    inputs = source.index(folder)
    seal = runtime.verify(root/"seal.json", sha)
    cfg = seal["config"]
    if (key not in inputs or name not in cfg["modes"] or not name.isidentifier() or cfg.get("oracle")
            or cfg["trace"] != source.TRACE or cfg["release"] is not False or cfg["legacy"] != legacy.config()):
        raise ValueError("Sai nguồn phát lại")
    case, entry = seal["index"][key], inputs[key]
    meta = case["meta"]
    if (meta != entry["meta"] or case["input"] != entry["trace"]
            or not meta["start"] <= start < stop <= meta["stop"]):
        raise ValueError("Khung ngoài phiên")
    file = case["files"][name]
    prediction = runtime.verify(root/key/(name+".json"), file["prediction"])
    direct = cfg.get("localInput") == "A01" and cfg["algorithm"] == "core2"
    if not direct and cfg["algorithm"] != "graph_duel":
        raise ValueError("Chỉ hỗ trợ đồ thị Duel và luồng trực tiếp")
    stream_path = root/key/(name+".jsonl.gz")
    values = list(manager.evidence_stream(stream_path, file["evidence"]))
    if len(prediction) != len(values) or len(values) != entry["frames"]:
        raise ValueError("Thiếu mốc")
    old_dump = None
    if direct:
        if cfg.get("evidenceVersion") != 2:
            raise ValueError("Bản cũ cần phát lại bằng commit đã tạo bằng chứng")
        decisions = root/key/(name+"-decisions.jsonl.gz")
        old_dump = list(manager.evidence_stream(decisions, file["audit"]["decisions"]))
    trail, output = {}, []
    with legacy.protected():
        stamp, cal, rig, support, topology = legacy.load()
        scope, cameras = source.profile(key, entry, cal, stamp)
        mode = cfg["modes"][name]
        delay = 0
        if direct:
            engine = pipeline.Pipeline(scope, guidance.Guidance(**mode["settings"]), stream.retail_support(rig, support))
        else:
            if name in manager.DELAYED:
                engine = tracklets.WindowGraph(scope, tracklets.WindowConfig(**mode))
                delay = engine.window
            elif mode is not None:
                engine = graph.Graph(scope, graph.GraphConfig(**mode))
            else:
                engine = None
            stripped = [[dict(x=x, y=y, sources=z) for x, y, z, l in row if l >= 0] for row in values]
            trail = events(stripped, meta, topology, file["prediction"])
        packets = source.stream(folder, key, entry, scope, cameras)
        for t, ((data, raw), future) in enumerate(tracklets.lookahead(packets, delay)):
            frame = t + scope.first_frame
            hints, detail, links = {}, [], ()
            expected = values[t]
            if direct:
                current = engine.step(frame, data)
                actual = stream.event(current)
                if (current.evidence() != expected or current.points() != prediction[t]
                        or json.loads(json.dumps(actual)) != old_dump[t]):
                    raise ValueError("Lệch luồng trực tiếp")
                links, hints, detail = current.edges, current.hints, actual["decisions"]
            elif engine:
                groups, links, _ = (engine.step_window(frame, data, future) if delay else engine.step(frame, data))
                if [[*g.xy, list(map(list, g.sources))] for g in groups] != [v[:3] for v in expected]:
                    raise ValueError("Lệch cạnh và tâm của đồ thị")
            if frame >= start:
                manager.restore(data, expected, robust=direct or name in manager.ROBUST)
                row = describe(frame, raw, data, expected, prediction[t], links, hints, detail, trail, t, focus)
                if row is not None:
                    if direct:
                        for g, support_row in zip(row["groups"], actual["support"], strict=True):
                            g["supportInput"] = support_row
                    output.append(row)
            if frame+1 == stop:
                break
    if runtime.pin(root/"seal.json") != sha or runtime.pin(stream_path) != file["evidence"]:
        raise ValueError("Bằng chứng thay đổi")
    if not output:
        raise ValueError("Không có ID trong đoạn")
    cfg = dict(scope=asdict(scope), source=sha, key=key, name=name, lookahead=delay,
               focus=focus, start=start, stop=stop, tool=runtime.pin(Path(__file__)))
    print(len(output), "khung", sum(len(row["nodes"]) for row in output), "nguồn")
    print(runtime.write(out, dict(config=cfg, release=False, frames=output)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("root", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    p.add_argument("--key", required=True, choices=source.RECORDS)
    p.add_argument("--arm", required=True)
    p.add_argument("--frames", type=int, nargs=2, required=True, metavar=("START", "STOP"))
    p.add_argument("--gid")
    args = p.parse_args()
    run(args.a01, args.root, args.pin, args.out, args.key, args.arm, *args.frames, args.gid)
