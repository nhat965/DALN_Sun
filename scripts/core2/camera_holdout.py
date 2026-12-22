"""D08. Đối chiếu D16 và góc còn lại. Chỉ dùng sau niêm phong, không ghi điểm tham chiếu."""
import argparse
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from math import dist
from pathlib import Path
from statistics import median

from . import diagnostics, intervals, runtime, score, retail_geometry

TRIAL = "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f"
BEFORE = "641725d47f0bba9571c8ef314a3fbb8a174945f7f3c16ee91de1edffdf73db5f"


def hypotheses(obs, camera):
    foot, head = retail_geometry.intersection(camera, obs)
    ideas = dict(adjusted=tuple(obs["projected"][:2]))
    if foot is not None:
        ideas["foot"] = foot[0]
    if head is not None:
        ideas["head"] = head[0]
    return ideas


def distances(ideas, anchors, xy):
    error = {kind: dist(value, xy) for kind, value in ideas.items()}
    error["best"] = min(error.values())
    if anchors:
        center = tuple(median(x) for x in zip(*anchors, strict=True))
        choice = min(ideas, key=lambda z: dist(center, ideas[z]))
        error.update(others=dist(center, xy), selected=error[choice],
                     radius=max(dist(center, pt) for pt in anchors))
    return error


def temporal(times, t, hz):
    before, after = bisect_left(times, t)-1, bisect_right(times, t)
    return before >= 0 and t-times[before] <= 3*hz, after < len(times) and times[after]-t <= 3*hz


def anchors_for(token, votes, kept, obs):
    """Cấm toàn camera đang xét, không chỉ chính local ID."""
    return [obs[u]["projected"][:2] for u, who in votes.items()
            if who == votes[token] and u[0] != token[0] and u in kept]


def measure(source, k, entry, frames, cameras, truth, labels):
    history = intervals.history(source/k/"source.jsonl.gz", entry["meta"])
    hz = entry["meta"]["fps"]
    live, segments = [], defaultdict(list)
    for t, (row, starts) in enumerate(zip(frames, history, strict=True)):
        keys = {tuple(z) for p in row for z in p["sources"]}
        if len(keys) != sum(len(p["sources"]) for p in row):
            raise ValueError("Nguồn trùng")
        for token in keys:
            segments[token, starts[token]].append(t)
        live.append(keys)
    counts = defaultdict(Counter)
    errors = defaultdict(lambda: defaultdict(list))
    all_near = set()
    stream = diagnostics.trace.stream(source, k, entry)
    for t, (raw, tags, gt, frame, kept, start) in enumerate(zip(stream, labels, truth, frames, live, history, strict=True)):
        current = {(v["camera"], v["local"]): v for v in raw["observations"]}
        positions = {str(g["id"]): (g["x"], g["y"]) for g in gt}
        hit = {str(v) for v in score.metric.audit.matches(frame, gt, t).values()}
        if raw["t"] != t or not kept <= current.keys() or not tags.keys() <= current.keys():
            raise ValueError("Nguồn khác A01")
        for token, obs in current.items():
            c, local = token
            outcome = "outside" if obs["projected"] is None else "accepted" if token in kept else "support"
            ctr = counts[c, outcome]
            ctr["local"] += 1
            actor = tags.get(token)
            ctr["voted"] += int(actor is not None)
            ctr["unknown"] += int(actor is None)
            if actor not in positions or outcome == "outside":
                continue
            ctr["reference"] += 1
            xy = positions[actor]
            anchors = anchors_for(token, tags, kept, current)
            choices = hypotheses(obs, cameras[c])
            miss = actor not in hit
            values = distances(choices, anchors, xy)
            near = values["adjusted"] <= .5
            size = min(2, len(anchors))
            ctr[f"anchors{size}"] += 1
            ctr["miss"] += int(miss)
            ctr["withinHalf"] += int(near)
            ctr["hasAcceptedOtherVote"] += int(size > 0)
            if miss:
                ctr["missWithNearAlternative"] += int(values["best"] <= .5 and not near)
                ctr["missUnseenAtHalf"] += int(values["best"] > .5)
            if outcome == "support":
                before, after = temporal(segments[token, start[token]], t, hz)
                if miss and near:
                    all_near.add((t, actor))
                    ctr["nearUnmatched"] += 1
                    ctr[f"nearAnchors{size}"] += 1
                    ctr["nearPast"] += int(before)
                    ctr["nearFuture"] += int(after)
                    ctr["nearBoth"] += int(before and after)
                    ctr["nearNone"] += int(not (before or after or size))
                    ctr["nearEither"] += int(before or after)
                    ctr["nearTemporalOnly"] += int(not size and (before or after))
                    ctr["nearSameFrameOnly"] += int(size > 0 and not before and not after)
            for subset in ["all", f"anchors{size}"] + (["miss"] if miss else []):
                bank = errors[c, outcome, subset]
                for name, val in values.items():
                    bank[name].append(val)
                if size:
                    bank["helped"].append(int(values["selected"] < values["adjusted"]-1e-9))
                    bank["harmed"].append(int(values["selected"] > values["adjusted"]+1e-9))
    report = {}
    for c in cameras:
        for outcome in ("outside", "accepted", "support"):
            co = counts[c, outcome]
            if co["local"] != co["voted"]+co["unknown"]:
                raise ValueError("Thiếu đối tượng")
            if outcome != "outside" and co["reference"] != sum(co[f"anchors{n}"] for n in range(3)):
                raise ValueError("Thiếu mẫu khác camera")
            if (outcome == "support" and (co["nearUnmatched"] != sum(co[f"nearAnchors{n}"] for n in range(3))
                    or co["nearEither"] + co["nearSameFrameOnly"] + co["nearNone"] != co["nearUnmatched"])):
                raise ValueError("Sai phân rã cơ hội")
            portions = {}
            for subset in ("all", "anchors0", "anchors1", "anchors2", "miss"):
                portions[subset] = {name: sum(vals) if name in ("helped", "harmed") else diagnostics.stats(vals)
                                    for name, vals in errors[c, outcome, subset].items()}
            report.setdefault(c, {})[outcome] = dict(counts=co, errors=portions)
    return dict(cameras=report, distinctNearMisses=len(all_near))


