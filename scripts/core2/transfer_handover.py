"""EXT-D11. Đổi tập góc khớp và tính nhất quán của mã, không ghi mã ra ngoài."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_factors as factors, transfer_gaps as gaps

POLICY = qa.REPORT / "EXTERNAL_HANDOVER_PROTOCOL.md"
D7 = "a48c58a4c11c34f04408615524ef3d93924c99b7420ddfa893383ec3d854d1c4"
ARMS = ("duel", "K01R", "K14R", "K19", "fixed", "graph_mean_duel", "duel_K19")
TYPES = ("disjoint", "cameraOnly", "tracklet")
STATES = ("consistent", "contaminated", "split", "disconnected")


def pairs(n):
    return n * (n - 1) // 2


def ratio(a, b):
    return a / b if b else None


def snapshot(frame, owner, stable=False):
    """Tính cặp khác camera bằng hai bảng tần số trên cùng tập hộp khớp."""
    people, codes = defaultdict(Counter), defaultdict(Counter)
    tokens = defaultdict(dict)
    weak = set()
    for camera, rows in frame.items():
        used = set()
        for person, (token, strong) in rows.items():
            if stable and not strong:
                continue
            gid = owner[token]
            qa.check(camera == token[0] and gid not in used, "Trùng mã trong một góc")
            used.add(gid)
            people[person][gid] += 1
            codes[gid][person] += 1
            tokens[person][camera] = token
            if not strong:
                weak.add(person)
    true = sum(pairs(n) for hist in people.values() for n in hist.values())
    target = sum(pairs(hist.total()) for hist in people.values())
    predicted = sum(pairs(hist.total()) for hist in codes.values())
    mixed = {k for k, hist in codes.items() if len(hist) > 1}
    stats = Counter(hits=sum(v.total() for v in people.values()), actorTicks=len(people),
                    multi=sum(v.total() > 1 for v in people.values()),
                    split=sum(len(v) > 1 for v in people.values()), codes=len(codes), mixed=len(mixed),
                    affected=sum(bool(mixed.intersection(v)) for v in people.values()),
                    tp=true, fn=target - true, fp=predicted - true)
    qa.check(min(stats.values()) >= 0 and stats["split"] <= stats["multi"], "Sai mẫu số cùng mốc")
    return stats, tokens, people, mixed, weak


def category(left, right, start, stop):
    common = left.keys() & right.keys()
    if not common:
        return "disjoint"
    if any(left[c] == right[c] and start[left[c]] == stop[right[c]] for c in common):
        return "tracklet"
    return "cameraOnly"


def status(first, last, conflicts):
    common = first.keys() & last.keys()
    if not common:
        return "disconnected"
    if len(first) > 1 or len(last) > 1:
        return "split"
    return "contaminated" if common & conflicts else "consistent"


def outcomes(hits, starts, owner):
    totals = {"full": Counter(), "stable": Counter()}
    links = defaultdict(dict)
    previous = None
    for t, (frame, ids, epochs) in enumerate(zip(hits, owner, starts, strict=True)):
        full, points, codes, mixed, weak = snapshot(frame, ids)
        totals["full"].update(full)
        totals["stable"].update(snapshot(frame, ids, True)[0])
        if previous is not None:
            old, before, conflicts, poor, begin = previous
            for person in points.keys() & old.keys():
                transition = category(old[person], points[person], begin, epochs)
                state = status(before[person], codes[person], mixed | conflicts)
                links["full", transition][person, t] = state
                if person not in weak and person not in poor:
                    links["stable", transition][person, t] = state
        previous = points, codes, mixed, weak, epochs
    return totals, links


def compare(base, current):
    qa.check(base.keys() == current.keys(), "Sai cơ hội chuyển góc")
    counts = Counter(current.values())
    by_person = Counter()
    lost = gained = 0
    for key, before in base.items():
        delta = int(current[key] == "consistent") - int(before == "consistent")
        by_person[key[0]] += delta
        lost += delta < 0
        gained += delta > 0
    n = len(current)
    qa.check(sum(counts[k] for k in STATES) == n and
             counts["consistent"] - list(base.values()).count("consistent") == gained - lost,
             "Lệch phân hoạch nhất quán")
    return dict(opportunities=n, **{k: counts[k] for k in STATES},
                rate=ratio(counts["consistent"], n), lost=lost, gained=gained, people=len(by_person),
                improved=sum(v > 0 for v in by_person.values()), worse=sum(v < 0 for v in by_person.values()),
                unchanged=sum(v == 0 for v in by_person.values()))


def measure(hits, starts, owners):
    concurrent, transitions = [], []
    expected, control = outcomes(hits, starts, owners["duel"])
    for arm, owner in owners.items():
        totals, links = outcomes(hits, starts, owner)
        for rule, values in totals.items():
            before = expected[rule]
            qa.check(all(values[k] == before[k] for k in ("multi", "actorTicks", "hits")) and
                     values["tp"] + values["fn"] == before["tp"] + before["fn"], "Sai tập khớp")
            concurrent.append(dict(arm=arm, rule=rule, **values,
                                   precision=ratio(values["tp"], values["tp"] + values["fp"]),
                                   recall=ratio(values["tp"], values["tp"] + values["fn"])))
            for key in TYPES:
                transitions.append(dict(arm=arm, rule=rule, group=key,
                                        **compare(control[rule, key], links[rule, key])))
    return concurrent, transitions


def run(root, out):
    engine, trace = factors.start(True)
    from . import transfer_boxes as boxes, transfer_video, transfer_wild, transfer_integrity, transfer_gap_events
    from scripts.g04_history_latency import peak_bytes
    base, _, pin, _ = factors.BASE["wild"]
    source = runtime.verify(root / base / "seal.json", pin)
    previous = runtime.verify(root / "EXT-D7a/metrics.json", D7)
    parent = runtime.verify(root / "EXT-D7a/seal.json", previous["seal"])
    d5 = runtime.verify(root / "EXT-D5a/metrics.json", gaps.D5)
    extra = (trace, trace.pair_index, trace.pairs, boxes, qa, gaps, factors, transfer_video,
             transfer_wild, transfer_integrity, transfer_gap_events)

    def config():
        return dict(pipeline=trace.scoring.config(Path(__file__), "wild", extra), seed=22012,
                    parent=D7, boxes=gaps.D5, policy=runtime.pin(POLICY), release=False)

    out.mkdir(parents=True, exist_ok=False)
    cfg = config()
    policy = runtime.write(out / "config.json", cfg)
    begin = perf_counter()
    with factors.source(root, "wild", engine, source) as (scope, streams, proj, floor, labels, audit):
        data = [{o.sample.token: o for o in f} for f in engine.frames(scope, streams, proj)]
        rows, _, _ = engine.run(scope, [tuple(f.values()) for f in data], floor=floor)
        rows.update(factors.factorial(engine, trace, scope, data, floor)[0])
        trace.scoring.verify(rows, parent["predictions"])
        starts = [{k: o.start for k, o in f.items()} for f in data]
        stamp = runtime.digest([[(*k, v) for k, v in f.items()] for f in starts])
        seal = runtime.write(out / "seal.json", dict(policy=policy, starts=stamp,
                             predictions=parent["predictions"], release=False))
        print("Đã khóa", seal, flush=True)
        projected = [{k for k, o in f.items() if o.sample.xy is not None} for f in data]
        owners = {k: boxes.keys(rows[k], projected) for k in ARMS}
        _, _, views = labels()
        refs = [trace.camera_boxes(v, streams) for v in views]
        table, hits = gaps.pack(boxes, trace, streams, refs, projected)
        index = transfer_gap_events.groups(transfer_gap_events.pairs(hits, refs))
        for arm, owner in owners.items():
            qa.check(gaps.per_arm(boxes, table, owner, index) == previous["scores"][arm], "Lệch D7")
        concurrent, transitions = measure(hits, starts, owners)
        for item in concurrent:
            if item["rule"] == "full":
                qa.check(item["hits"] == d5["scores"]["duel"]["tp"], "Lệch D5")
        trace.scoring.verify(rows, parent["predictions"])
    qa.check(cfg == config() and runtime.pin(out / "seal.json") == seal, "Lệch niêm phong")
    runtime.write(out / "timing.json", dict(seconds=perf_counter() - begin, peakProcessBytes=peak_bytes(),
                                           peakGPU=engine.wild.torch.cuda.max_memory_allocated(), audit=audit))
    print(runtime.write(out / "metrics.json", dict(seal=seal, concurrent=concurrent,
                                                  transitions=transitions, release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    run(**vars(parser.parse_args()))
