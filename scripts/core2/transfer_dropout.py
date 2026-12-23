"""EXT-D14. Mất camera trước khi chiếu, đánh giá trên cùng nhãn sàn và mật độ."""
import argparse
from collections import Counter
from pathlib import Path
from time import perf_counter

from . import runtime, transfer_check as qa, transfer_factors as factors

POLICY = qa.REPORT / "EXTERNAL_STRESS_PROTOCOL.md"
CAMS = tuple(range(1, 8))
CASES = {"full": (), **{"noC"+str(c): (c,) for c in CAMS},
         "noEven": (2, 4, 6), "noOdd": (1, 3, 5, 7)}
ARMS = ("duel", "fixed", "K01R", "K07", "K14R", "K19")
BANDS = ("0-19", "20-29", "30+")


def blackout(streams, missing):
    """Lỗi camera làm trống hai luồng đồng thời, không thay chiều dài hoặc đánh số lại."""
    qa.check(len(missing) == len(set(missing)) and set(missing) < streams.keys(), "Sai camera bị mất")
    lengths = {len(v) for seq in streams.values() for v in seq}
    qa.check(len(lengths) == 1 and 0 not in lengths, "Lệch đồng hồ")
    return {c: pair if c not in missing else ([[] for _ in pair[0]], [{} for _ in pair[1]])
            for c, pair in streams.items()}


def density(truth, rows, hits):
    counts = {k: Counter(frames=0, reference=0, predicted=0, tp=0, fp=0, fn=0,
                         adjacent=0, switches=0, absolute=0) for k in BANDS}
    prev = {}
    for ref, frame, matched in zip(truth, rows, hits, strict=True):
        n, p, tp = len(ref), len(frame), len(matched)
        values = counts[BANDS[int(n >= 20) + int(n >= 30)]]
        values.update(frames=1, reference=n, predicted=p, tp=tp, fp=p-tp, fn=n-tp, absolute=abs(p-n))
        links = {person: frame[j]["id"] for j, person in matched.items()}
        qa.check(len(links) == tp and links.keys() <= {r["id"] for r in ref}, "Khớp sàn không đơn trị")
        common = links.keys() & prev.keys()
        values.update(adjacent=len(common), switches=sum(links[k] != prev[k] for k in common))
        prev = links
    return [dict(band=k, **v, countMAE=v["absolute"]/v["frames"] if v["frames"] else None,
                 rate=v["switches"]/v["adjacent"] if v["adjacent"] else None) for k,v in counts.items()]


def evaluate(scoring, truth, rows, hz, clean):
    scores = scoring.floor(rows, truth, hz)
    people = {p: i for i, p in enumerate(sorted({r["id"] for f in truth for r in f}))}
    events, result = {}, {}
    for arm, pred in rows.items():
        s = scores[arm]
        hits = [scoring.core30_train.matches(f,g,t) for t, (f,g) in enumerate(zip(pred, truth, strict=True))]
        events[arm] = scoring.events(pred, hits)
        counts = density(truth, pred, hits)
        for field in ("reference","predicted","tp","fp","fn","adjacent","switches"):
            qa.check(s[field] == sum(r[field] for r in counts), "Sai tổng theo mật độ " + field)
        qa.check(abs(s["countMAE"]*len(truth)-sum(r["absolute"] for r in counts)) < 1e-7,
                 "Sai tổng sai số đếm")
        same = scoring.paired((clean or events)[arm], events[arm], people)
        for label, field in (("adjacent","switches"),("gap","changesAfterGap")):
            stats = same[label]
            qa.check(stats["appeared"] + stats["both"] + stats["afterOnlyChanges"] == s[field],
                     "Lệch mốc có khớp")
        result[arm] = dict(score=s, density=counts, versusClean=same)
    return events, result


def run(root, out):
    engine, trace = factors.start(True)
    from . import transfer_video, transfer_wild, transfer_integrity
    from scripts.g04_history_latency import peak_bytes
    base, subset, pin, baseline = factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json", pin)
    previous = runtime.verify(root/base/"metrics.json", baseline)
    qa.check(previous["seal"] == pin, "Sai điểm X03")
    extra = (trace, qa, factors, transfer_video, transfer_wild, transfer_integrity)
    scoring = trace.scoring

    def config():
        return dict(pipeline=scoring.config(Path(__file__), "wild", extra), parent=pin, scores=baseline,
                    policy=runtime.pin(POLICY), seed=22012, cases=CASES, arms=ARMS, release=False)

    out.mkdir(exist_ok=False, parents=True)
    cfg = config()
    policy = runtime.write(out/"config.json", cfg)
    begin = perf_counter()
    runs, diagnostics, records, times = {}, {}, {}, {}
    with factors.source(root, "wild", engine, source) as (scope, streams, proj, floor, labels, audit):
        qa.check(scope.cameras == CAMS and scope.fps == 2, "Sai phạm vi WILDTRACK")
        for key, removed in CASES.items():
            batch = engine.frames(scope, blackout(streams, removed), proj)
            outputs, info, times[key] = engine.run(scope, batch, floor=floor)
            if key == "full":
                scoring.verify(outputs, source["predictions"][subset])
                qa.check(info == source["diagnostics"][subset], "Sai đầu vào X03")
            expected = source["diagnostics"][subset]["cameras"]
            qa.check(info["ticks"] == 400 and info["kept"] == sum(expected[str(c)]["projected"]
                     for c in CAMS if c not in removed), "Đổi số nguồn ở góc hoạt động")
            for c in CAMS:
                current = info["cameras"][str(c)]
                qa.check(not any(current.values()) if c in removed else current == expected[str(c)],
                         "Đổi nguồn riêng theo camera")
            diagnostics[key] = info
            runs[key] = {k: outputs[k] for k in ARMS}
            print("Đã chạy", key, info["kept"], flush=True)
        pins = {k: scoring.pins(v) for k, v in runs.items()}
        seal = runtime.write(out/"seal.json", dict(policy=policy, predictions=pins,
                             diagnostics=diagnostics, release=False))
        print("Đã khóa", seal, flush=True)
        _, truth, _ = labels()
        qa.check(len(truth) == 400 and sum(map(len, truth)) == 9518, "Đổi mốc sàn")
        clean = None
        for key in CASES:
            rows = runs.pop(key)
            scoring.verify(rows, pins[key])
            events, stats = evaluate(scoring, truth, rows, scope.fps, clean)
            if key == "full":
                clean = events
                for arm in ARMS:
                    qa.check(stats[arm]["score"] == previous["scores"][subset][arm], "Khác điểm X03 "+arm)
            records[key] = stats
            scoring.verify(rows, pins[key])
            print("Đã chấm", key, [(k, round(stats[k]["score"]["idf1"], 4),
                  stats[k]["score"]["switches"]) for k in ("duel","K14R")], flush=True)
    qa.check(cfg == config() and runtime.pin(out/"seal.json") == seal, "Lệch niêm phong")
    runtime.write(out/"timing.json", dict(seconds=perf_counter()-begin, peakProcessBytes=peak_bytes(),
                  peakGPU=engine.wild.torch.cuda.max_memory_allocated(), timings=times, audit=audit))
    print(runtime.write(out/"metrics.json", dict(seal=seal, cases=records, release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    run(**vars(parser.parse_args()))
