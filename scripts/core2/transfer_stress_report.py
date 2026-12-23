"""Đối chiếu hai lượt EXT-D14–16 và xuất các bảng chỉ chứa số tổng hợp."""
import argparse
import csv
from datetime import datetime
from hashlib import sha256
import io
import json
from math import isclose
from pathlib import Path

from . import runtime, transfer_audit as audit, transfer_check as qa, transfer_tables as tables
from . import transfer_cadence as rates, transfer_crowd as crowd, transfer_dropout as drop
from . import transfer_visibility_report as vis

EVIDENCE = "EXT_STRESS_EVIDENCE.json"
JOBS = {"EXT-D14":("dropout","a","b"),"EXT-D15":("cadence","c","d"),"EXT-D16":("crowd","a","b")}
NAMES = ("WILD_DROPOUT","WILD_DENSITY","CITIC_CADENCE","CITIC_CADENCE_PEOPLE","MOT20_CROWD")


def record(root,name,command):
    r = qa.records(root,[name])[name]
    t,u = [datetime.fromisoformat(r[f]) for f in ("start","stop")]
    parts = r["command"].split()
    qa.check(len(parts)==3 and parts[0]=="scripts.core2.transfer_"+command and
             Path(parts[1]).resolve()==root.resolve() and Path(parts[2]).resolve()==(root/name).resolve() and
             t.tzinfo and u.tzinfo and u>t and abs((u-t).total_seconds()-r["seconds"])<.001 and
             len(r["commit"])==40,"Mốc thời gian hoặc lệnh không hợp lệ")
    path = root/name/"timing.json"
    meta = json.loads(path.read_bytes())
    qa.check(0 < meta["seconds"] <= r["seconds"]+1 and meta["peakProcessBytes"]>0,
             "Sai thời gian hoặc bộ nhớ")
    item = dict(r,receipt=runtime.pin(root/(name+".json")),timing=runtime.pin(path),
                peakProcessBytes=meta["peakProcessBytes"],peakAllocatedGPUBytes=meta.get("peakGPU"))
    if command=="dropout":
        qa.check(meta["audit"]["preflight"]==drop.factors.PROOF and not meta["audit"]["release"],
                 "Thiếu kiểm nguồn WILDTRACK")
        item["retries"] = len(meta["audit"]["retries"])
    if command=="crowd":
        old = runtime.verify(crowd.ABCD/"mot-one-y.seal",crowd.HISTORIC)
        p = root/name/"mot-one-y.json"
        new = runtime.verify(p.with_suffix(".seal"),meta["capture"])
        boxes = runtime.verify(p,new["sha"])
        qa.check(dict(new,sha=old["sha"])==old and boxes["frames"]==
                 runtime.verify(crowd.ABCD/"mot-one-y.json",old["sha"])["frames"],"Đổi bộ hộp MOT20")
        item.update(capture=meta["capture"],captureSeconds=meta["captureSeconds"])
    return item


def spatial(name, arm, m, meta):
    row = dict(scenario=name,arm=arm,mode=tables.MODES[arm],observed=sum(
               c.get("observed",0) for c in meta["cameras"].values()),projected=meta["kept"],
               **tables.fields(m,(*tables.CORE,*tables.SPATIAL)))
    checked = m["vsDuel"]
    for label in ("gap","adjacent"):
        row.update({"duel_"+label+"_"+k:v for k,v in checked[label].items()})
    return row


