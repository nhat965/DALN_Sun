"""Bằng chứng sau niêm phong của phục hồi. Không suy nhãn đúng từ việc có cùng mã."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path

from . import score, runtime, evidence, rescue


def assess(rows, baseline, edits, hits, votes, truth, source):
    by_camera, by_actor, overall = defaultdict(Counter), defaultdict(Counter), Counter()
    pseudonyms = {g: f"P{i+1:02d}" for i,g in enumerate(sorted({p["id"] for r in truth for p in r}))}
    edits_at = {(e["tick"], e["slot"]): e for e in edits}
    if len(edits_at) != len(edits):
        raise ValueError("Lặp mốc can thiệp")
    per_code = defaultdict(Counter)
    groups = evidence.records(source)
    for t, (row, old, old_hits, tags, ref, record) in enumerate(zip(
            rows, baseline, hits, votes, truth, groups, strict=True)):
        if row[:len(old)] != old:
            raise ValueError("Thay đổi điểm gốc")
        matches = score.metric.audit.matches(row, ref, t)
        held, now = set(old_hits.values()), set(matches.values())
        for a in now - held:
            by_actor[pseudonyms[a]]["newTP"] += 1
        for a in held - now:
            by_actor[pseudonyms[a]]["lostTP"] += 1
        overall["newTP"] += len(now-held)
        overall["lostTP"] += len(held-now)
        overall["originalOwnerChanged"] += sum(matches.get(j) != a for j, a in old_hits.items())
        original = {tuple(z) for p in old for z in p["sources"]}
        for j in range(len(old), len(row)):
            item = edits_at.pop((t, j))
            p = row[j]
            sources = list(map(tuple, p["sources"]))
            owner = matches.get(j)
            actor = pseudonyms.get(owner)
            stem = "unmatched" if owner is None else "previouslyMatched" if owner in held else "newMatch"
            a, b = item["left"], item["right"]
            if not a < t < b:
                raise ValueError("Sai hai đầu")
            anchors = []
            for tick in (a, b):
                i, = (i for i, o in enumerate(baseline[tick]) if o["id"] == p["id"])
                anchors.append(hits[tick].get(i))
            tag = ("unknown" if None in anchors else "same" if anchors[0] == anchors[1] else "different")
            support = record[item["group"]]
            if (p["id"] != item["id"] or len(support) != 6 or support[2] != p["sources"]
                    or not support[4] == item["supportLogit"] < 0 or support[3] != 0.
                    or support[5] != "temporal_recovery" or set(sources) & original):
                raise ValueError("Ghi nhận phục hồi sai")
            labels = {tags.get(z) for z in sources}-{None}
            for bag in (overall, per_code[p["id"]]):
                bag["additions"] += 1
                bag[stem] += 1
                bag["ends_"+tag] += 1
                bag["impure"] += int(len(labels) > 1)
                bag["confirmed"] += int(owner is not None and labels == {owner})
                bag["voted"] += int(bool(labels))
                bag["conflict"] += int(owner is not None and bool(labels-{owner}))
                bag["ownerDisagreesWithEnd"] += int(owner is not None and bool(set(anchors)-{None, owner}))
                bag["endToEndMatch"] += int(owner is not None and set(anchors) == {owner})
            if actor:
                by_actor[actor][stem] += 1
                by_actor[actor]["verifiedEnds"] += int(set(anchors) == {owner})
            for z in sources:
                bag = by_camera[z[0]]
                bag["added"] += 1
                bag["unknown"] += int(z not in tags)
                bag[stem] += 1
                if z in tags:
                    case = "different" if owner is not None and tags[z] != owner else (
                        "verifiedNew" if stem == "newMatch" else "verifiedKnown" if owner is not None else "noMatch")
                    bag[case] += 1
    if edits_at or overall["additions"] != len(edits):
        raise ValueError("Thiếu mốc trong nhật ký")
    return dict(globalCounts=overall, cameras=by_camera, trajectories=by_actor,
                highestUnmatched=sorted((q["unmatched"] for q in per_code.values()), reverse=True)[:5])


def matched_checks(folder, seal, driver, entry, mode, edits):
    if driver == "rescue":
        return
    if driver != "corroborate":
        raise ValueError("Sai mô-đun")
    from . import corroborate
    ref = runtime.verify(folder/"checks.json", entry["checks"])
    expected = [(p["tick"], p["group"], p["id"]) for p in ref if corroborate.test.permit(mode, p)]
    if (len(ref) != entry["files"][mode]["counts"]["eligible"]
            or len({(p["tick"], p["group"]) for p in ref}) != len(ref)
            or expected != [(p["tick"], p["group"], p["id"]) for p in edits]
            or seal["config"]["sourcePin"] != corroborate.PARENT):
        raise ValueError("Khác bảng kiểm bổ sung")


def run(a01, root, pin, metrics, metric_pin, out, driver="rescue"):
    if driver == "rescue":
        provider = rescue
    elif driver == "corroborate":
        from . import corroborate as provider
    else:
        raise ValueError("Sai mô-đun")
    seal = score.validate(a01, root, pin, "core2")[0]
    spec = runtime.verify(metrics, metric_pin)
    if (seal["config"] != provider.config() or spec["seal"] != pin or spec["config"] != score.settings()
            or spec["release"] is not False):
        raise ValueError("Sai cấu hình hoặc cấp phép")
    results = {}
    for key, entry in seal["index"].items():
        folder = root/key
        old = runtime.verify(folder/"control.json", entry["files"]["control"]["prediction"])
        meta, truth, _, votes = score.metric.cohort(key)
        if meta != entry["meta"]:
            raise ValueError("Sai phiên")
        anchors = [score.metric.audit.matches(frame, ref, t)
                   for t,(frame,ref) in enumerate(zip(old, truth, strict=True))]
        results[key] = {}
        base = spec["results"][key]["control"]["metrics"]
        for arm, files in entry["files"].items():
            records = runtime.verify(folder/(arm+"-recoveries.json"), files["recoveries"])
            matched_checks(folder, seal, driver, entry, arm, records)
            rows = runtime.verify(folder/(arm+".json"), files["prediction"])
            groups = evidence.frozen(folder/(arm+".jsonl.gz"), files["evidence"])
            data = assess(rows, old, records, anchors, votes, truth, groups)
            stats, test = data["globalCounts"], spec["results"][key][arm]["metrics"]
            if (stats["newTP"]-stats["lostTP"] != test["tp"]-base["tp"]
                    or stats["additions"] != test["tp"]+test["fp"]-base["tp"]-base["fp"]
                    or stats["additions"] != files["counts"]["recovered"]):
                raise ValueError("Sai cân bằng TP/FP")
            results[key][arm] = data
            print(key, arm, *(stats[k] for k in ("additions", "newTP", "lostTP", "unmatched", "confirmed",
                                                 "ownerDisagreesWithEnd")), flush=True)
    if seal != score.validate(a01, root, pin, "core2")[0] or spec["config"] != score.settings():
        raise ValueError("Thay chứng cứ khi chấm")
    print(runtime.write(out, dict(code=runtime.pin(Path(__file__)), seal=pin, metric=metric_pin,
                                  results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "root", "pin", "metrics", "metric_pin", "out"):
        p.add_argument(arg, type=str if arg.endswith("pin") else Path)
    p.add_argument("--driver", default="rescue", choices=("rescue", "corroborate"))
    run(**vars(p.parse_args()))
