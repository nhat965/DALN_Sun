"""T21 · Phòng thí nghiệm ngoại tuyến dùng trực tiếp đầu vào T20 đã khóa."""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from scripts import g04_source_diagnostics as source, g04_duel_preassociation_score as evaluator
from packages.identity import split_interval
from scripts.simulation.market_ai_release import sha, require

run = source.study.run
CONTROL = "id5_gap"


def pins():
    return dict(parent=source.study.policy(), seal=source.T20_SEAL, driver=sha(Path(__file__)),
                model=sha(Path(split_interval.__file__)), tools=sha(Path(source.__file__)),
                modes=[CONTROL,"many","anchor","average"], development=True, release=False,
                input="real", reference="reconstructed", physicalSyncVerified=False, training=False)


def candidate(base,local,rig,hz,modes):
    for mode in modes:
        yield mode,*split_interval.refine(base,hz,mode=mode)


def replay(parent,policy,method):
    seal = run.source.read(parent/"seal.json",source.T20_SEAL)
    require(seal["policy"] == policy["parent"] and tuple(seal["index"]) == source.KEYS
            and list(source.KEYS) == run.CFG["development"]
            and not set(source.KEYS).intersection(run.CFG["evaluation"]), "Lệch phiên")
    for key,entry in seal["index"].items():
        with patch.object(run.source.engine.m.rw, "RetailGroundTruth", side_effect=RuntimeError("Cấm nhãn")), \
                patch.object(source.audit, "references", side_effect=RuntimeError("Cấm nhãn")):
            local,rig,_,meta = run.inputs(key)
            require(meta==entry["meta"] and meta["physicalSyncVerified"] is False,"Sai dữ liệu")
            base = run.source.read(parent/key/(CONTROL+".json"),entry["files"][CONTROL])
            require(len(base)==meta["stop"]-meta["start"],"Lệch nhịp")
            arms = {CONTROL:base}
            logs = {CONTROL:dict(fusion=[],positions=[],recovery=[],cuts=[])}
            for name,rows,events in method(base,local,rig,meta["fps"],policy["modes"][1:]):
                for before,after in zip(base,rows,strict=True):
                    require(run.model.check_frame(before)==run.model.check_frame(after),"Mất nguồn")
                arms[name] = rows
                logs[name] = dict(fusion=events,positions=[],recovery=[],cuts=[])
            require(list(arms)==policy["modes"],"Thiếu nhánh")
        yield key,meta,local,arms,logs


def predict(parent,trial,policy,method):
    spec = policy()
    trial.mkdir(parents=True,exist_ok=False)
    index = {}
    for key,meta,_,arms,logs in replay(parent,spec,method):
        folder = trial/key
        folder.mkdir()
        files = {name:run.publish(folder/(name+".json"),rows) for name,rows in arms.items()}
        require(files[CONTROL]==run.source.read(parent/"seal.json",source.T20_SEAL)
                ["index"][key]["files"][CONTROL],"Sai đối chứng")
        index[key] = dict(meta=meta,files=files,log=run.publish(folder/"events.json",logs))
        print(key, {k:len(log["fusion"]) for k,log in logs.items()},flush=True)
    require(spec==policy(),"Mã thay đổi")
    return run.publish(trial/"seal.json",dict(index=index,policy=spec,
                       at=datetime.now(timezone.utc).isoformat()))


def score(parent,trial,pin,policy,method):
    spec = policy()
    seal = run.source.read(trial/"seal.json",pin)
    require(seal["policy"]==spec and tuple(seal["index"])==source.KEYS,"Sai niêm phong")
    packets = {}
    for key,meta,local,arms,logs in replay(parent,spec,method):
        entry = seal["index"][key]
        require(entry["meta"]==meta and list(entry["files"])==list(arms),"Sai nhánh")
        for name,rows in arms.items():
            require(rows==run.source.read(trial/key/(name+".json"),entry["files"][name]),"Sai phát lại")
        require(logs==run.source.read(trial/key/"events.json",entry["log"]),"Sai nhật ký")
        packets[key] = meta,local,arms,logs
    def internal(data):
        return {("duel" if k==CONTROL else k):v for k,v in data.items()}
    results = {}
    for key,(meta,local,arms,logs) in packets.items():
        data = evaluator.evaluate(meta,local,internal(arms),internal(logs))
        data[CONTROL] = data.pop("duel")
        results[key] = {k:data[k] for k in arms}
        for name,records in logs.items():
            results[key][name]["mergedGroups"] = len(records["fusion"])
    require(spec==policy(),"Mã thay đổi")
    return run.publish(trial/"metrics.json",dict(seal=pin,control=CONTROL,
                       results=results,release=False,status="BLOCKED"))


def main(policy=pins,method=candidate):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("predict","score"))
    parser.add_argument("parent",type=Path)
    parser.add_argument("trial",type=Path)
    parser.add_argument("pin",nargs="?")
    args = parser.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.action=="predict":
        print(predict(args.parent,args.trial,policy,method))
    else:
        print(score(args.parent,args.trial,args.pin,policy,method))


if __name__=="__main__":
    main()