def wild(root,cfg,seal,stats):
    base,subset,pin,old = drop.factors.BASE["wild"]
    qa.check(cfg["parent"]==pin and cfg["scores"]==old and set(cfg["cases"])==set(drop.CASES),
             "Đổi X03")
    control = runtime.verify(root/base/"seal.json",pin)
    previous = runtime.verify(root/base/"metrics.json",old)
    numbers = control["diagnostics"][subset]["cameras"]
    main,density = [],[]
    qa.check(stats["cases"].keys()==seal["predictions"].keys()==seal["diagnostics"].keys()
             ==drop.CASES.keys(),"Thiếu kịch bản mất góc")
    for case,missing in drop.CASES.items():
        diag = seal["diagnostics"][case]
        qa.check(cfg["cases"][case]==list(missing) and diag["ticks"]==400 and
                 diag["kept"]==sum(numbers[str(c)]["projected"] for c in drop.CAMS if c not in missing) and
                 all((not any(diag["cameras"][str(c)].values())) if c in missing else
                     diag["cameras"][str(c)]==numbers[str(c)] for c in drop.CAMS),"Thay luồng khác")
        qa.check(set(stats["cases"][case])==set(seal["predictions"][case])==set(drop.ARMS),"Sai nhánh")
        for arm in drop.ARMS:
            data = stats["cases"][case][arm]
            if not missing:
                qa.check(data["score"]==previous["scores"][subset][arm] and
                         seal["predictions"][case][arm]==control["predictions"][subset][arm],
                         "Khác đối chứng X03")
            row = spatial(case,arm,data["score"],diag)
            for label,part in data["versusClean"].items():
                row.update({"clean_"+label+"_"+k:v for k,v in part.items()})
            main.append(dict(row,missingCameras="|".join("C"+str(c) for c in missing),ticks=diag["ticks"]))
            density.extend(dict(scenario=case,arm=arm,**item) for item in data["density"])
    return main,density


def citic(root,cfg,seal,stats):
    base,subset,pin,old = rates.factors.BASE["citic"]
    qa.check(cfg["parent"]==pin and cfg["scores"]==old and cfg["source"]==rates.factors.VIDEO and
             cfg["oneHz"]==list(rates.ONLINE),"Đổi X02")
    control = runtime.verify(root/base/"seal.json",pin)
    previous = runtime.verify(root/base/"metrics.json",old)
    failed = runtime.verify(root/"EXT-D15b/seal.json",
                            "8a896611f73f8d18b36df76ccb983868e108e66dbd5b5901d64d39c2d89951ab")
    qa.check(seal["predictions"]==failed["predictions"] and seal["diagnostics"]==failed["diagnostics"]
             and seal["clocks"]==failed["clocks"],"Đổi dự đoán trước và sau sửa hiển thị")
    main,people = [],[]
    qa.check(stats["cases"].keys()==seal["predictions"].keys()==seal["diagnostics"].keys()
             ==rates.CASES.keys(),"Thiếu kịch bản nhịp")
    for case,(hz,where) in rates.CASES.items():
        diag,clock = seal["diagnostics"][case],seal["clocks"][case]
        qa.check(clock["index"]==runtime.digest(rates.schedule(4087,hz)) and
                 clock["common"]==runtime.digest(list(range(0,4087,25))) and clock["commonTicks"]==164 and
                 clock["ticks"]==diag["ticks"]==len(rates.schedule(4087,hz)) and
                 diag["kept"]==sum(v["projected"] for v in diag["cameras"].values()),"Sai đồng hồ D15")
        for sample in ("sampled","shared"):
            arms = rates.ONLINE if hz==1 else rates.ARMS
            block = stats["cases"][case][sample]
            qa.check(set(block)==set(arms)==set(seal["predictions"][case]),"Sai nhánh D15")
            for arm in arms:
                m = block[arm]
                if where=="native" and sample=="sampled":
                    qa.check({k:v for k,v in m.items() if k!="byActor"}==previous["scores"][subset][arm] and
                             seal["predictions"][case][arm]==control["predictions"][subset][arm],
                             "Khác đối chứng X02")
                if hz==1:
                    qa.check(m==stats["cases"][case]["sampled"][arm],"1 Hz thay mốc")
                row = spatial(case,arm,m,diag)
                main.append(dict(row,sample=sample,hz=hz,stage=where,detector=clock["detector"],
                                 ticks=clock["ticks"],evaluated=clock["ticks"] if sample=="sampled" else 164))
                people.extend(dict(scenario=case,arm=arm,sample=sample,actor=p,**v)
                              for p,v in m["byActor"].items())
    return main,people


