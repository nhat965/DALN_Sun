"""Kiểm tra D26 với ma trận gốc và ba giao thức chấm, không xuất mã cá nhân."""
import argparse
from math import isclose
from pathlib import Path
import sys

from . import runtime, transfer_check as qa, transfer_id_loss as loss
from . import transfer_window_report as windows, transfer_mechanism_report as mech

PARENT = "ec8361c7c74eb41345d47c83b135ba7b3e0f1f37bc3040cf141022b586d63b8b"
BASE = "a4963454080585f5f5d2ef7d488406f56e59c5aa8036e01dda6b3ba5e9fa9a39"
EVIDENCE = "EXT_ID_EVIDENCE.json"
POLICIES = (loss.POLICY,)
JOBS = {"EXT-D26W":("id_wild",0),"EXT-D26S":("id_sessions",0)}
NAMES = ("ID_LOSS_COMPONENTS","ID_LOSS_CONTRASTS")
SURFACE = ("WILDTRACK","CITIC-Y9")
LOSSES = ("unsupported","scattered","competing")
stress,factors = windows.stress,windows.gap.factors


def metric(name):
    return "Spatial IDF1" if name in SURFACE else "IDF1 hộp"


def check_component(r):
    n,p,h,m,t,a,b,c = windows.number(r,"reference predicted supported independent IDTP unsupported scattered competing")
    k,w,u,z,i = windows.number(r,"people ambiguous none noCredit issued")
    qa.check(k>0 and n>=k and u<=z<=k and w+z<=k and u<=a and i<=p and
             t<=min(m,p) and n-h==a and h-m==b and m-t==c and
             isclose(float(r["IDF1"]),2*t/(n+p),rel_tol=1e-12,abs_tol=1e-12),"Sai thành phần mất hỗ trợ")
    qa.check(r["metric"]==metric(r["session"]) and
             (r["session"] not in SURFACE or h<=p),"Lẫn giao thức hộp và sàn")


def check_contrast(r,b,a):
    k, = windows.number(b,"people")
    pos,neg,even,unclear = windows.number(r,"improved worse tied uncertain")
    delta = int(a["IDTP"])-int(b["IDTP"])
    low,high = int(r["minOmit"]),int(r["maxOmit"])
    effects = [int(r["saved_"+f]) for f in LOSSES]
    qa.check(all(a[f]==b[f] for f in ("session","metric","people","reference")) and
             r["metric"]==b["metric"] and pos+neg+even+unclear==k and
             unclear<=int(b["ambiguous"])+int(a["ambiguous"]) and
             -int(b["IDTP"])<=low<=high<=int(a["IDTP"]) and
             effects==[int(b[f])-int(a[f]) for f in LOSSES] and sum(effects)==delta==int(r["deltaIDTP"])
             and isclose(float(r["deltaIDF1"]),float(a["IDF1"])-float(b["IDF1"]),abs_tol=1e-12),
             "Mâu thuẫn so sánh ghép một đối một")


def check_tables(data):
    rows = stress.index_by(data[NAMES[0]],"session","arm")
    effects = stress.index_by(data[NAMES[1]],"session","parent","arm")
    keys = {k[0] for k in rows}
    expected = {*SURFACE,"MOT17-04-DPM","MOT17-11-DPM","MOT20-A","MOT20-C"}
    qa.check(len(keys)==17 and expected<=keys and keys.isdisjoint(windows.CLIPS) and
             set(rows)=={(s,a) for s in keys for a in loss.ARMS} and
             set(effects)=={(s,b,a) for s in keys for b,a in loss.CONTRASTS},"Thiếu nguồn hoặc nhánh D26")
    for r in rows.values():
        check_component(r)
    for (k,b,a),r in effects.items():
        check_contrast(r,rows[k,b],rows[k,a])
    return len(rows)+len(effects)


