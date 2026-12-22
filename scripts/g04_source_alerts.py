"""D14 · Hiệu lực cảnh báo tại biên và trong lượt bám. Không gọi lại tracker."""
import argparse
from collections import Counter, defaultdict
from pathlib import Path
import sys

if __name__ == "__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/s) for s in ("ss-cu121", "ss-box-test")]

from packages.identity import source_alerts as alerts
from scripts import g04_switch_sources as prior, g04_follow_phases as phases
from scripts.simulation.market_ai_release import require, sha

D13 = "940f581879df57fefe8630b407186095f39c5d472d47922ae3eaf6bae2267903"
run = phases.parent.run


def score_events(events, owners, h, mode):
    edges = Counter(total=0, sameReference=0, otherReference=0, unresolved=0, self=0, switches=0,
                    selfMismatch=0, bursts=0)
    seen = set()
    flagged = defaultdict(set)
    for e in events:
        if mode not in e["modes"]:
            continue
        a, b, t = e["left"], e["right"], e["t"]
        require(0 < t < len(owners) and a in owners[t-1] and b in owners[t]
                and (a, b, t) not in seen, "Biên cảnh báo không hợp lệ")
        seen.add((a, b, t))
        x, y = owners[t-1][a], owners[t][b]
        edges["total"] += 1
        edges["self"] += a == b
        if None in (x, y):
            edges["unresolved"] += 1
        elif x == y:
            edges["sameReference"] += 1
            edges["switches"] += a != b
        else:
            edges["otherReference"] += 1
            edges["selfMismatch"] += a == b
        flagged[a].add(t)
        flagged[b].add(t)
    edges["bursts"] = sum((a, b, t-1) not in seen for a, b, t in seen)
    require(edges["total"] == sum(edges[k] for k in ("sameReference","otherReference","unresolved")),
            "Sai tổng cảnh báo")
    outcomes = Counter(started=0, everOther=0, complete=0, before=0, at=0, after=0, missed=0,
                       alerted=0, cleanAlerted=0, completeAlerted=0, missing=0, unpaired=0, same=0, other=0)
    for t in range(0, len(owners)-h, h):
        for name, ref in owners[t].items():
            if ref is None:
                continue
            outcomes["started"] += 1
            first_error = first_alarm = None
            success = 0
            for j in range(t+1, t+h+1):
                if first_alarm is None and j in flagged.get(name, ()):
                    first_alarm = j
                if name not in owners[j]:
                    outcomes["missing"] += 1
                elif owners[j][name] is None:
                    outcomes["unpaired"] += 1
                elif owners[j][name] == ref:
                    success += 1
                else:
                    outcomes["other"] += 1
                    if first_error is None:
                        first_error = j
            outcomes["same"] += success
            outcomes["complete"] += success == h
            outcomes["alerted"] += first_alarm is not None
            outcomes["completeAlerted"] += success == h and first_alarm is not None
            if first_error is not None:
                outcomes["everOther"] += 1
                label = ("missed" if first_alarm is None else "before" if first_alarm < first_error
                         else "at" if first_alarm == first_error else "after")
                outcomes[label] += 1
            elif first_alarm is not None:
                outcomes["cleanAlerted"] += 1
    require(outcomes["everOther"] == sum(outcomes[k] for k in ("before", "at", "after", "missed"))
            and outcomes["alerted"] == outcomes["everOther"]-outcomes["missed"]+outcomes["cleanAlerted"]
            and sum(outcomes[k] for k in ("same","other","missing","unpaired")) == h*outcomes["started"],
            "Lệch tổng lượt bám")
    return dict(edges=dict(edges), journeys=dict(outcomes))


def generate(root, folder, write):
    read = run.source.read
    cfg = dict(script=sha(Path(__file__)), model=sha(Path(alerts.__file__)),
               ledger=sha(Path(alerts._ledger.__code__.co_filename)), d13=D13,
               phases=sha(Path(phases.__file__)), modes=list(alerts.MODES), release=False)
    index, predictions = {}, {}
    for parent, (pin, _, modes) in prior.PARENTS.items():
        spec = read(root/parent/"seal.json", pin)
        require(tuple(spec["index"]) == phases.parent.KEYS == tuple(run.CFG["development"])
                and not set(spec["index"]) & set(run.CFG["evaluation"]), "Sai phạm vi")
        for key, entry in spec["index"].items():
            if key not in index:
                index[key] = dict(meta=entry["meta"], files={})
            require(entry["meta"] == index[key]["meta"] and not entry["meta"]["physicalSyncVerified"]
                    and entry["meta"]["fps"] == 15, "Khác đầu vào")
            for mode in modes:
                frames = read(root/parent/key/(mode+".json"), entry["files"][mode])
                events = alerts.inspect_session(frames, enabled=True)
                path = folder/f"{key}-{mode}.json"
                if write:
                    index[key]["files"][mode] = run.publish(path, events)
                else:
                    pin_file = sha(path)
                    require(read(path, pin_file) == events, "Không tái lập cảnh báo")
                    index[key]["files"][mode] = pin_file
                predictions[key, mode] = frames, events
    return dict(policy=cfg, index=index), predictions


def evaluate(root, folder, seal, predictions, pin):
    read = run.source.read
    reference = read(root/"D13-audit.json", D13)
    outputs = {}
    for key, record in seal["index"].items():
        require(record["meta"] == run.inputs(key)[3], "Sai phiên phát triển")
        truth = phases.audit.references(key)[0]
        outputs[key] = {}
        for parent, (digest, scores, modes) in prior.PARENTS.items():
            baseline = read(root/parent/"metrics.json", scores)
            require(baseline["seal"] == digest, "Sai giao thức chấm")
            for method in modes:
                frames, events = predictions[key, method]
                owners = []
                for t, (row, refs) in enumerate(zip(frames, truth, strict=True)):
                    pairs = phases.audit.matches(row, refs, t)
                    owners.append({p["id"]:pairs.get(i) for i, p in enumerate(row)})
                metrics = baseline["results"][key][method]
                result = {}
                for mode in alerts.MODES:
                    data = score_events(events, owners, 10*record["meta"]["fps"], mode)
                    require(all(data["journeys"][k] == metrics[k] for k in data["journeys"]
                                if k in phases.FIELDS), "Sai mốc bám")
                    result[mode] = data
                counts = reference["results"][key][method]["all"]
                require(result["shared"]["edges"]["switches"] == counts["shared"]
                        and counts["total"] == metrics["switches"], "Khác D13")
                outputs[key][method] = dict(alarms=result, switches=metrics["switches"],
                                             trials=metrics["trials"], missedStart=metrics["missedStart"])
        print(key, outputs[key]["duel"]["alarms"]["shared"], flush=True)
    require(sha(folder/"seal.json") == pin and seal["policy"]["script"] == sha(Path(__file__)),
            "Mã hoặc dấu thay đổi")
    return dict(study="D14", release=False, independent=False, seal=pin, d13=D13, horizon=150,
                results=outputs, input="real", reference="reconstructed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("predict", "score"))
    parser.add_argument("root", type=Path)
    parser.add_argument("folder", type=Path)
    parser.add_argument("pin", nargs="?")
    args = parser.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action == "predict":
        args.folder.mkdir(exist_ok=False)
        seal, _ = generate(args.root, args.folder, True)
        print(run.publish(args.folder/"seal.json", seal))
    else:
        seal, predictions = generate(args.root, args.folder, False)
        require(run.source.read(args.folder/"seal.json", args.pin) == seal, "Sai dấu")
        print(run.publish(args.folder/"audit.json", evaluate(args.root, args.folder, seal, predictions, args.pin)))