def crowded(cfg,seal,stats):
    qa.check(cfg["parent"]==crowd.HISTORIC and cfg["local"]==crowd.LOCAL and cfg["scores"]==crowd.SCORES and
             cfg["manifest"]==crowd.MANIFEST and cfg["trackeval"]==crowd.te.SOURCE and
             cfg["fixture"]==crowd.te.FIXTURE and set(stats["scores"])==set(crowd.ARMS)==
             set(seal["predictions"]),"Sai nguồn MOT20")
    boxes = runtime.verify(crowd.ABCD/"mot-one-y.json",runtime.verify(crowd.ABCD/"mot-one-y.seal",
                           crowd.HISTORIC)["sha"])
    qa.check(seal["detections"]==runtime.digest(boxes["frames"]) and seal["local"]==
             runtime.verify(crowd.ABCD/"mot-C.seal",crowd.LOCAL)["sha"],"Thiếu đối chiếu local")
    rows = []
    for arm in crowd.ARMS:
        doc = stats["scores"][arm]
        row = dict(arm=arm,mode=tables.MODES[arm],people=doc["people"],issued=doc["issued"],
                   **doc["box"],**{"te_"+k:v for k,v in doc["trackeval"].items()})
        for label,part in doc["vsDuel"].items():
            row.update({"duel_"+label+"_"+k:v for k,v in part.items()})
        rows.append(row)
    return rows

def index_by(rows,*fields):
    result = {}
    for r in rows:
        k = tuple(r[f] for f in fields)
        qa.check(k not in result and None not in r and None not in r.values(),"Thiếu cột hoặc hàng lặp")
        result[k] = r
    return result


def check_pairs(r,other,prefix,fields):
    for label,key in (("adjacent",fields[0]),("gap",fields[1])):
        p = prefix+"_"+label+"_"
        common,stopped,appeared,both,before,after,delta = (int(r[p+k]) for k in
            ("common","stopped","appeared","both","beforeOnlyChanges","afterOnlyChanges","reductionOnCommon"))
        qa.check(min(common,stopped,appeared,both,before,after)>=0 and stopped+appeared+both<=common and
                 stopped-appeared==delta,"Thiếu cặp hoặc sai hướng")
        if key:
            qa.check(stopped+both+before==int(other[key]) and appeared+both+after==int(r[key]),
                     "Lệch số lần đổi trên cặp chung")


def check_spatial(item):
    ref,pred,tp,fp,fn,idtp,idfp,idfn = audit.integer(item,"reference predicted tp fp fn idtp idfp idfn")
    qa.check(min(tp,fp,fn,idtp,idfp,idfn)>=0 and tp+fn==ref==idtp+idfn and tp+fp==pred==idtp+idfp and
             isclose(float(item["idf1"]),2*idtp/(ref+pred),abs_tol=1e-12) and
             int(item["observed"])>=int(item["projected"])>=0,"Sai số đếm sàn")