def old_scores(folder):
    """Khôi phục đúng mẫu số đã công bố. Không gộp hai bộ hộp của MOT20."""
    parent = runtime.verify(folder/mech.EVIDENCE,PARENT)
    middle = runtime.verify(folder/windows.EVIDENCE,mech.PARENT)
    original = stress.audit.load(folder,BASE)["EXTERNAL_RESULTS"]
    prior = {}
    def add(k,r,n,p,score,t=None):
        if r["arm"] not in loss.ARMS:
            return
        key = (k,r["arm"])
        qa.check(key not in prior,"Lặp nguồn cũ")
        prior[key] = (int(r[n]),int(r[p]),float(r[score]),int(r[t]) if t else None,int(r["people"]))
    for r in original:
        if r["metric"]=="IDF1 hộp":
            add(r["session"],r,"reference","active","IDF1","IDTP")
        elif r["session"] in ("full","CITIC-Y9"):
            add("WILDTRACK" if r["session"]=="full" else r["session"],r,
                "reference","predicted","spatialIDF1","spatialIDTP")
    for r in windows.load_csv(folder,parent)["MOT17_ACTIVE"]:
        add(r["session"],r,"referenceObservations","retainedPredictedObservations","IDF1")
    for r in windows.load_csv(folder,middle)["MOT20_DETECTORS"]:
        add("MOT20-"+r["source"],r,"reference","retained","IDF1","IDTP")
    return prior


def check_previous(folder,rows):
    prior = old_scores(folder)
    by = stress.index_by(rows,"session","arm")
    qa.check(by.keys()==prior.keys(),"Tập điểm trước và sau khác nhau")
    for key,r in by.items():
        n,p,score,t,k = prior[key]
        qa.check((int(r["reference"]),int(r["predicted"]),int(r["people"]))==(n,p,k) and
                 (t is None or int(r["IDTP"])==t) and
                 isclose(float(r["IDF1"]),score,abs_tol=1e-12,rel_tol=1e-12),"Khác điểm gốc "+str(key))


def verify(folder,pin):
    meta,data = windows.verified(folder,pin,sys.modules[__name__])
    qa.check(meta["base"]==BASE and all(meta["jobs"]["EXT-D26W"+s]["retries"]>=0 and
             meta["jobs"]["EXT-D26W"+s]["peakAllocatedGPUBytes"]>0 for s in "ab"),"Sai nguồn ảnh")
    check_previous(folder,data[NAMES[0]])
    n = check_tables(data)
    print("Đã kiểm",n,"dòng D26 và đối chiếu 85 điểm gốc")
    return n


def run(root,out):
    meta,inputs = windows.side_data(root,JOBS,POLICIES)
    meta.update(base=BASE,collector=runtime.pin(Path(windows.__file__)))
    parent = runtime.verify(qa.REPORT/mech.EVIDENCE,PARENT)
    middle = runtime.verify(qa.REPORT/windows.EVIDENCE,mech.PARENT)
    for prev in (parent,middle):
        qa.check(all(prev["sourceSHA"].get(k,v)==v for k,v in meta["sourceSHA"].items()),"Đổi mã chung")
    for suffix in "ab":
        key = "EXT-D26W"+suffix
        timing = runtime.verify(root/key/"timing.json",meta["jobs"][key]["timing"])
        audit = timing["audit"]
        qa.check(audit["preflight"]==factors.PROOF and audit["release"] is False and timing["peakGPU"]>0,
                 "Không xác minh ảnh trước khi chạy")
        meta["jobs"][key]["retries"] = len(audit["retries"])
    cfg,seal,w = inputs["EXT-D26W"]
    base,part,pin,scores = factors.BASE["wild"]
    wild = runtime.verify(root/base/"seal.json",pin)
    qa.check(cfg["parent"]==pin and cfg["scores"]==scores and seal["predictions"]==wild["predictions"][part]
             and seal["diagnostics"]==wild["diagnostics"][part] and set(w["sessions"])=={"WILDTRACK"},
             "Thay luồng X03")
    settings,record,other = inputs["EXT-D26S"]
    qa.check(settings["citic"]==factors.BASE["citic"][2] and settings["mot17"]==parent["sessions"]["EXT-D22"]["metrics"]
             and settings["mot20"]==middle["sessions"]["EXT-D19"]["metrics"] and
             settings["trackeval"]==mech.mot17.te.SOURCE and set(other["sessions"])==set(record["predictions"])
             and len(other["sessions"])==16 and "WILDTRACK" not in other["sessions"] and
             settings["arms"]==cfg["arms"]==list(loss.ARMS),"Lệch luồng đã khóa")
    rows,contrasts = [],[]
    for key,item in sorted({**w["sessions"],**other["sessions"]}.items()):
        header = dict(session=key,metric=metric(key))
        for arm,stat in item["arms"].items():
            rows.append(dict(header,arm=arm,**stat))
        contrasts.extend(dict(header,**r) for r in item["contrasts"])
    check_previous(qa.REPORT,rows)
    windows.write_tables(out,sys.modules[__name__],meta,(rows,contrasts))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    parser.add_argument("--verify")
    args = parser.parse_args()
    verify(args.root,args.verify) if args.verify else run(args.root,args.out)
