"""X01 · Đổi cửa sổ bằng chứng trước G04. Chỉ dùng để chẩn đoán hồi cứu, không đọc nhãn."""
import argparse
import gzip
import json
from pathlib import Path

from scripts.core2 import legacy, runtime, source


def accepted(row):
    return [dict(x=x, y=y, sources=z) for x, y, z, logit in row if logit >= 0]


def transfer(row, other, mode):
    if mode == "all":
        return other
    if mode not in ("center", "support", "membership"):
        raise ValueError("Sai can thiệp")
    key = lambda z: tuple(sorted(map(tuple, z)))
    if mode == "membership":
        # Thay thành viên và các nhóm nảy sinh, giữ nguyên mọi nhóm chung.
        base = {key(a[2]): a for a in row}
        return [base.get(key(a[2]), a) for a in other]
    trial = {key(a[2]): a for a in other}
    out = []
    for x, y, z, v in row:
        xp, yp, _, w = trial.get(key(z), (x, y, z, v))
        out.append([xp, yp, z, v] if mode == "center" else [x, y, z, w])
    return out


def selected(row, focus):
    matches = [p for p in row if list(focus) in p["sources"]]
    if len(matches) != 1:
        raise ValueError("Điểm quan tâm không duy nhất hoặc bị loại")
    return matches[0]


def run(a01, folder, pin, out, key, names, tick, focus, seconds):
    base = source.index(a01)[key]
    item = runtime.verify(folder/"seal.json", pin)
    cfg, index = item["config"], item["index"][key]
    if (cfg["trace"] != source.TRACE or cfg.get("oracle") or cfg["release"] is not False
            or cfg["algorithm"] != "graph_duel" or index["meta"] != base["meta"]
            or base["trace"] != index["input"] or cfg["legacy"] != legacy.config()
            or len(set(names)) != 2 or set(names)-{"motion", "joint", "uncertain", "clique", "original", "robust"}):
        raise ValueError("Sai nguồn hoặc điều kiện đối chứng")
    meta, hz = index["meta"], base["meta"]["fps"]
    if not 1 <= seconds <= 10 or tick < hz*seconds or tick >= base["frames"]:
        raise ValueError("Thiếu cửa sổ đấu chéo")
    settings = dict(source=pin, key=key, arms=names, tick=tick, focus=focus, seconds=seconds,
                    meta=meta, code=runtime.pin(Path(__file__)), model=cfg["legacy"])
    stamps, predictions, streams = {}, {}, {}
    records = []
    for name in names:
        stamps[name] = index["files"][name]
        path = folder/key/(name+".jsonl.gz")
        if runtime.pin(path) != stamps[name]["evidence"]:
            raise ValueError("Sai nhóm")
        with gzip.open(path, "rt", encoding="utf8") as f:
            streams[name] = [json.loads(d) for d in f]
        predictions[name] = runtime.verify(folder/key/(name+".json"), stamps[name]["prediction"])
        if len(streams[name]) != base["frames"] or len(predictions[name]) != base["frames"]:
            raise ValueError("Sai số khung")
    targets = {n: selected(predictions[n][tick], focus) for n in names}
    if any(t["sources"] != targets[names[0]]["sources"] for t in targets.values()):
        raise ValueError("Tại điểm khảo sát phải cùng nguồn")
    with legacy.protected():
        topology = legacy.load()[-1]
        for name, other in (names, names[::-1]):
            raw, alternative = streams[name], streams[other]
            rows = list(map(accepted, raw))
            if runtime.digest(legacy.duel(rows, meta, topology)) != stamps[name]["prediction"]:
                raise ValueError("Đối chứng sai")
            stop = tick+1
            if legacy.duel(rows[:stop], meta, topology) != predictions[name][:stop]:
                raise ValueError("Đối chứng dùng tương lai ở mốc quan tâm")
            cache = {}
            def trial(start, mode, end=tick):
                batch = rows[:stop]
                batch[start:end] = [accepted(transfer(raw[t], alternative[t], mode)) for t in range(start, end)]
                code = runtime.digest(batch)
                if code not in cache:
                    cache[code] = legacy.duel(batch, meta, topology)
                result = cache[code]
                first = next((i for i, (x, y) in enumerate(zip(result, predictions[name]))
                              if x != y), None)
                if first is not None and first < start:
                    raise ValueError("Hiệu ứng xuất hiện trước can thiệp")
                p = selected(result[tick], focus)
                if (p["sources"], p["x"], p["y"]) != (targets[name]["sources"],
                                                         targets[name]["x"], targets[name]["y"]):
                    raise ValueError("Can thiệp làm đổi điểm đang khảo sát")
                changed = p["id"] != targets[name]["id"]
                records.append(dict(base=name, incoming=other, mode=mode, start=start, end=end,
                                    firstEffect=first, changed=changed, assigned=p["id"],
                                    prefix=code, prediction=runtime.digest(result)))
                return changed
            for mode in ("all", "center", "support", "membership"):
                for width in range(1, seconds+1):
                    trial(tick-width*hz, mode)
                trial(0, mode)
            for t in range(tick-seconds*hz, tick):
                if rows[t] != accepted(alternative[t]):
                    trial(t, "all", t+1)
            print(name, targets[name]["id"], "đổi khi thay riêng khung",
                  [r["start"] for r in records if r["base"] == name and r["changed"] and r["start"]+1 == r["end"]],
                  flush=True)
            cache.clear()
    if (runtime.pin(folder/"seal.json") != pin or cfg["legacy"] != legacy.config()
            or source.index(a01)[key] != base or runtime.pin(Path(__file__)) != settings["code"]):
        raise ValueError("Nguồn thay đổi")
    print(runtime.write(out, dict(config=settings, release=False, targets=targets, trials=records)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("folder", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    p.add_argument("--key", required=True, choices=source.RECORDS)
    p.add_argument("--arms", nargs=2, required=True)
    p.add_argument("--tick", type=int, required=True, help="Mốc từ đầu đoạn")
    p.add_argument("--focus", nargs=2, required=True, metavar=("CAM", "LOCAL"))
    p.add_argument("--seconds", type=int, default=3)
    args = p.parse_args()
    run(args.a01, args.folder, args.pin, args.out, args.key, args.arms, args.tick,
        (int(args.focus[0]), args.focus[1]), args.seconds)