def check_tables(data):
    wild_rows,bands,cadence,persons,mot = (data[k] for k in NAMES)
    w = index_by(wild_rows,"scenario","arm")
    b = index_by(bands,"scenario","arm","band")
    qa.check(set(w)=={(k,a) for k in drop.CASES for a in drop.ARMS} and
             set(b)=={(*k,band) for k in w for band in drop.BANDS},"Thiếu hàng D14")
    for (case,arm),item in w.items():
        check_spatial(item)
        check_pairs(item,w[case,"duel"],"duel",("switches","changesAfterGap"))
        check_pairs(item,w["full",arm],"clean",("switches","changesAfterGap"))
        parts = [b[case,arm,z] for z in drop.BANDS]
        qa.check(int(item["reference"])==9518 and int(item["ticks"])==sum(int(v["frames"]) for v in parts)==400
                 and all(sum(int(v[k]) for v in parts)==int(item[k]) for k in
                         ("reference","predicted","tp","fp","fn","adjacent","switches")) and
                 isclose(sum(int(v["absolute"]) for v in parts),400*float(item["countMAE"])),
                 "Sai tổng các mức mật độ")
        for v in parts:
            adj,switch,n,absolute = audit.integer(v,"adjacent switches frames absolute")
            qa.check(0<=switch<=adj and n>=0 and (isclose(float(v["rate"]),switch/adj) if adj else not v["rate"])
                     and (isclose(float(v["countMAE"]),absolute/n) if n else not v["countMAE"]),
                     "Sai tỷ lệ theo mật độ")
    c = index_by(cadence,"scenario","sample","arm")
    p = index_by(persons,"scenario","sample","arm","actor")
    qa.check(set(c)=={(k,s,a) for k,(hz,_) in rates.CASES.items() for s in ("shared","sampled")
                      for a in (rates.ARMS if hz>1 else rates.ONLINE)} and
             set(p)=={(*k,z) for k in c for z in ("A","B")},"Thiếu trường hợp D15")
    for (case,sample,arm),item in c.items():
        check_spatial(item)
        check_pairs(item,c[case,sample,"duel"],"duel",("switches","changesAfterGap"))
        hz,where = rates.CASES[case]
        parts = [p[case,sample,arm,z] for z in ("A","B")]
        ticks = len(rates.schedule(4087,hz))
        qa.check(int(item["ticks"])==ticks and int(item["hz"])==hz and item["stage"]==where and
                 int(item["evaluated"])==(164 if sample=="shared" else ticks) and
                 int(item["reference"])==(71 if sample=="shared" else {25:1769,5:353,2:141,1:71}[hz]) and
                 all(sum(int(v[k]) for v in parts)==int(item[k]) for k in
                     ("reference","tp","fn","adjacent","switches","changesAfterGap")) and
                 sum(int(v["minIDTP"]) for v in parts)<=int(item["idtp"])<=sum(int(v["maxIDTP"]) for v in parts),
                 "Lệch mẫu D15")
    m = index_by(mot,"arm")
    qa.check(set(m)=={(a,) for a in crowd.ARMS},"Thiếu nhánh MOT20")
    for (arm,),r in m.items():
        ref,active,ignored,retained,tp,fp,fn,idtp,idfp,idfn = audit.integer(
            r,"reference active ignored retained tp fp fn IDTP IDFP IDFN")
        qa.check(int(r["frames"])==500 and ref==44653==tp+fn==idtp+idfn and
                 active-ignored==retained==tp+fp==idtp+idfp and
                 all(r[k]==m["prior",][k] for k in ("reference","active","retained","ignored","tp","fp","fn")) and
                 all(r[k]==r["te_"+k] for k in ("IDTP","IDFP","IDFN")) and
                 isclose(float(r["IDF1"]),2*idtp/(ref+retained)) and isclose(float(r["IDF1"]),float(r["te_IDF1"])),
                 "Sai đối chiếu hộp và TrackEval")
        clr,cfp,cfn,idsw = audit.integer(r,"te_CLR_TP te_CLR_FP te_CLR_FN te_IDSW")
        qa.check(clr+cfp==retained and clr+cfn==ref and
                 isclose(float(r["te_MOTA"]),1-(cfp+cfn+idsw)/ref,abs_tol=1e-12),"Sai tổng CLEAR")
        check_pairs(r,m["duel",],"duel",(None,None))
        qa.check(sum(int(r["duel_"+s+"_"+f]) for s in ("adjacent","gap")
                 for f in ("both","appeared","afterOnlyChanges"))==int(r["IDSW"]),"Sai IDSW BOX-T")
    return sum(map(len,data.values()))


