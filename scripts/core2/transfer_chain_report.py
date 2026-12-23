"""D27. Kiểm giao nguồn đã can thiệp, đối chứng X03 và D20, chỉ xuất điểm tổng."""
import argparse
from math import isclose
from pathlib import Path
import sys

from . import runtime,transfer_check as qa,transfer_footpoint_chain as chain
from . import transfer_id_report as identity,transfer_mechanism_report as mech,transfer_window_report as windows

PARENT = "7527a42f2dcadeb198daeb93987b02267738077a0f65ff61157efe1cedf02f4d"
EVIDENCE = "EXT_CHAIN_EVIDENCE.json"
POLICIES = (chain.POLICY,)
JOBS = {"EXT-D27":("footpoint_chain",0)}
NAMES = ("WILD_FOOTPOINT_CHAIN",)
stress,cam = windows.stress,chain.camera
FIELDS = ("switches","changesAfterGap")


def check_tables(data):
    rows = data[NAMES[0]]
    index = stress.index_by(rows,"axis","arm")
    qa.check(set(index)=={(axis,a) for axis in chain.foot.AXES for a in chain.ARMS},"Thiếu nhánh D27")
    for (axis,a),r in index.items():
        direct = index["original",a]
        stress.check_spatial(r)
        stress.check_pairs(r,index[axis,"duel"],"duel",FIELDS)
        stress.check_pairs(r,direct,"original",FIELDS)
        qa.check(r["eligible"]=="0" and r["oracle"]=="1" and
                 windows.number(r,"ticks projected reference people commonSources")==[400,25776,9518,313,18384]
                 and r["observed"]==direct["observed"] and
                 sum(windows.number(r," ".join(cam.TP)))==int(r["tp"]) and
                 sum(windows.number(r," ".join(cam.FP)))==int(r["fp"]) and
                 int(r["idtp"])<=int(r["tp"]),"Sai tập đánh giá D27")
        for p in ("original","duel"):
            for s in ("adjacent","gap"):
                k = p+"_"+s+"_"
                qa.check(sum(windows.number(r," ".join(k+field for field in
                        ("improved","worse","unchanged","noOpportunity"))))==313,"Lệch số người")
                if (p=="original" and axis=="original") or (p=="duel" and a=="duel"):
                    qa.check(not any(windows.number(r," ".join(k+f for f in (
                        "appeared","stopped","improved","worse","beforeOnly","afterOnly")))),"Lệch tự đối chứng")
    return len(rows)


def check_parent(folder,rows,meta):
    prior = runtime.verify(folder/identity.EVIDENCE,PARENT)
    old = runtime.verify(folder/mech.EVIDENCE,identity.PARENT)
    prev = runtime.verify(folder/windows.EVIDENCE,mech.PARENT)
    qa.check(all(prior["sourceSHA"].get(k,v)==v for k,v in meta["sourceSHA"].items()) and
             old["sessions"]["EXT-D25"]["metrics"]==chain.D25,"Thay mã hoặc D25")
    by_cam = {r["camera"]:int(r["common"]) for r in windows.load_csv(folder,old)["WILD_FOOTPOINT_ORACLE"]
              if r["rule"]=="full" and r["axis"]=="original"}
    qa.check(by_cam==meta["changedSet"] and sum(by_cam.values())==18384,"Thay số nguồn can thiệp")
    base = stress.audit.load(folder,identity.BASE)["EXTERNAL_RESULTS"]
    groups = windows.load_csv(folder,prev)["WILD_GROUP_SOURCES"]
    for row in rows:
        if row["axis"]!="original":
            continue
        a = row["arm"]
        ref = stress.audit.only(base,session="full",arm=a)
        qa.check(all(row[k]==ref[k] for k in ("predicted","switches","changesAfterGap","tp","fp","fn","minorityRows"))
                 and row["idtp"]==ref["spatialIDTP"] and isclose(float(row["idf1"]),float(ref["spatialIDF1"])),
                 "Thay số gốc X03")
        if a in cam.ARMS:
            qa.check(all(sum(int(r[k]) for r in groups if r["arm"]==a)==int(row[k]) for k in cam.TP+cam.FP),
                     "Khác phân loại D20")


def flatten(stats,seal):
    rows = []
    for axis in chain.foot.AXES:
        info = seal["diagnostics"][axis]
        for a in chain.ARMS:
            s = stats["scores"][axis][a]
            r = dict(axis=axis,arm=a,oracle=1,eligible=0,commonSources=sum(seal["changedSet"].values()),
                     ticks=info["ticks"],observed=sum(v["observed"] for v in info["cameras"].values()),
                     projected=info["kept"],**windows.tables.fields(s,(*windows.tables.CORE,*windows.tables.SPATIAL)),
                     **s["votes"])
            for name,comps in (("original",s["vsOriginal"]),("duel",s["vsDuel"])):
                for kind,part in comps.items():
                    r.update({name+"_"+kind+"_"+k:v for k,v in part.items()})
            rows.append(r)
    return rows


def verify(folder,pin):
    meta,data = windows.verified(folder,pin,sys.modules[__name__])
    qa.check(all(r["peakAllocatedGPUBytes"]>0 and r["retries"]>=0 and r["beforeLabels"]==meta["before"]
                 for r in meta["jobs"].values()),"Kiểm ảnh chưa đủ")
    check_parent(folder,data[NAMES[0]],meta)
    n = check_tables(data)
    print("Đã đối chiếu",n,"dòng với X03, D20 và D25")
    return n


def run(root,out):
    meta,inputs = windows.side_data(root,JOBS,POLICIES)
    cfg,seal,stats = inputs["EXT-D27"]
    base,part,pin,old = chain.factors.BASE["wild"]
    first = runtime.verify(root/base/"seal.json",pin)
    qa.check(cfg["parent"]==pin and cfg["scores"]==old and cfg["views"]==chain.D25 and
             cfg["arms"]==list(chain.ARMS) and cfg["axes"]==list(chain.foot.AXES) and
             all(x["oracle"] is True and x["eligible"] is False for x in (cfg,seal,stats)) and
             first["predictions"][part]==seal["predictions"]["original"] and
             first["diagnostics"][part]==seal["diagnostics"]["original"],"Sai oracle hoặc đối chứng X03")
    for k,r in meta["jobs"].items():
        timing = runtime.verify(root/k/"timing.json",r["timing"])
        before = runtime.verify(root/k/"before_labels.json",seal["before"])
        qa.check(timing["audit"]["preflight"]==chain.factors.PROOF and timing["audit"]["release"] is False
                 and r["peakAllocatedGPUBytes"]>0 and before["policy"]==seal["policy"]
                 and before["predictions"]==first["predictions"][part] and
                 before["diagnostics"]==first["diagnostics"][part],"Sai đầu vào D27")
        r.update(beforeLabels=seal["before"],retries=len(timing["audit"]["retries"]))
    meta.update(changedSet=seal["changedSet"],before=seal["before"],collector=runtime.pin(Path(windows.__file__)))
    rows = flatten(stats,seal)
    check_parent(qa.REPORT,[{k:str(v) for k,v in r.items()} for r in rows],meta)
    windows.write_tables(out,sys.modules[__name__],meta,(rows,))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    parser.add_argument("--verify")
    args = parser.parse_args()
    verify(args.root,args.verify) if args.verify else run(args.root,args.out)
