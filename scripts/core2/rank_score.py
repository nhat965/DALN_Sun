"""K06. Chấm riêng chất lượng chọn cạnh sau khi xác minh dự đoán và nhật ký."""
import argparse
from collections import Counter, defaultdict
from math import isfinite
from pathlib import Path

from . import ceilings, intervals, pairs, rank_input, rank_labels, rank_replay, runtime, score
from packages.core2 import ranking


def evaluate(parts, labels, hz, choices, rows, original):
    table = {}
    incoming, outgoing = defaultdict(dict), defaultdict(dict)
    taken, source, roots = {}, set(), set()
    info = Counter()
    for i, j, value, live in choices:
        if (type(i) is not int or type(j) is not int or not 0 <= i < j < len(parts) or (i, j) in table
                or not isfinite(value) or type(live) is not bool or not 0 < parts[j].first-parts[i].last <= 3*hz):
            raise ValueError("Cạnh nối không hợp lệ")
        table[i, j] = value
        incoming[j][i] = value
        outgoing[i][j] = value
        if live:
            if value <= 0 or i in source or j in taken:
                raise ValueError("Không còn một đối một")
            source.add(i)
            taken[j] = i
            kind = ("unknown" if i not in labels or j not in labels else
                    "same" if labels[i] == labels[j] else "different")
            info[kind] += 1
            info["selected"] += 1
            if parts[i].parent != parts[j].parent:
                info[kind+"New"] += 1
    intervals.immutable(original, rows)
    gids = {}
    for j, part in enumerate(parts):
        ids = {rows[p.tick][p.slot]["id"] for p in part.points}
        if len(ids) != 1:
            raise ValueError("Đổi mã giữa đoạn")
        gid = ids.pop()
        if j in taken:
            if gids[taken[j]] != gid:
                raise ValueError("Đường đi khác nhật ký")
        elif gid in roots:
            raise ValueError("Gộp ID không có cạnh")
        else:
            roots.add(gid)
        gids[j] = gid
    for i, j in rank_labels.successors(parts, labels, hz):
        info["successors"] += 1
        if (i, j) in table:
            info["reachable"] += 1
            score_ij = table[i, j]
            left = score_ij > max([0., *(v for k, v in outgoing[i].items() if k != j)])
            right = score_ij > max([0., *(v for k, v in incoming[j].items() if k != i)])
            info["mutualFirst"] += int(left and right)
            info["chosenSuccessors"] += int(taken.get(j) == i)
    info["notConnected"] = len(parts)-len(taken)
    return dict(**info, coverage=pairs.ratio(info["reachable"], info["successors"]),
                chosenRecall=pairs.ratio(info["chosenSuccessors"], info["successors"]),
                precision=pairs.ratio(info["same"], info["same"]+info["different"]))


def check(a01, root, pin, parent):
    spec = score.validate(a01, root, pin, "core2")[0]
    if (spec["config"] not in (rank_replay.config(False), rank_replay.config(True))
            or set(spec["index"]) != set(score.source.RECORDS)):
        raise ValueError("Sai dự đoán K06")
    for key, item in spec["index"].items():
        if (item["trainedOn"] != rank_input.edge_model.fold(key)
                or item["files"]["control"]["prediction"] != parent[key]["files"][rank_input.ARM]["prediction"]):
            raise ValueError("Sai dữ liệu đối chứng hoặc recording")
        for m, files in item["files"].items():
            for k, label in (("decisions", "choices"), ("edits", "changes")):
                if runtime.pin(root/key/(m+"-"+label+".json")) != files[k]:
                    raise ValueError("Sai niêm phong quyết định")
    return spec


def run(a01, parent, root, pin, out):
    index = rank_input.check(a01, parent)
    spec = check(a01, root, pin, index)
    scorer = score.settings()
    results = {}
    for key, item in spec["index"].items():
        orig, whole = rank_input.series(a01, parent, key, index[key])
        meta, truth, _, votes = score.metric.cohort(key)
        if item["meta"] != meta:
            raise ValueError("Sai phiên")
        hit = [score.metric.audit.matches(f, r, t) for t, (f, r) in enumerate(zip(orig, truth, strict=True))]
        results[key] = {}
        for mode, parameters in spec["config"]["modes"].items():
            if mode == "control":
                continue
            f = item["files"][mode]
            parts = ranking.split(whole, meta["fps"], parameters["shift"])
            targets, status = rank_labels.assess(parts, hit, votes)
            rows = runtime.verify(root/key/(mode+".json"), f["prediction"])
            choices = runtime.verify(root/key/(mode+"-choices.json"), f["decisions"])
            edits = runtime.verify(root/key/(mode+"-changes.json"), f["edits"])
            if edits != intervals.intervals.transitions(orig, rows):
                raise ValueError("Sai nhật ký biên")
            summary = evaluate(parts, targets, meta["fps"], choices, rows, orig)
            links = ceilings.links(orig, rows, hit, votes)
            if links["bridges"] != len(edits):
                raise ValueError("Thiếu chuyển tiếp thực tế")
            results[key][mode] = dict(parts=status, evaluation=summary, bridges=links)
            print(key, mode, summary["selected"], summary.get("different", 0), links["bridges"], links["different"],
                  summary["chosenRecall"], flush=True)
    if (scorer != score.settings() or index != rank_input.check(a01, parent)
            or check(a01, root, pin, index) != spec):
        raise ValueError("Đổi đầu vào hoặc bộ chấm")
    print(runtime.write(out, dict(pin=pin, scorer=scorer, code=runtime.pin(Path(__file__)),
                                  labels=runtime.pin(Path(rank_labels.__file__)), boundary=runtime.pin(Path(ceilings.__file__)),
                                  results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "parent", "root", "pin", "out"):
        p.add_argument(arg, type=str if arg == "pin" else Path)
    run(**vars(p.parse_args()))
