"""Đánh giá ngoại tuyến S03 sau niêm phong. Giữ đúng khung nguồn khi chuyển phiếu hộp D16."""
import argparse
from collections import Counter
from pathlib import Path
import json

from scripts.core2 import runtime, score, source, stress


def tags_on_clock(keys, tags, rule, raw):
    corrected = []
    if len(keys) != len(tags) or len(keys) != len(raw):
        raise ValueError("Sai số khung")
    for i, row in enumerate(keys):
        labels = {}
        used = set()
        for t, c, local, d in row:
            z = c, local
            if (z in used or c in rule.off or t != rule.origin(i, c) or not 0 <= t < len(tags)
                    or raw[t].get(z) != d):
                raise ValueError("Mất dấu nguồn sau nhiễu")
            used.add(z)
            if z in tags[t]:
                labels[z] = tags[t][z]
        corrected.append(labels)
    return corrected


def losses(current, clean):
    change = {k: current[k]-clean[k] for k in ("idf1", "switches", "other", "missing", "known_other",
                                               "known_missing", "strictMixed", "tp", "fp", "fn")}
    flags = [k for k in ("switches", "other", "missing") if current[k] > 1.25*clean[k]]
    if change["idf1"] < -.05:
        flags.append("idf1")
    return dict(delta=change, warnings=flags)


def assess(a01, folder, pin, out):
    score.audit.driver.engine.torch.set_num_threads(1)
    seal = runtime.verify(folder/"seal.json", pin)
    cfg = seal["config"]
    source_pin = source.index(a01)
    if (cfg["upstream"]["trace"] != source.TRACE or cfg["release"] is not False or "clean" not in cfg["cases"]
            or not set(seal["index"]) == set(cfg["keys"]) <= set(source.RECORDS)
            or not set(cfg["cases"]) <= stress.SCENARIOS.keys()
            or cfg != json.loads(json.dumps(stress.config(cfg["keys"], cfg["cases"], cfg["control"])))):
        raise ValueError("Cấu hình S03 không còn trùng")
    spec = dict(score=score.settings(), runner=runtime.pin(Path(__file__)), pin=pin)
    results = {}
    for key, item in seal["index"].items():
        meta, truth, tags, strict = score.metric.cohort(key)
        parent = source_pin[key]
        if (item["input"] != parent["trace"] or item["meta"] != meta or meta != parent["meta"]
                or item["tests"].keys() != cfg["cases"].keys()):
            raise ValueError("Đổi phiên hoặc đầu vào")
        raw = [{(int(cam), z): d for cam, packet in tick["detector"].items()
                for z, (d, _) in source.links(packet).items()} for tick in score.read_before(a01/key/"source.jsonl.gz")]
        data = {}
        for name in sorted(cfg["cases"], key=lambda k: (k != "clean", k)):
            root = folder/key/name
            child = runtime.verify(root/"seal.json", item["tests"][name])
            if (child["config"] != runtime.digest(cfg) or child["trace"] != parent["trace"]
                    or child["key"] != key or child["case"] != name):
                raise ValueError("Sai checkpoint")
            record = child["results"]
            loc = root/"sources.jsonl.gz"
            if runtime.pin(loc) != record["sources"]:
                raise ValueError("Sai luồng nguồn")
            ticks = list(score.read_before(loc))
            rule = stress.SCENARIOS[name]
            labels = tags_on_clock(ticks, tags, rule, raw)
            votes = tags_on_clock(ticks, strict, rule, raw)
            if (sum(map(len, ticks)) != record["counts"]["read"] or
                    name == "clean" and (labels != tags or votes != strict or record["duel"] != parent["duel"])):
                raise ValueError("Sai chuyển phiếu hoặc mẫu số")
            results_arm = {}
            for arm in stress.ARMS:
                rows = runtime.verify(root/(arm+".json"), record[arm])
                for r, entry in zip(rows, ticks, strict=True):
                    sources = Counter(tuple(s) for p in r for s in p["sources"])
                    present = {(c, z) for _, c, z, _ in entry}
                    if not set(sources) <= present or any(n != 1 for n in sources.values()):
                        raise ValueError("Nguồn bị lặp hoặc thuộc camera đã mất")
                s = score.evaluated(rows, (meta, truth, labels, votes))[0]
                if name != "clean":
                    s.update(losses(s["metrics"], data["clean"][arm]["metrics"]))
                results_arm[arm] = s
            data[name] = dict(**results_arm, counts=record["counts"])
            print(key, name, *(round(s["metrics"]["idf1"], 5) for s in results_arm.values()), flush=True)
        results[key] = data
    if (source.index(a01) != source_pin or runtime.pin(folder/"seal.json") != pin or spec["score"] != score.settings()
            or spec["runner"] != runtime.pin(Path(__file__))):
        raise ValueError("Nguồn thay đổi trong khi chấm")
    print(runtime.write(out, dict(config=spec, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("folder", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    args = p.parse_args()
    assess(args.a01, args.folder, args.pin, args.out)
