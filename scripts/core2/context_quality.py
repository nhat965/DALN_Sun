"""D32. So độ tin cậy của điểm cạnh K20 trước và sau quyết định đổi thành viên."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from math import dist, isfinite
from pathlib import Path

from . import context_proof, context_replay, edge_reliability as quality, proposal_quality as proposal
from . import runtime, gate, score
from packages.core2 import conditional

TRIAL = context_proof.TRIAL
METRICS = "efd6d27717bc7420b4c9443883adfbb9874482c8a5c84bde14e148607f4896af"
PROOF = "d432f581146106d82c9ed19b28fb88aba34c8d747b13e120776b750ab2928d8c"
PROPOSALS = "19c7177e2c66c9571504ac6e69e5f83cffa584129b1eeb37cd7ec19953fc253a"
BRANCHES = conditional.MODES[1:]


def attest(a01, root):
    original,replay = context_proof.attest(a01,root)
    proof = runtime.verify(root/"D31R-report.json", PROOF)
    expected = dict(driver=runtime.pin(Path(context_proof.__file__)), pin=TRIAL, config=original["config"],
                    a01=original["config"]["trace"], repeat=replay, prior=context_proof.PRIOR)
    gate.require(proof["config"] == expected and proof["results"].keys() == original["index"].keys()
                 and proof["release"] is False, "Chưa chứng nhận thứ tự và tập nguồn")
    for key, item in proof["results"].items():
        stats = item["counts"]
        anchor = original["index"][key]
        gate.require(item["order"] == list(reversed(conditional.MODES)) and
                     stats["frames"] == anchor["meta"]["stop"] - anchor["meta"]["start"] and
                     stats["observations"] == anchor["files"]["control_live"]["counts"]["observations"] and
                     stats["verified"] == len(conditional.MODES)*stats["observations"], "Thiếu lượt so nguồn")
    metrics = runtime.verify(root/"K20-score-metrics.json", METRICS)
    gate.require(metrics["config"] == score.settings() and metrics["release"] is False and
                 metrics["seal"] == TRIAL and metrics["results"].keys() == original["index"].keys(),
                 "Khác nguồn chấm")
    return original, metrics["results"]


def pairs(groups):
    seen, owner, edges = set(), {}, set()
    for i, (_, _, members, value) in enumerate(groups):
        group = tuple(map(tuple, members))
        if (not group or group != tuple(sorted(group)) or len({s[0] for s in group}) != len(group)
                or seen.intersection(group) or not isfinite(value)):
            raise ValueError("Sai tập nguồn hoặc lặp góc")
        seen.update(group)
        if value >= 0:
            owner.update(dict.fromkeys(group, i))
            edges.update(combinations(group, 2))
    return owner, edges


def compare_frame(groups, revised, raw, counts):
    owner, before = pairs(groups)
    current, after = pairs(revised)
    flags = [g[3] >= 0 for g in groups]
    if (current.keys() != owner.keys() or flags != [g[3] >= 0 for g in revised]
            or raw["base"] != ([g[2] for g in groups] if raw["proposals"] else [])):
        raise ValueError("Đổi nhóm gốc hoặc dấu support")
    scores = {tuple(map(tuple, k)):q for k,q in raw["scores"]}
    if (len(scores) != len(raw["scores"]) or not (before | after) <= scores.keys() or
            any(not isfinite(q) or not 0 <= q <= 1 or a >= b or a[0] == b[0] or a not in owner or b not in owner
                for (a,b),q in scores.items())):
        raise ValueError("Tập cạnh không đủ hoặc sai miền")
    wanted = [g[2] for g in groups]
    used = set()
    for i, j, rank, target, _, _, state in raw["proposals"]:
        if not (0 <= i < j < len(flags) and flags[i] and flags[j]):
            raise ValueError("Sai cặp nhóm")
        if state != "applied":
            continue
        if used.intersection((i,j)) or Counter(tuple(s) for block in (wanted[i],wanted[j]) for s in block) != (
                Counter(tuple(s) for block in target for s in block)):
            raise ValueError("Thay đổi nguồn hoặc dùng lại nhóm")
        wanted[i], wanted[j] = target
        used.update((i,j))
        counts["swap" if rank == 1 else "move"] += 1
    if wanted != [g[2] for g in revised] or len(used) != sum(x[2] != y[2] for x,y in zip(groups,revised,strict=True)):
        raise ValueError("Lệch nhật ký thay đổi")
    counts.update(frames=1, changed=len(used), options=len(raw["proposals"]), denied=raw["denied"],
                  tested=raw["tested"], fallback=int(raw["fallback"]))
    # D22 cộng theo từng khung rồi mới cộng toàn phiên. Giữ đúng thứ tự số thực của đối chứng.
    shift = 0.
    for i,(x,y) in enumerate(zip(groups,revised,strict=True)):
        if x[:2] != y[:2]:
            if i not in used:
                raise ValueError("Dời tâm không đổi nhóm")
            counts["centers"] += 1
            shift += dist(x[:2],y[:2])
    counts["shiftSum"] += shift
    return owner, scores, before, after


def compare_metrics(edges, control, current, counts, levels):
    r = edges["inside"]
    for name in ("tp", "fp"):
        old = r["same"] if name == "tp" else r["n"] - r["same"]
        taken = counts["lostTP" if name == "tp" else "removedFP"]
        added = counts["addedTP" if name == "tp" else "addedFP"]
        if old != control[name] or old - taken + added != current[name]:
            raise ValueError("Chênh lệch tập cặp D16")
        for direction, value in (("inside",taken), ("between",added)):
            z = levels["chosen"][direction]
            if value != (z["same"] if name == "tp" else z["n"] - z["same"]):
                raise ValueError("Chênh lệch cặp đã chọn")
    if (any(current[k] != control[k] for k in ("sourceTotal","sourceKept","knownKept","groups","cameras"))
            or counts["addedUnknown"] != levels["chosen"]["between"]["unknown"]
            or counts["removedUnknown"] != levels["chosen"]["inside"]["unknown"]):
        raise ValueError("Thay nguồn hoặc sai đếm phiếu thiếu")


def thresholds(baseline, edges, control, current):
    """Mỗi recording phải đạt riêng. Tách cải thiện cặp khỏi hiệu chuẩn."""
    for key, base in baseline.items():
        if any(base[k] != edges[key][k] for k in ("eligible", "unknown", "n", "same")):
            raise ValueError("Tập cạnh học không so được")
    if edges.keys() != baseline.keys() or not baseline["between"]["n"] or control["fp"] <= 0:
        raise ValueError("Không đủ mẫu để so")
    return dict(calibration=2*edges["between"]["ece"] <= baseline["between"]["ece"] and
                edges["all"]["logLoss"] <= baseline["all"]["logLoss"] + .005,
                association=100*current["fp"] <= 95*control["fp"] and current["tp"] >= control["tp"]
                and current["strictMixed"] <= control["strictMixed"])


def one_mode(folder, mode, meta, votes, names, prior, files, table):
    base = score.read_before(folder/"control_live.jsonl.gz")
    changed = score.read_before(folder/(mode+"_live.jsonl.gz"))
    log = score.read_before(folder/(mode+"_live-exchange.jsonl.gz"))
    bins = quality.Calibration()
    changes, extra, measures = Counter(), Counter(), defaultdict(list)
    for tick,(old,new,raw,tags) in enumerate(zip(base,changed,log,votes,strict=True),meta["start"]):
        if raw["frame"] != tick:
            raise ValueError("Mốc không đúng")
        owner, scores, a, b = compare_frame(old,new,raw,changes)
        bins.add(scores,owner,tags,names)
        proposal.frame(raw,tags,measures,changes)
        for k, v in quality.effect(a,b,tags).items():
            if k in ("addedTP","addedFP","lostTP","removedFP","addedUnknown","removedUnknown"):
                extra[k] += v
    if any(changes[k] != v for k,v in extra.items()):
        raise ValueError("Sửa cặp không khép")
    report = bins.report(prior)
    levels = {s:{d:proposal.report(measures[s,d]) for d in ("inside","between")} for s in proposal.LEVELS}
    current = table[mode+"_live"]["association"]["after"]
    control = table["control_live"]["association"]["after"]
    compare_metrics(report,control,current,changes,levels)
    stats = files[mode+"_live"]["counts"]
    if (changes["frames"] != meta["stop"]-meta["start"] or
            changes["operations"] != stats.get("move_applied",0) or
            changes["changed"] != 2*changes["operations"] or
            changes["fallback"] != stats["exchangeFallback"] or changes["tested"] != stats["tests"] or
            changes["options"] != stats["options"] or changes["denied"] != stats["denied"]):
        raise ValueError("Khác số thao tác")
    return dict(edges=report, changes=changes, strata=levels,
                d16={k:current[k] for k in ("tp","fp","fn","strictMixed","twoVotes","sourceKept","groups")})


def evaluate(root, key, item, table, ref, prior_proposals):
    meta,truth,_,votes = score.metric.cohort(key)
    if meta != item["meta"]:
        raise ValueError("Sai phiên chấm")
    train = context_replay.edge_model.fold(key)
    fit = runtime.verify(root/context_replay.FOLDERS[train]/"fit.json",context_replay.FITS[train])["base"]
    prior = fit["same"]/fit["voted"]
    names = {x:f"P{i:02d}" for i,x in enumerate(sorted({z["id"] for row in truth for z in row}),1)}
    result = {}
    baseline = ref["edges"]["past"]
    control = table["control_live"]["association"]["after"]
    for mode in BRANCHES:
        report = one_mode(root/"K20"/key,mode,meta,votes,names,prior,item["files"],table)
        counts = report["changes"]
        if mode == "past":
            historical = ref["changes"]["past"] | prior_proposals["changes"]
            if (report["edges"] != baseline or any(counts[k] != v for k,v in historical.items()) or
                    report["strata"] != prior_proposals["strata"]):
                raise ValueError("Không lặp lại D22 hoặc D22B")
        report["criteria"] = thresholds(baseline,report["edges"],control,report["d16"])
        result[mode] = report
        print(key,mode,round(report["edges"]["between"]["ece"],5),
              *(counts[k] for k in ("operations","proven","worsened")),report["criteria"],flush=True)
    return result


def run(a01,root,out):
    score.audit.driver.engine.torch.set_num_threads(1)
    def config():
        return dict(driver=runtime.pin(Path(__file__)), trial=TRIAL, proof=PROOF, prior=proposal.AUDIT,
                    proposals=PROPOSALS, metrics=METRICS, score=score.settings(),
                    code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                          (context_proof,context_replay,quality,proposal,gate,conditional)})
    cfg = config()
    seal,stats = attest(a01,root)
    prior = runtime.verify(root/"D22-report.json",proposal.AUDIT)
    old = runtime.verify(root/"D22B-report.json",PROPOSALS)
    if (prior["release"] or old["release"] or prior["config"]["seal"] != context_replay.PARENT
            or prior["config"]["quality"] != runtime.pin(Path(quality.__file__))
            or old["config"]["prior"] != proposal.AUDIT):
        raise ValueError("Sai đối chứng hiệu chuẩn")
    results = {k:evaluate(root,k,item,stats[k],prior["results"][k],old["results"][k]["past"])
               for k,item in seal["index"].items()}
    passed = {m:{t:all(results[k][m]["criteria"][t] for k in (gate.R0,gate.R1))
                 for t in ("calibration","association")} for m in conditional.INTERACTIONS}
    if cfg != config() or (seal,stats) != attest(a01,root):
        raise ValueError("Đổi đầu vào")
    print(runtime.write(out,dict(config=cfg,results=results,development=passed,release=False)))


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("a01","root","out"):
        cli.add_argument(field,type=Path)
    run(**vars(cli.parse_args()))
