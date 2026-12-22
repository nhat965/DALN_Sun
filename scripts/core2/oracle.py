"""O01 · Can thiệp có tham chiếu, chỉ xuất số liệu tổng hợp. Cấm dùng để suy luận."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
from unittest.mock import patch

from scripts.core2 import runtime

runtime.bootstrap()
from scripts import phase2_regroup as replay
from scripts.simulation.market_ai_release import require

trace, audit, run, engine = replay.trace, replay.audit, replay.run, replay.engine
metric = audit.metric
np = engine.n.np
MODES = ("off", "local_mask", "local", "local_bracket", "raw_box", "projection_fixed", "projection", "split",
         "regroup", "center", "adjacent", "identity")


def split_group(tokens, tags):
    """Giữ nguyên nhóm thuần. Không quyết định thay nguồn chưa có phiếu khi nhóm lẫn."""
    parts = defaultdict(list)
    for z in tokens:
        parts[tags.get(z)].append(z)
    return list(parts.values()) if len(set(parts) - {None}) > 1 else [tokens]


def partitions(entry, tags, mode):
    old = [list(map(tuple, g["sources"])) for g in entry["groups"]]
    if mode == "split":
        blocks = [chunk for group in old for chunk in split_group(group, tags)]
    elif mode == "regroup":
        # Gom đúng các cặp đã có phiếu. Nguồn chưa biết giữ liên kết cũ với nhau.
        labeled, blocks = defaultdict(list), []
        for group in old:
            unknown = []
            for z in group:
                if z in tags:
                    labeled[tags[z]].append(z)
                else:
                    unknown.append(z)
            if unknown:
                blocks.append(unknown)
        blocks.extend(labeled.values())
    else:
        blocks = old
    before = Counter(z for group in old for z in group)
    after = Counter(z for group in blocks for z in group)
    require(before == after and all(v == 1 for v in after.values()), "Mất hoặc nhân bản nguồn")
    require(all(len(b) == len({c for c, _ in b}) for b in blocks), "Trùng camera")
    return sorted(tuple(sorted(b)) for b in blocks)


def project(entry, tags, gt, mode):
    pts = {}
    for o in entry["observations"]:
        z = o["camera"], o["local"]
        if o["projected"] is None:
            continue
        x, y, w = o["projected"]
        if mode in ("projection", "projection_fixed") and tags.get(z) in gt:
            x, y = gt[tags[z]]
        pts[z] = np.asarray([x, y]), w
    return pts


def centroid(pts, members):
    xy, weights = zip(*(pts[z] for z in members), strict=True)
    return np.average(xy, axis=0, weights=weights), members


def original(entry):
    return [dict(x=g["x"], y=g["y"], sources=g["sources"]) for g in entry["groups"] if g["logit"] >= 0]


def retoken(row, tags):
    """Chỉ đổi khóa trong bộ nhớ, phục hồi khóa gốc trước khi chấm."""
    table, result = {}, []
    for item in row:
        sources = []
        for c, k in item["sources"]:
            new = (c, "v:" + tags[c, k] if (c, k) in tags else "u:" + k)
            require(new not in table, "Xung đột nguồn")
            table[new] = [c, k]
            sources.append(list(new))
        result.append(dict(item, sources=sources))
    return result, table


def replace_projection(entry, points):
    # Bộ chấm support cần cả các hộp có tia không giao sàn hợp lệ.
    result = []
    for o in entry["observations"]:
        z = o["camera"], o["local"]
        require((o["projected"] is None) == (z not in points), "Thay miền chiếu")
        if z in points:
            xy, w = points[z]
            o = dict(o, projected=[*xy, w])
        result.append(o)
    return dict(entry, observations=result)


def bracket(raw, strict):
    """Đối chứng nội suy ngoại tuyến. Chỉ bắc cầu giữa hai phiếu giống nhau của cùng track liên tục."""
    out = [dict(tags) for tags in strict]
    seen = {}
    for t, (entry, tags) in enumerate(zip(raw, strict, strict=True)):
        present = {(o["camera"], o["local"]) for o in entry["observations"]}
        seen = {z: v for z, v in seen.items() if z in present}
        for z, actor in tags.items():
            if z in seen and seen[z][1] == actor:
                for k in range(seen[z][0] + 1, t):
                    if actor not in {a for (c, _), a in out[k].items() if c == z[0]}:
                        out[k][z] = actor
            seen[z] = t, actor
    return out


def intervention(entry, tags, gt, refs, mode, rig, frame, predict):
    original_row = original(entry)
    if mode == "off":
        return original_row
    if mode == "raw_box":
        modified = {}
        for c, items in frame.items():
            boxes = {str(a): b for a, b in refs[c].items()}
            modified[c] = [[k, *boxes[tags[c, k]], s] if (c, k) in tags else [k, *coords, s]
                           for k, *coords, s in items]
        grouped, features = next(engine.n.observations(rig, {c: [f] for c, f in modified.items()}))
        scores = predict(features) if grouped else []
        return [dict(x=float(xy[0]), y=float(xy[1]), sources=list(map(list, z)))
                for (xy, z), s in zip(grouped, scores, strict=True) if s >= 0]
    points = project(entry, tags, gt, mode)
    if mode in ("projection_fixed", "center"):
        result = []
        for p in original_row:
            sources = tuple(map(tuple, p["sources"]))
            if mode == "center":
                actors = {tags.get(z) for z in sources}
                if len(actors) != 1 or next(iter(actors)) not in gt:
                    result.append(p)
                    continue
                xy = gt[next(iter(actors))]
            else:
                xy = centroid(points, sources)[0]
            result.append(dict(p, x=float(xy[0]), y=float(xy[1])))
        return result
    if mode == "projection":
        block = engine.n.f.group([(z, xy, w) for z, (xy, w) in points.items()])
        altered = replace_projection(entry, points)
    else:
        members = partitions(entry, tags, mode)
        if members == partitions(entry, {}, "off"):
            return original_row
        block = [centroid(points, b) for b in members]
        altered = entry
    groups = replay.corrected(altered, rig, frame, block, predict)
    require(Counter(z for _, part in block for z in part) == Counter(points.keys()), "Phân hoạch sai")
    return original(dict(groups=groups))


def global_ids(rows, meta, links):
    groups = [[(np.asarray((p["x"], p["y"])), tuple(map(tuple, p["sources"])))
               for p in row] for row in rows]
    with patch.object(engine.e, "START", meta["start"]):
        prior = replay.camera.temporal(groups)
    paired = run.paired(rows, prior)
    return run.model.g04_main.replay(paired, meta["fps"], links, mode="duel")[0]


def identity_oracle(control, pairs, bridge):
    memory, result = {}, []
    for t, (frame, hits) in enumerate(zip(control, pairs, strict=True)):
        row = []
        for i, p in enumerate(frame):
            actor = hits.get(i)
            code = "O%d.%d" % (t, i)
            if actor is not None:
                if actor in memory and (bridge or memory[actor][0] == t - 1):
                    code = memory[actor][1]
                memory[actor] = t, code
            row.append(dict(p, id=code))
        result.append(row)
    return result


def predict_mode(mode, ctx, control, matches, predict, links):
    local, rig, meta, raw, truth, boxes, strict = ctx
    if mode in ("adjacent", "identity"):
        return identity_oracle(control, matches, mode == "identity")
    inputs, remap = [], []
    tokens = bracket(raw, strict) if mode == "local_bracket" else strict
    for t, entry in enumerate(raw):
        if mode.startswith("local"):
            labels = {z: z[1] for z in strict[t]} if mode == "local_mask" else tokens[t]
            row, table = retoken(original(entry), labels)
            remap.append(table)
        else:
            gt = {str(p["id"]): (p["x"], p["y"]) for p in truth[t]}
            frame = {c: v[t] for c, v in local.items()}
            row = intervention(entry, strict[t], gt, boxes[t], mode, rig, frame, predict)
        inputs.append(row)
    result = global_ids(inputs, meta, links)
    if mode.startswith("local"):
        for row, table in zip(result, remap, strict=True):
            for p in row:
                p["sources"] = [table[tuple(z)] for z in p["sources"]]
    return result


def coverage(data, strict, truth):
    counts = Counter()
    for entry, tags, actual in zip(data, strict, truth, strict=True):
        ids = {str(p["id"]) for p in actual}
        counts["reference"] += len(actual)
        counts["local"] += len(entry["observations"])
        counts["strict"] += len(tags)
        for o in entry["observations"]:
            if o["projected"] is None:
                continue
            counts["projected"] += 1
            counts["projectedKnown"] += tags.get((o["camera"], o["local"])) in ids
        for g in original(entry):
            actors = {tags.get(tuple(z)) for z in g["sources"]}
            counts["published"] += 1
            counts["pureAndKnown"] += len(actors) == 1 and next(iter(actors)) in ids
    return dict(counts)


def changes(rows, control):
    counts = Counter()
    for a, b in zip(rows, control, strict=True):
        left, right = run.model.check_frame(a), run.model.check_frame(b)
        counts["added"] += len(left - right)
        counts["removed"] += len(right - left)
        counts["changedFrames"] += a != b
        counts["retained"] += len(left)
    return dict(counts)


def evaluate(folder, key, entry, modes, out):
    local, rig, _, meta = run.inputs(key)
    local = trace.ledger.ordered(rig, local, entry["frames"])
    require(meta == entry["meta"], "Phiên không khớp")
    data = list(trace.stream(folder, key, entry))
    control = audit.read(folder / key / "duel.json", entry["duel"])
    truth, boxes = metric.audit.references(key)
    tags = metric.audit.votes(local, boxes)
    strict = metric.alignment.reciprocal(local, boxes, tags)
    ctx = local, rig, meta, data, truth, boxes, strict
    args = meta, truth, tags, strict
    predict = engine.predictor("full", audit.read(engine.ft.OUT / "fit.json", trace.source.CORE["fit"]))
    _, links = trace.source.baseline.gt.tr.load("combined")
    results = {}
    info = coverage(data, strict, truth)
    base = metric.metric(control, *args)
    ceiling = 2 * base[0]["metrics"]["tp"] / (info["published"] + info["reference"])
    for mode in modes:
        trial = predict_mode(mode, ctx, control, base[1], predict, links)
        diff = changes(trial, control)
        if mode == "off":
            require(runtime.digest(trial) == entry["duel"], "Đối chứng khác byte")
            score = base
        else:
            score = metric.metric(trial, *args)
        if mode.startswith("local") or mode in ("projection_fixed", "center", "identity", "adjacent"):
            require(diff["added"] == diff["removed"] == 0, "Lệch tập quan sát")
        m = score[0]["metrics"]
        if mode == "identity":
            require(score[1] == base[1] and abs(m["idf1"] - ceiling) < 1e-10, "Sai trần ID")
        if mode in ("split", "regroup"):
            require(m["strictMixed"] == 0, "Vẫn còn lẫn sau can thiệp")
        item = dict(score[0], sourceChange=diff, vsDuel=metric.contrast(base, score))
        results[mode] = runtime.write(out / (key + "-" + mode + ".json"), item)
        print(key, mode, *(m[k] for k in ("idf1", "switches", "other", "missing", "strictMixed")), flush=True)
    return dict(coverage=info, fixedPairsCeiling=ceiling, files=results)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--keys", choices=trace.KEYS, nargs="+", default=trace.KEYS)
    p.add_argument("--arms", choices=MODES[1:], nargs="+", default=MODES[1:])
    args = p.parse_args()
    engine.torch.set_num_threads(1)
    modes = ("off", *args.arms)
    require(len(set(modes)) == len(modes) and len(set(args.keys)) == len(args.keys), "Trùng nhánh")
    parent = audit.checked(args.a01)

    def settings():
        code = (runtime, replay, replay.camera, audit, metric, run.model.g04_main)
        return dict(oracle=True, release=False, labels="reconstructed", trace=audit.PIN, modes=modes,
                    driver=runtime.pin(Path(__file__)), scoring=metric.dependencies(),
                    dependencies={m.__name__: runtime.pin(Path(m.__file__)) for m in code})

    config = settings()
    args.out.mkdir(parents=True, exist_ok=False)
    results = {key: evaluate(args.a01, key, parent["index"][key], modes, args.out) for key in args.keys}
    require(parent == audit.checked(args.a01) and config == settings(), "Đổi đầu vào hoặc mã")
    print(runtime.write(args.out / "seal.json", dict(config=config, results=results)))


if __name__ == "__main__":
    main()
