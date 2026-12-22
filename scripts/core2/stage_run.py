"""K17. Phát lại có sổ độc lập cho phân hoạch, lọc, tâm và đường đi."""
from collections import Counter
from pathlib import Path
from time import perf_counter

from packages.core2 import stages
from . import chain, intervals, legacy, runtime, stream
from scripts.g04_history_latency import summarize


def capture(result):
    members = [g.sources for g in result.groups]
    centers = [(g.xy, g.covariance.xx, g.covariance.xy, g.covariance.yy, g.spread) for g in result.groups]
    return runtime.digest(members), runtime.digest((members, result.support_centers, result.scores)), runtime.digest(
        (members, centers))


def summarize_stages(snapshots):
    return dict(zip(("grouping", "support", "fusion"),
                    [runtime.digest(c) for c in zip(*snapshots, strict=True)], strict=True))


def replay(folder, mode, scope, entry, read, models, transform, engine):
    live, offline = mode+"_live", mode+"_offline"
    rows, groups, joint, frames, starts = [], [], [], [], []
    elapsed, stats, snapshots, changes = [], Counter(), [], 0
    begin = perf_counter()
    trace_path, decision_path = folder/(live+".jsonl.gz"), folder/(live+"-decisions.jsonl.gz")
    with legacy.trace.output_trace(trace_path) as trace, legacy.trace.output_trace(decision_path) as events:
        for i, (old, choices) in enumerate(read):
            t = scope.first_frame+i
            start = perf_counter()
            changed = transform.step(t, old, choices, "control" if mode=="control" else "views")
            target, result = engine.step(t, old, choices, changed, transform.pending[1])
            rows.append(result.points())
            elapsed.append(1000*(perf_counter()-start))
            transform.record(t, old, changed)
            snapshots.append(capture(result))
            changes += sum(a.sample.xy != b.sample.xy for a,b in zip(old, changed, strict=True))
            stats.update(stream.counters(result))
            stats["changedXY"] += sum(a.sample.xy != b.sample.xy for a,b in zip(old,target,strict=True))
            stats["observations"] += len(target)
            joint.append([g.point() for g, v in zip(result.groups, result.scores, strict=True) if v>=0])
            groups.append(result.evidence())
            frames.append({o.sample.token:o for o in target})
            starts.append({o.sample.token:o.start-scope.first_frame for o in target})
            chain.write_line(trace, groups[-1])
            chain.write_line(events, stream.event(result))
    if (len(rows) != entry["frames"] or transform.frames != entry["frames"] or transform.pending is not None
            or (not engine.route.fusion and stats["changedXY"])):
        raise ValueError("Số khung hoặc tọa độ cuối sai")
    stats.update(engine.manager.lifecycle)
    for row in rows:
        legacy.trace.run.model.check_frame(row)
    streamed = dict(prediction=runtime.write(folder/(live+".json"),rows), evidence=runtime.pin(trace_path),
                    audit=dict(decisions=runtime.pin(decision_path)), counts=stats)
    timing = dict(compute=dict(summarize(elapsed),totalMs=sum(elapsed)),fpsCompute=len(elapsed)*1000/sum(elapsed),
                  withAuditAndRead=perf_counter()-begin)
    finished, log, transitions, proof, extra = chain.refine(rows, joint, groups, frames, starts, entry["meta"], models)
    output_trace = folder/(offline+".jsonl.gz")
    intervals.evidence_copy(trace_path,output_trace,streamed["evidence"])
    revised = dict(prediction=runtime.write(folder/(offline+".json"),finished), evidence=runtime.pin(output_trace),
                   counts=dict(kept=stats["kept"], changedXY=stats["changedXY"], observations=stats["observations"],
                               changed=sum(len(q["applied"]) for q in log)),
                   segments=runtime.write(folder/(offline+"-segments.json"),log),
                   transitions=runtime.write(folder/(offline+"-transitions.json"),transitions),
                   decisions=runtime.write(folder/(offline+"-moves.json"),proof))
    summary = summarize_stages(snapshots)
    print(folder.name, mode, stats["kept"], streamed["prediction"][:12], revised["prediction"][:12],flush=True)
    activity = dict(interpolated=transform.applied, changed=changes,
                    grouping=changes if engine.route.grouping else 0,
                    support=changes if engine.route.support else 0,
                    fusion=changes if engine.route.fusion else 0)
    return {live:streamed,offline:revised}, {live:timing,offline:extra}, summary, activity


def validate_activity(files, activity, n):
    expected = activity["views"]["changed"]
    if (type(expected) is not int or type(n) is not int or not 0 <= expected <= n or
            set(files) != {m+"_"+p for m in activity for p in ("live", "offline")}):
        raise ValueError("Thiếu bộ đếm các tầng")
    for mode, record in activity.items():
        route = stages.ROUTES[mode]
        if (any(type(v) is not int for v in record.values()) or record != dict(interpolated=0 if mode=="control" else n, changed=0 if mode=="control" else expected,
                           grouping=expected*route.grouping, support=expected*route.support,
                           fusion=expected*route.fusion) or
                any(files[mode+"_"+t]["counts"]["changedXY"] != record["fusion"] for t in ("live", "offline"))):
            raise ValueError("Sai số điểm thay đổi theo tầng")


def compare_arms(files, marks, routes=stages.ROUTES):
    """Từng cặp can thiệp chỉ được thay thành phần khai báo."""
    if (len(marks)<2 or not set(marks)<=routes.keys() or "control" not in marks or
            set(files)!={k+"_"+p for k in marks for p in ("live","offline")}):
        raise ValueError("Thiếu cặp đối chiếu")
    seen = {}
    for mode, stamp in marks.items():
        r = routes[mode]
        signature = {"grouping": (r.grouping,), "support": (r.grouping, r.support),
                     "fusion": (r.grouping, r.fusion)}
        if stamp.keys() != signature.keys():
            raise ValueError("Thiếu băm trung gian")
        for label, key in signature.items():
            if not stamp[label] or seen.setdefault((label,key), stamp[label]) != stamp[label]:
                raise ValueError("Thành phần không can thiệp bị thay đổi "+label)
        if mode!="control":
            pin = files[mode+"_live"]["position"]
            if not pin or seen.setdefault("position", pin) != pin:
                raise ValueError("Điểm nội suy đã thay giữa các ô")
