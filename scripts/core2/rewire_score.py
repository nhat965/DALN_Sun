"""Kiểm mọi cạnh thời gian đã thêm hoặc mất sau bước chỉ đổi mã."""
import argparse
from collections import Counter
from pathlib import Path

from . import ceilings, intervals, runtime, score, rank_input, cross_partition
from packages.core2 import edits, lifted


def transitions(rows):
    last, pairs = {}, set()
    for t, frame in enumerate(rows):
        for j, p in enumerate(frame):
            gid = p["id"]
            if gid in last:
                pairs.add((last[gid], (t, j)))
            last[gid] = (t, j)
    return pairs


def quality(edges, hits, votes, rows):
    result = Counter()
    for (l, i), (r, j) in sorted(edges):
        if r <= l:
            raise ValueError("Biên không tiến thời gian")
        before, after = hits[l].get(i), hits[r].get(j)
        state = ("unknown" if before is None or after is None else "same" if before == after else "different")
        result["n"] += 1
        result[state] += 1
        result[state+("Gap" if l+1 < r else "Adjacent")] += 1
        a, b = rows[l][i]["sources"], rows[r][j]["sources"]
        left = [votes[l].get(tuple(s)) for s in a]
        right = [votes[r].get(tuple(s)) for s in b]
        labels = set(left+right)-{None}
        if (len(labels) > 1 or (labels and before is not None and before not in labels)
                or (labels and after is not None and after not in labels)):
            result[state+"Conflict"] += 1
        elif not labels:
            result[state+"NoVote"] += 1
        elif None in left+right:
            result[state+"Partial"] += 1
        else:
            result[state+"Voted"] += 1
    return result


def run(a01, base, root, pin, out):
    spec = score.validate(a01, root, pin, "core2")[0]
    cfg = spec["config"]
    solver = lifted.Config(**cfg["solver"])
    scoring = score.settings()
    if "profile" in cfg:
        # base là thư mục G02R trong cả hai giao diện gọi.
        parent = cross_partition.parent(a01, base.parent, cfg["profile"])
        _, source_pin, source_arm = cross_partition.SOURCES[cfg["profile"]]
    else:
        parent = rank_input.check(a01, base)
        source_pin, source_arm = rank_input.PARENT, rank_input.ARM
    if (cfg["sourcePin"] != source_pin or cfg["primary"] != source_arm
            or set(spec["index"]) != set(parent)):
        raise ValueError("Không phải nhánh đã khóa")
    for key, item in spec["index"].items():
        if item["files"]["control"]["prediction"] != parent[key]["files"][source_arm]["prediction"]:
            raise ValueError("Sai đối chứng")
        for arm, f in item["files"].items():
            for p, q in (("edits", "changes"), ("decisions", "moves")):
                if runtime.pin(root/key/(arm+"-"+q+".json")) != f[p]:
                    raise ValueError("Quyết định đã bị đổi")
    results = {}
    for key, item in spec["index"].items():
        old = runtime.verify(root/key/"control.json", item["files"]["control"]["prediction"])
        meta, truth, _, votes = score.metric.cohort(key)
        if meta != item["meta"]:
            raise ValueError("Sai phiên")
        hits = [score.metric.audit.matches(f, r, t) for t, (f, r) in enumerate(zip(old, truth, strict=True))]
        previous = transitions(old)
        table = {}
        for arm, files in item["files"].items():
            rows = runtime.verify(root/key/(arm+".json"), files["prediction"])
            intervals.immutable(old, rows)
            changes = runtime.verify(root/key/(arm+"-changes.json"), files["edits"])
            moves = runtime.verify(root/key/(arm+"-moves.json"), files["decisions"])
            if changes != intervals.intervals.transitions(old, rows):
                raise ValueError("Lệch biên")
            count = files["counts"]
            if "before" in count and "after" in count and sum(
                    v for level in moves for _, v in level["events"]) != count["after"]-count["before"]:
                raise ValueError("Sai mức tăng")
            current = transitions(rows)
            added = quality(current-previous, hits, votes, rows)
            removed = quality(previous-current, hits, votes, old)
            if len(added) and any(b[0]-a[0] > 3*meta["fps"] for a, b in current-previous):
                raise ValueError("Tạo liên kết vượt ba giây")
            diff = edits.delta(old, rows, meta["fps"], solver)
            if "transitions" in files:
                recorded = runtime.verify(root/key/(arm+"-transitions.json"), files["transitions"])
                if (recorded != diff or any(len(diff[k]) != count[k] for k in ("added", "removed"))):
                    raise ValueError("Thiếu biên thay đổi")
            if len(diff["added"]) != added["n"] or len(diff["removed"]) != removed["n"]:
                raise ValueError("Khác số lần đổi cạnh")
            bridges = ceilings.links(old, rows, hits, votes)
            if len(changes) != bridges["bridges"] or len(changes) != count["joins"]:
                raise ValueError("Sai số biên mới")
            table[arm] = dict(added=added, removed=removed, bridges=bridges,
                              addedSameParent=sum(not z["parentChanged"] for z in diff["added"]),
                              removedInfeasible=sum(not z["withinGate"] for z in diff["removed"]))
            print(key, arm, *(q[k] for q in (added, removed) for k in ("same", "different", "unknown")), flush=True)
        results[key] = table
    if scoring != score.settings() or spec != score.validate(a01, root, pin, "core2")[0]:
        raise ValueError("Đổi bằng chứng")
    print(runtime.write(out, dict(config=scoring, code=runtime.pin(Path(__file__)), pin=pin, release=False,
                                  links=runtime.pin(Path(ceilings.__file__)), delta=runtime.pin(Path(edits.__file__)),
                                  results=results)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01", "base", "root", "pin", "out"):
        p.add_argument(arg, type=str if arg == "pin" else Path)
    run(**vars(p.parse_args()))
