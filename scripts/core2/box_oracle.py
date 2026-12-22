"""O02 · Tách thay hộp từng phần và bỏ hiệu chỉnh vị trí. Không xuất hộp tham chiếu."""
import argparse
from pathlib import Path

from scripts.core2 import oracle as o

runtime, audit, trace = o.runtime, o.audit, o.trace


def substitute(local, boxes, strict):
    modified = {c: [] for c in local}
    for t, (references, tags) in enumerate(zip(boxes, strict, strict=True)):
        for c in local:
            refs = {str(actor): box for actor, box in references[c].items()}
            row = []
            for k, *coords, score in local[c][t]:
                if (c, k) in tags:
                    coords = list(refs[tags[c, k]])
                    o.require(len(coords) == 4 and coords[2] > coords[0] and coords[3] > coords[1], "Hộp lỗi")
                row.append([k, *coords, score])
            modified[c].append(row)
    return modified


def proposals(local, rig, meta, adjusted, support):
    if adjusted:
        return [row for _, row in trace.source.proposals(local, rig, meta["start"])]
    rows = []
    for groups, features in o.engine.n.observations(rig, local):
        logits = support(features) if groups else []
        rows.append([dict(x=float(xy[0]), y=float(xy[1]), sources=list(map(list, keys)))
                     for (xy, keys), score in zip(groups, logits, strict=True) if score >= 0])
    return rows


def evaluate(a01, key, entry, out):
    local, rig, _, meta = o.run.inputs(key)
    o.require(meta == entry["meta"], "Phiên không khớp")
    local = trace.ledger.ordered(rig, local, entry["frames"])
    control = audit.read(a01 / key / "duel.json", entry["duel"])
    truth, boxes = o.metric.audit.references(key)
    tags = o.metric.audit.votes(local, boxes)
    strict = o.metric.alignment.reciprocal(local, boxes, tags)
    changed = substitute(local, boxes, strict)
    args = meta, truth, tags, strict
    base = o.metric.metric(control, *args)
    predict = o.engine.predictor("full", audit.read(o.engine.ft.OUT / "fit.json", trace.source.CORE["fit"]))
    _, links = trace.source.baseline.gt.tr.load("combined")
    results = {}
    for mode, source, adjusted in (("off", local, True), ("box", changed, True),
                                   ("raw", local, False), ("raw_box", changed, False)):
        rows = o.global_ids(proposals(source, rig, meta, adjusted, predict), meta, links)
        if mode == "off":
            o.require(runtime.digest(rows) == entry["duel"], "Thay đối chứng")
        trial = base if mode == "off" else o.metric.metric(rows, *args)
        m = trial[0]["metrics"]
        data = dict(trial[0], vsDuel=o.metric.contrast(base, trial), sourceChange=o.changes(rows, control))
        results[mode] = runtime.write(out / (key + "-" + mode + ".json"), data)
        print(key, mode, *(m[k] for k in ("idf1", "switches", "other", "missing", "strictMixed")), flush=True)
    return dict(files=results, boxes=sum(map(len, strict)))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    args = p.parse_args()
    o.engine.torch.set_num_threads(1)
    parent = audit.checked(args.a01)

    def settings():
        modules = (runtime, o, o.metric, trace.source, o.engine.e, o.engine.e.r, o.replay.camera)
        return dict(driver=runtime.pin(Path(__file__)), oracle=True, release=False, trace=audit.PIN,
                    dependencies={m.__name__: runtime.pin(Path(m.__file__)) for m in modules},
                    scoring=o.metric.dependencies(), residual=runtime.pin(o.engine.e.OUT / "best.pt"))

    spec = settings()
    args.out.mkdir(parents=True, exist_ok=False)
    report = {key: evaluate(args.a01, key, entry, args.out) for key, entry in parent["index"].items()}
    o.require(spec == settings() and parent == audit.checked(args.a01), "Trôi mã hoặc đầu vào")
    print(runtime.write(args.out / "seal.json", dict(config=spec, results=report)))


if __name__ == "__main__":
    main()
