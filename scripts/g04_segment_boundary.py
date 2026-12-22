"""ID6. Phát lại các phiên phát triển từ niêm phong dự đoán ID5, không tải trọng số."""
import argparse
from dataclasses import asdict
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from packages.identity import segment_boundary as boundary
from scripts import g04_duel_preassociation as prior
from scripts.simulation.market_ai_release import require, sha

run = prior.run
PARENT = "d8f2879ab750e13e4df05ac54b880c7a279286aaf65ee5bd5d18b8210d661d9b"
BASES = ("duel", "settle_history", "settle_history_recover")
TRIALS = {"duel": ("split",), "settle_history": ("split",),
          "settle_history_recover": boundary.MODES}


def policy():
    files = ("scripts/g04_segment_boundary_score.py", "scripts/g04_duel_boundary_score.py",
             "packages/identity/tracklet_boundary.py", "scripts/yolo_tracker_follow.py",
             "scripts/core30_train.py", "scripts/omni51_eval.py", "scripts/retail4_route.py")
    return dict(parent=PARENT, upstream=prior.policy(), driver=sha(Path(__file__)),
                module=sha(Path(boundary.__file__)), scoring={f: sha(ROOT/f) for f in files},
                sessionOnly=True, lookahead=True, release=False, blind=False, training=False,
                reference="reconstructed", assetClass="real", unit="m", physicalSyncVerified=False)


def compare(session, base, *, scope=None, mode="off", cuts=(), protected=()):
    session.check(base)
    if mode != "off":
        require(type(scope) is type(session) and scope == session,
                "Sai phiên, cửa hàng, đồng hồ hoặc hiệu chuẩn")
        scope.check(base)
    result, events = boundary.refine(base, session.fps, cuts, mode=mode, protected=protected)
    for before, after in zip(base, result, strict=True):
        run.model.check_frame(after)
        require(all(dict(a, id=b["id"]) == b for a, b in zip(before, after, strict=True)),
                "Không bảo toàn thứ tự, tọa độ hoặc nguồn")
    return result, events


def process(parent, out, pins, sealed=None):
    old = run.source.read(parent/"seal.json", PARENT)
    require(tuple(old["index"]) == prior.KEYS and old["policy"] == pins["upstream"]
            and list(prior.KEYS) == run.CFG["development"], "Khác phạm vi ID5")
    result = {}
    with prior.prior.patch.object(run.source.engine.m.rw, "RetailGroundTruth",
                                  side_effect=RuntimeError("Cấm nhãn trước khi khóa dự đoán")):
        for key in prior.KEYS:
            data = old["index"][key]
            local, _, _, meta = run.inputs(key)
            session = prior.prior.Session("MMPTRACK-Retail", meta["session"], meta["calibration"],
                                          "frame-index", meta["start"], meta["stop"], meta["fps"], 640, 360)
            require(meta == data["meta"] and asdict(session) == data["scope"]
                    and data["files"]["duel"] == run.parent_pin(key), "Đầu vào ID5 thay đổi")
            log = run.source.read(parent/key/"events.json", data["log"])
            recovered = log[BASES[-1]]["recovery"]
            protected = sorted({e[k] for e in recovered for k in ("owner", "other")})
            folder = out/key
            if sealed is None:
                folder.mkdir()
            arms, logs, files = {}, {}, {}
            for base, modes in TRIALS.items():
                path = parent/key/(base+".json")
                rows = run.source.read(path, data["files"][base])
                for mode in ("off", *modes):
                    name = base if mode == "off" else base+"_"+mode
                    # Khóa cả hai mã của phép nối cũ trong mọi đối chứng.
                    revised, events = compare(session, rows, scope=session, mode=mode,
                                              cuts=log["breaks"]["cuts"], protected=protected)
                    dst = folder/(name+".json")
                    if sealed is None:
                        files[name] = run.publish(dst, revised)
                    else:
                        files[name] = sealed[key]["files"][name]
                        require(run.source.read(dst, files[name]) == revised, "Sai dự đoán ID6")
                        arms[name] = revised
                    if mode == "off":
                        require(files[name] == data["files"][base], "Sai đối chứng ID5")
                    logs[name] = dict(base=base, mode=mode, events=events)
            changes = dict(arms=logs, protected=protected, previous=recovered)
            path = folder/"events.json"
            stamp = run.publish(path, changes) if sealed is None else sealed[key]["log"]
            entry = dict(files=files, log=stamp, meta=meta, scope=asdict(session))
            if sealed is None:
                result[key] = entry
            else:
                require(entry == sealed[key] and run.source.read(path, stamp) == changes,
                        "Sai nhật ký hoặc phạm vi")
                result[key] = meta, local, arms, changes
            print(key, {k: len(v["events"]) for k, v in logs.items()}, flush=True)
    require(policy() == pins, "Mã thay đổi khi chạy")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="step", required=True)
    for mode in ("predict", "score"):
        sub = actions.add_parser(mode)
        sub.add_argument("parent", type=Path)
        sub.add_argument("out", type=Path)
        if mode == "score":
            sub.add_argument("digest")
    args = parser.parse_args()
    run.source.engine.torch.set_num_threads(1)
    pins = policy()
    if args.step == "predict":
        args.out.mkdir(parents=True, exist_ok=False)
        index = process(args.parent, args.out, pins)
        print(run.publish(args.out/"seal.json", dict(policy=pins, index=index)))
        return
    seal = run.source.read(args.out/"seal.json", args.digest)
    require(seal["policy"] == pins and tuple(seal["index"]) == prior.KEYS, "Sai phiên bản")
    packets = process(args.parent, args.out, pins, seal["index"])
    from scripts import g04_segment_boundary_score as scoring
    results = {key: scoring.evaluate(*packet) for key, packet in packets.items()}
    require(policy() == pins, "Mã thay đổi khi chấm")
    print(run.publish(args.out/"metrics.json", dict(seal=args.digest, results=results,
                                                   status="BLOCKED", release=False)))


if __name__ == "__main__":
    main()
