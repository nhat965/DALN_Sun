"""S10 · Tác động của nhiễu hậu xử lý đến từng pha bám, so trên cùng lô S09."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch
import zlib

from packages.identity import journey_guard as guard
from scripts import g04_union_stress as upstream
from scripts.g04_restart_sweep import ROOT, digest, save, read

PLAN = "faa0170dbe9bed3f87495fc2a52e82da22d3817af9d541eaacdc8eab1044b37a"
PARENT = "ea178a1022b4128d7642891cc84492a1fad442372f8c3775a01a948fa8209462"
D03 = "67a72e5301e26e239cef399a7ea83065d5d0e9a23d6d6c167a8de9b3f006d37b"
MODES = ("id5_gap","context_union","seen")
FIELDS = ("same","missing","other","unpaired","complete","consistent90")
require = upstream.require


def batch(index):
    require(type(index) is int and 0<=index<4,"Sai phần S10")
    zero,*cases = upstream.protocol.CASES
    return ([zero] if index==0 else [])+cases[index*24:index*24+24]


def pins(root):
    require(digest(root/"S09"/"plan.json")==PLAN and digest(root/"T34"/"seal.json")==PARENT,
            "Sai nguồn S09 hoặc T34")
    parent = read(root/"T34"/"seal.json")
    plan = read(root/"S09"/"plan.json")
    require(list(parent["index"])==plan["keys"] and
            parent["policy"]["journey"]==digest(Path(guard.__file__))
            and not plan["policy"]["release"],"Khác mã bảo vệ hoặc phạm vi")
    return plan,parent


def locate(folder,cases):
    files = {}
    for path in folder.glob("*/done.json"):
        record = read(path)
        case = tuple(record["case"])
        if case in cases:
            require(not path.is_symlink() and case not in files and record["exit"]==0,
                    "Lô nguồn trùng hoặc lỗi")
            files[case] = path.parent
    require(set(files)==set(cases),"Còn thiếu dự đoán S09")
    return files


def verified(path,case,plan):
    record = read(path/"done.json")
    with upstream.contract():
        require(upstream.protocol.validate(path,plan,case)==(record["seal"],record["metrics"]),
                "Sai dấu băm nguồn")
    return read(path/"seal.json"),record["seal"]


def unpack(path,pin):
    require(digest(path)==pin,"Dữ liệu thay đổi")
    return json.loads(zlib.decompress(path.read_bytes()))


def produce(packet,hz):
    rows,log = guard.refine(packet["arms"]["id5_gap"],packet["logs"]["context_union"]["fusion"],
                            hz,mode="seen")
    return dict(frames=rows,events=log)


def experiments(root,folder,index,predict):
    plan,parent = pins(root)
    cases = batch(index)
    locations = locate(root/"S09",cases)
    spec = dict(study="S10",parent=PARENT,plan=PLAN,block=index,script=digest(Path(__file__)),
                training=False,release=False,modes=list(MODES),control=MODES[0],cases=[])
    for case in cases:
        path = locations[case]
        sealed,source = verified(path,case,plan)
        label = upstream.protocol.joint.case_name(case)
        files = {}
        for key,ref in parent["index"].items():
            packet = unpack(path/(key+".zlib"),sealed["files"][key])
            hz = ref["meta"]["fps"]
            require(hz==15 and not ref["meta"]["physicalSyncVerified"],"Sai đồng hồ")
            predicted = produce(packet,hz)
            if case==upstream.protocol.joint.ZERO:
                for mode,frames in dict(packet["arms"],seen=predicted["frames"]).items():
                    orig = root/"T34"/key/(mode+".json")
                    require(digest(orig)==ref["files"][mode] and read(orig)==frames,"Khác T34")
            target = folder/(label+"-"+key+".zlib")
            if predict:
                with target.open("xb") as stream:
                    stream.write(zlib.compress(json.dumps(predicted,allow_nan=False).encode(),1))
            else:
                require(unpack(target,digest(target))==predicted,"Không tái lập được T34")
            files[key] = digest(target)
        spec["cases"].append(dict(case=list(case),source=source,files=files))
    return spec


def difference(control,arm,compare):
    higher = compare(arm,control)
    out = {}
    for field in FIELDS:
        out[field] = dict(higher[field],delta=arm["total"][field]-control["total"][field])
        row = out[field]
        require(row["defined"]==row["higher"]+row["lower"]+row["equal"],"Sai tổng pha")
    return out


def score(root,folder,index,pin,until):
    path = folder/"seal.json"
    require(digest(path)==pin,"Sai niêm phong S10")
    doc = read(path)
    from scripts import g04_follow_phases as phases, g04_journey_guard as study
    run = phases.parent.run
    run.source.engine.torch.set_num_threads(1)
    forbidden = RuntimeError("Cấm nhãn khi dự đoán")
    with patch.object(phases.audit,"references",side_effect=forbidden),             patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=forbidden):
        require(experiments(root,folder,index,False)==doc,"Sai dự đoán")
    plan,parent = pins(root)
    ref = root/"D03-T34-audit.json"
    require(digest(ref)==D03 and parent["policy"]==study.pins(),"Sai protocol T34")
    expected = read(ref)
    require(expected["script"]==digest(Path(phases.__file__)) and expected["seal"]==PARENT
            and tuple(plan["keys"])==phases.parent.KEYS==tuple(run.CFG["development"])
            and not set(plan["keys"]) & set(run.CFG["evaluation"]),"Sai D03 hoặc phiên phát triển")
    references = {}
    for key in plan["keys"]:
        meta = run.inputs(key)[3]
        require(meta==parent["index"][key]["meta"],"Sai cửa hàng hoặc nhịp")
        references[key] = phases.audit.references(key)[0]
    locations = locate(root/"S09",batch(index))
    results = []
    for item in doc["cases"]:
        require((until-datetime.now(timezone.utc)).total_seconds()>30,"Dừng trước hạn")
        case = tuple(item["case"])
        label = upstream.protocol.joint.case_name(case)
        before = perf_counter()
        src = locations[case]
        sealed,source = verified(src,case,plan)
        require(source==item["source"],"Khác đầu vào S09")
        originals = read(src/"metrics.json")["results"]
        values = {}
        for key,truth in references.items():
            packet = unpack(src/(key+".zlib"),sealed["files"][key])
            trial = unpack(folder/(label+"-"+key+".zlib"),item["files"][key])
            arms = dict(packet["arms"],seen=trial["frames"])
            metrics = {}
            for mode in MODES:
                frames = arms[mode]
                stats = phases.by_phase(frames,truth,10*parent["index"][key]["meta"]["fps"])
                if mode in originals[key]:
                    require(stats["phases"][0]=={k:originals[key][mode][k] for k in phases.FIELDS},
                            "Khác S09 tại pha 0")
                if case==upstream.protocol.joint.ZERO:
                    old = expected["results"][key]["arms"][mode]
                    require(all(stats[k]==old[k] for k in stats),"Không tái lập D03")
                metrics[mode] = stats
            values[key] = {mode:difference(metrics[MODES[0]],metrics[mode],phases.compare)
                           for mode in MODES[1:]}
        results.append(dict(case=list(case),results=values))
        print(len(results),label,round(perf_counter()-before,3),flush=True)
    require(digest(path)==pin and digest(Path(__file__))==doc["script"],"Mã hoặc dấu băm thay đổi")
    save(folder/"metrics.json",dict(study="S10",seal=pin,release=False,reference="reconstructed",
        independent=False,control=MODES[0],horizon=150,base=D03,cases=results))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("action",choices=["predict","score"])
    p.add_argument("root",type=Path)
    p.add_argument("index",type=int)
    p.add_argument("--pin")
    p.add_argument("--until",required=True,type=datetime.fromisoformat)
    args = p.parse_args()
    batch(args.index)
    require(args.until.tzinfo is not None and args.until>datetime.now(timezone.utc),"Thiếu thời gian")
    folder = args.root/("S10-"+str(args.index))
    if args.action=="predict":
        folder.mkdir(exist_ok=False)
        spec = experiments(args.root,folder,args.index,True)
        save(folder/"seal.json",spec)
        print(digest(folder/"seal.json"))
    else:
        sys.path[:0]=[str(ROOT/".tools"/q) for q in ("ss-cu121","ss-box-test")]
        score(args.root,folder,args.index,args.pin,args.until)


if __name__=="__main__":
    main()