def verify(folder,pin):
    meta = json.loads(audit.read(folder/EVIDENCE,pin))
    qa.check(not meta["release"] and meta["parent"]==vis.PARENT and set(meta["tables"])==set(NAMES)
             and meta["policy"]==runtime.pin(folder/drop.POLICY.name),"Khác nguồn hoặc quyết định")
    qa.check(set(meta["jobs"])=={k+s for k,(_,x,y) in JOBS.items() for s in (x,y)} and
             all(r["exit"]==0 for r in meta["jobs"].values()),"Thiếu biên nhận")
    qa.check(set(meta["excluded"])=={"EXT-D15a","EXT-D15b"} and
             all(r["exit"]!=0 for r in meta["excluded"].values()),"Sai lượt loại")
    parent = json.loads(audit.read(folder/"EXTERNAL_EVIDENCE.json",vis.PARENT))
    data = {}
    for name,r in meta["tables"].items():
        raw = audit.read(folder/(name+".csv"),r["sha256"])
        data[name] = list(csv.DictReader(io.StringIO(raw,newline="")))
        qa.check(len(data[name])==r["rows"],"Bảng thiếu dòng")
    qa.check(all(meta["sourceSHA"].get(k,v)==v for k,v in parent["sourceSHA"].items()),
             "Mã cũ khác băm")
    count = check_tables(data)
    print("Đã kiểm",count,"hàng của ba tập chịu lỗi và cảnh đông")
    return count


def run(root,out):
    qa.check(out is not None and not out.exists() and
             out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Cần đích cache mới")
    parent = json.loads(audit.read(qa.REPORT/"EXTERNAL_EVIDENCE.json",vis.PARENT))
    jobs,sessions,configs,content = {},{},[],[]
    for k,(driver,x,y) in JOBS.items():
        for key in (k+x,k+y):
            jobs[key] = record(root,key,driver)
        stamps,cfg,seal,stats = qa.pair(root,k+x,k+y)
        qa.check(cfg["policy"]==runtime.pin(drop.POLICY) and cfg["seed"]==22012 and not cfg["release"],
                 "Đổi giao thức")
        sessions[k] = stamps
        configs.append((driver,cfg["pipeline"]))
        if k=="EXT-D14":
            content.extend(wild(root,cfg,seal,stats))
        if k=="EXT-D15":
            content.extend(citic(root,cfg,seal,stats))
        if k=="EXT-D16":
            content.append(crowded(cfg,seal,stats))
    pins = qa.code_pins(configs)
    qa.check(all(parent["sourceSHA"].get(name,pin)==pin for name,pin in pins.items()),"Đổi mã chung")
    failed = ("EXT-D15a","EXT-D15b")
    excluded = qa.records(root,failed,failed)
    audit_record = qa.records(root,["QA-EXT-MOT20-source"])["QA-EXT-MOT20-source"]
    qa.check(audit_record["command"]=="scripts.dense_mot20","Chưa kiểm nguồn MOT20")
    out.mkdir(exist_ok=False,parents=True)
    written = {name:tables.write(out/(name+".csv"),rows) for name,rows in zip(NAMES,content,strict=True)}
    meta = dict(parent=vis.PARENT,policy=runtime.pin(drop.POLICY),report=runtime.pin(Path(__file__)),
                tables=written,jobs=jobs,sessions=sessions,excluded=excluded,sourceSHA=pins,
                mot20Audit=audit_record,trackeval=crowd.te.REV,release=False)
    raw = (json.dumps(meta,ensure_ascii=False,indent=2,sort_keys=True,allow_nan=False)+"\n").encode()
    with (out/EVIDENCE).open("xb") as handle:
        handle.write(raw)
    stamp = sha256(raw).hexdigest()
    # Giao thức và bản kê tham chiếu vẫn ở thư mục báo cáo chính.
    check_tables({name:list(csv.DictReader((out/(name+".csv")).read_text(encoding="utf8").splitlines()))
                  for name in NAMES})
    print(stamp)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    parser.add_argument("--verify")
    args = parser.parse_args()
    if args.verify:
        verify(args.root,args.verify)
    else:
        run(args.root,args.out)