def run(a01, root, out):
    score.audit.driver.engine.torch.set_num_threads(1)
    trial, entry = score.validate(a01, root/"K01R", TRIAL, "core2")
    old = runtime.verify(root/"D03"/"seal.json", BEFORE)
    _, pins, cal = diagnostics.engine.m.read_source()
    cameras = retail_geometry.cameras(cal)
    result = {}
    spec = score.settings()
    for k, detail in entry.items():
        meta, truth, _, votes = score.metric.cohort(k)
        if (meta != detail["meta"] or meta["calibration"] != pins["calibration"].sha256
                or trial["index"][k]["meta"] != meta):
            raise ValueError("Sai bản hiệu chuẩn")
        known = runtime.verify(root/"D03"/(k+".json"), old["files"][k])
        data = result[k] = {}
        for name in ("duel", "joint_causal"):
            row = (runtime.verify(a01/k/"duel.json", detail["duel"]) if name == "duel" else
                   runtime.verify(root/"K01R"/k/"control.json", trial["index"][k]["files"]["control"]["prediction"]))
            report = data[name] = measure(a01, k, detail, row, cameras, truth, votes)
            for c in cameras:
                counts = report["cameras"][c]["support"]["counts"]
                if name == "duel":
                    before = known["cameras"][str(c)]["stages"]["support"]["counts"]
                    for field in ("local", "voted", "nearUnmatched", "hasAcceptedOtherVote", "reference"):
                        if counts[field] != before.get(field, 0):
                            raise ValueError("Sai đối chứng D03 "+field)
                print(k, name, c, *(counts[z] for z in ("nearUnmatched", "nearAnchors0", "nearAnchors1",
                      "nearAnchors2", "nearBoth", "nearTemporalOnly", "nearNone")), flush=True)
    if spec != score.settings() or score.validate(a01, root/"K01R", TRIAL, "core2")[0] != trial:
        raise ValueError("Đổi bộ chấm hoặc đầu vào")
    print(runtime.write(out, dict(scoring=spec, code=runtime.pin(Path(__file__)), results=result, oracle=True,
                                  release=False, baseline=BEFORE, trial=TRIAL)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "root", "out"):
        p.add_argument(arg, type=Path)
    run(**vars(p.parse_args()))
