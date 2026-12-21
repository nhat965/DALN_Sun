"""T30 · Đối chứng T15b và neo ngoài vùng tranh chấp. Chỉ đọc nhãn sau khi phát lại."""
import argparse
from dataclasses import asdict
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import lifted_relay as lifted
from scripts import g04_paired_study as prior
from scripts.simulation.market_ai_release import require, sha

driver, run = prior.driver, prior.run
MODES = ("off","flow",*lifted.MODES)


def policy():
    return dict(parent=prior.policy(), model=sha(Path(lifted.__file__)),
                driver=sha(Path(__file__)), modes=list(MODES), release=False, training=False)


def replay(parent):
    doc = run.source.read(parent/"seal.json",driver.PARENT)
    require(tuple(doc["index"]) == driver.prior.KEYS == tuple(run.CFG["development"])
            and not set(doc["index"]).intersection(run.CFG["evaluation"])
            and doc["policy"] == driver.policy()["upstream"], "Sai phiên phát triển")
    for key, data in doc["index"].items():
        with patch.object(run.source.engine.m.rw, "RetailGroundTruth", side_effect=RuntimeError("Cấm nhãn")):
            local, _, _, meta = run.inputs(key)
            session = driver.prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                                  "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
            require(meta == data["meta"] and asdict(session) == data["scope"] and
                    data["files"]["duel"] == run.parent_pin(key), "Lệch dữ liệu")
            origin = run.source.read(parent/key/"events.json",data["log"])
            previous = origin[driver.BASES[-1]]["recovery"]
            protect = sorted({e[k] for e in previous for k in ("owner","other")})
            arms, logs = {}, {}
            for base in driver.BASES:
                frames = run.source.read(parent/key/(base+".json"),data["files"][base])
                session.check(frames)
                for mode in MODES:
                    method = prior.relay if mode == "flow" else lifted
                    name = base if mode == "off" else base+"_"+mode
                    rows, events = method.refine(frames,session.fps,origin["breaks"]["cuts"],
                                                 mode=mode,protected=protect)
                    for before, after in zip(frames,rows,strict=True):
                        run.model.check_frame(after)
                        require(all(dict(p,id=q["id"]) == q for p,q in zip(before,after,strict=True)),
                                "Khác tọa độ hoặc nguồn")
                    arms[name] = rows
                    logs[name] = dict(base=base,mode=mode,events=events)
        yield key, (meta,local,arms,dict(arms=logs,previous=previous,protected=protect)), data["files"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("predict","score"))
    parser.add_argument("parent",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("pin",nargs="?")
    args = parser.parse_args()
    run.source.engine.torch.set_num_threads(1)
    spec = policy()
    if args.action == "predict":
        args.out.mkdir(parents=True,exist_ok=False)
        index = {}
        for key, (_,_,arms,logs), base in replay(args.parent):
            dest = args.out/key
            dest.mkdir()
            files = {k:run.publish(dest/(k+".json"),v) for k,v in arms.items()}
            require(all(files[b] == base[b] for b in driver.BASES),"Đối chứng bị thay đổi")
            index[key] = dict(files=files,log=run.publish(dest/"events.json",logs))
        require(spec == policy(),"Mã dự đoán thay đổi")
        print(run.publish(args.out/"seal.json",dict(policy=spec,index=index)))
        return
    doc = run.source.read(args.out/"seal.json",args.pin)
    require(doc["policy"] == spec and tuple(doc["index"]) == driver.prior.KEYS,"Sai dấu băm")
    packets = {}
    for key, packet, _ in replay(args.parent):
        dest = args.out/key
        entry = doc["index"][key]
        require(list(entry["files"]) == list(packet[2]) and
                run.source.read(dest/"events.json",entry["log"]) == packet[3], "Sai nhật ký")
        for name, pin in entry["files"].items():
            require(run.source.read(dest/(name+".json"),pin) == packet[2][name], "Sai dự đoán")
        packets[key] = packet
    results = {k:prior.evaluate(*v) for k,v in packets.items()}
    require(spec == policy(),"Mã chấm thay đổi")
    print(run.publish(args.out/"metrics.json", dict(seal=args.pin,results=results,status="BLOCKED",release=False)))


if __name__ == "__main__":
    main()
