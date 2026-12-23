"""Tổng hợp D17–20. Chỉ đưa số liệu tổng hợp và băm vào báo cáo."""
import argparse
from collections import Counter
import csv
from hashlib import sha256
from io import StringIO
import json
from math import isclose
from pathlib import Path

from . import runtime, transfer_check as qa, transfer_stress_report as stress, transfer_tables as tables
from . import transfer_interruptions as gap, transfer_detector_replay as detectors
from . import transfer_projection_audit as projection

PARENT = "fd9f968f199d7ef95e98115cf0e6a6f7a4a11fcf33f207aa5a5809dc3d0b9fad"
EVIDENCE = "EXT_WINDOW_EVIDENCE.json"
POLICIES = (gap.anchor.POLICY,detectors.POLICY)
JOBS = {"EXT-D17-pre-":("anchors",0),"EXT-D18":("interruptions",0),
        "EXT-D19":("detector_replay",1),"EXT-D20":("projection_audit",1)}
NAMES = ("CAVIAR_VOTE_CONTROL","RETAIL_WINDOWS","CAVIAR_WINDOWS","WINDOW_SENSITIVITY",
         "MOT20_DETECTORS","WILD_RESIDUALS","WILD_GROUP_SOURCES")
VISUAL = ("origins","visible","agrees","broken","other","missingSource","noTarget","noTargetMissing",
          "linkedWithoutTarget","unknown","unknownDisagree","wins","losses","ties")
XML = ("IDTP","IDFP","IDFN","IDSW","Frag","tp","fp","fn","adjacentChanges","gapChanges",
       "eligible","same","changed","missing","wrongLink","unmatchedLink","broken","duel_gap_reductionOnCommon")
CLIPS = {"retail-"+str(i) for i in range(1,5)}


def number(r,fields):
    values = [int(r[k]) for k in fields.split()]
    qa.check(min(values)>=0,"Số đếm âm")
    return values


def side_data(root,jobs,policies):
    jobs_log,inputs,configs = {},{},[]
    sessions = {}
    for key,(driver,i) in jobs.items():
        for name in (key+"a",key+"b"):
            r = stress.record(root,name,driver)
            if driver in ("projection_audit","label_oracle","footpoint"):
                timing = json.loads((root/name/"timing.json").read_bytes())
                qa.check(timing["audit"]["preflight"]==gap.factors.PROOF and not timing["audit"]["release"]
                         and r["peakAllocatedGPUBytes"]>0,"Sai kiểm định ảnh WILDTRACK")
                r["retries"] = len(timing["audit"]["retries"])
                if driver=="label_oracle":
                    r["beforeLabels"] = runtime.pin(root/name/"before_labels.json")
            jobs_log[name] = r
        if driver=="anchors":
            seal = gap.get_schedule(root)
            cfg = runtime.verify(root/(key+"a")/"config.json",seal["policy"])
            files = dict(config=seal["policy"],seal=gap.PRE)
            qa.check(all(not (root/(key+"a")/s).samefile(root/(key+"b")/s)
                         for s in ("config.json","seal.json")),"Trùng lượt D17")
            stats = {}
        else:
            files,cfg,seal,stats = qa.pair(root,key+"a",key+"b")
        qa.check(cfg["policy"]==runtime.pin(policies[i]) and cfg["seed"]==22012 and not cfg["release"],
                 "Đổi giao thức "+key)
        sessions[key] = files
        inputs[key] = cfg,seal,stats
        configs.append((driver,cfg["pipeline"]))
    return dict(jobs=jobs_log,sessions=sessions,sourceSHA=qa.code_pins(configs)),inputs


def score_sum(rows,names):
    total = Counter()
    for r in rows:
        total.update({k:int(r[k]) for k in names})
    return total


def micro(s):
    n = 2*s["IDTP"]+s["IDFP"]+s["IDFN"]
    qa.check(n>0,"Không đủ mẫu số")
    return 2*s["IDTP"]/n


def sensitivity(rows,kind,cases):
    """Bỏ mỗi clip đúng một lần. Tính lại micro từ số đếm, không lấy trung bình clip."""
    by = stress.index_by(rows,"session","scenario","arm")
    sessions = sorted({s for s,_,_ in by})
    names = VISUAL if kind=="MP4" else XML
    results = []
    for case in cases:
        for arm in gap.ARMS:
            for omitted in ["-",*sessions]:
                def total(a):
                    return score_sum([by[k,case,a] for k in sessions if k!=omitted],names)
                b,p = total("duel"),total(arm)
                result = dict(kind=kind,scenario=case,arm=arm,omitted=omitted,
                              clips=len(sessions)-int(omitted!="-"))
                if kind=="MP4":
                    delta = p["agrees"]-b["agrees"]
                    qa.check(delta==p["wins"]-p["losses"],"Chênh cặp sai chiều")
                    result.update(deltaSame=delta,deltaWrong=p["other"]-b["other"],
                                  deltaMissing=p["missingSource"]-b["missingSource"],
                                  lower=delta-p["unknownDisagree"],upper=delta+p["unknownDisagree"])
                else:
                    result.update(deltaSame=p["same"]-b["same"],deltaWrong=p["wrongLink"]-b["wrongLink"],
                                  deltaMissing=p["missing"]-b["missing"],IDF1=micro(p),deltaIDF1=micro(p)-micro(b),
                                  fewerGapOnCommon=p["duel_gap_reductionOnCommon"],fewerChanges=b["IDSW"]-p["IDSW"])
                results.append(result)
    return results


def video_tables(seal,stats,cases):
    visual,xml = [],[]
    qa.check(len(stats["sessions"])==15 and stats["sessions"].keys()==seal["diagnostics"].keys()==
             seal["predictions"].keys(),"Sai tập video")
    for clip,session in sorted(stats["sessions"].items()):
        qa.check(set(session["cases"])==set(cases)==set(seal["diagnostics"][clip])==
                 set(seal["predictions"][clip]),"Sai tập kịch bản")
        for test in cases:
            diag = seal["diagnostics"][clip][test]
            fields = tables.fields(diag,("ticks","kept","detector","hiddenBoxes","hiddenFrames","affected",
                                         "memory","width"))
            arms = session["cases"][test]
            qa.check(set(arms)==set(gap.ARMS) and set(arms)<=set(seal["predictions"][clip][test]),
                     "Thiếu nhánh")
            for arm in gap.ARMS:
                item = arms[arm]
                s = item["score"]
                record = dict(session=clip,scenario=test,arm=arm,mode=tables.MODES[arm],**fields)
                if clip in CLIPS:
                    qa.check("IDF1" not in s and "IDSW" not in s and s["observed"]==diag["kept"],
                             "Không chấm như nhãn cho MP4")
                    visual.append(dict(record,issued=s["issued"],**item["visual"]))
                else:
                    row = dict(record,**tables.fields(s,(*tables.BOX,*tables.CORE,"frames","retained")),
                               adjacentChanges=item["adjacentChanges"],gapChanges=item["gapChanges"],
                               **item["anchors"])
                    for prefix,group in (("duel",s["vsDuel"]),("clean",item["versusClean"])):
                        for label,values in group.items():
                            row.update({prefix+"_"+label+"_"+k:v for k,v in values.items()})
                    xml.append(row)
    return visual,xml,sensitivity(visual,"MP4",cases)+sensitivity(xml,"CAVIAR",cases)


def check_visual(r,control):
    qa.check(not set(r)&{"IDF1","IDSW","HOTA","idf1","MOTA","IDTP"},"MP4 thiếu GT")
    n,v,a,b,o,m,no,nm,links,u,du,w,l,t = number(r," ".join(VISUAL))
    qa.check(n==v+no+u and v-m==a+b+o==w+l+t and links+nm<=no and du<=u and
             all(int(r[k])==int(control[k]) for k in ("origins","visible","unknown","missingSource","noTarget"))
             and a-int(control["agrees"])==w-l,"Sai mẫu số thị giác")


def check_xml(r,control,clean):
    n,a,tp,fp,fn,i,p,q,ids,x,y = number(r,"reference retained tp fp fn IDTP IDFP IDFN IDSW adjacentChanges gapChanges")
    qa.check(n==tp+fn==i+q and a==tp+fp==i+p and isclose(float(r["IDF1"]),2*i/(n+a))
             and ids==x+y and int(r["frames"])+int(r["unlabelled"])==int(r["ticks"]),
             "Sai thước đo CAVIAR")
    e,s,c,m,w,u,b = number(r,"eligible same changed missing wrongLink unmatchedLink broken")
    qa.check(e==s+c+m and c==w+u+b and all(int(r[k])==int(control[k]) for k in
             ("reference","retained","tp","fp","fn","eligible","missing")),"Lệch cặp XML")
    for prefix,peer in (("duel",control),("clean",clean)):
        stress.check_pairs(r,peer,prefix,("adjacentChanges","gapChanges"))


def check_video(visual,xml,delta,cases):
    for rows,kind in ((visual,"MP4"),(xml,"CAVIAR")):
        index = stress.index_by(rows,"session","scenario","arm")
        sessions = {s for s,_,_ in index}
        qa.check((sessions==CLIPS if kind=="MP4" else len(sessions)==11 and sessions.isdisjoint(CLIPS))
                 and set(index)=={(s,c,a) for s in sessions for c in cases for a in gap.ARMS},
                 "Sai số phiên hoặc điều kiện video")
        for (s,c,a),r in index.items():
            control = index[s,c,"duel"]
            clean = index[s,"clean",a]
            qa.check(all(r[k]==control[k] for k in ("ticks","detector","kept","hiddenFrames","hiddenBoxes"))
                     and int(r["hiddenBoxes"])+int(r["detector"])==int(clean["detector"])
                     and 0<=int(r["hiddenFrames"])<int(r["ticks"]),"Sai mẫu số mất tín hiệu")
            if kind=="MP4":
                check_visual(r,control)
            else:
                check_xml(r,control,clean)
        for test in cases:
            group = [index[s,test,"duel"] for s in sessions]
            fields,expected = (("ticks origins visible unknown noTarget",(9077,340,244,82,14)) if kind=="MP4"
                               else ("ticks frames reference eligible",(7689,7685,23793,53)))
            qa.check(tuple(sum(int(r[k]) for r in group) for k in fields.split())==expected,"Sai cộng gộp")
    expected = sensitivity(visual,"MP4",cases)+sensitivity(xml,"CAVIAR",cases)
    qa.check(len(delta)==len(expected) and all({k:v for k,v in a.items() if v!=""}==
             {k:str(v) for k,v in b.items()} for a,b in zip(delta,expected,strict=True)),"Sai bỏ từng clip")


def mot20(root,cfg,seal,stats):
    parent = runtime.verify(root/"EXT-D16a/metrics.json",detectors.D16)
    d16 = runtime.verify(root/"EXT-D16a/seal.json",parent["seal"])
    qa.check(cfg["parent"]==detectors.D16 and cfg["x"]==detectors.SEALED_X and
             cfg["trackeval"]==detectors.te.SOURCE and cfg["fixture"]==detectors.te.FIXTURE and
             seal["predictions"]["C"]==d16["predictions"] and seal["diagnostics"]["C"]==d16["diagnostics"]
             and set(stats["scores"])=={"A","C"},"Lệch biên nhận MOT20")
    rows = []
    for src,items in stats["scores"].items():
        qa.check(set(items)==set(detectors.crowd.ARMS)==set(seal["predictions"][src]),"Thiếu kết quả")
        for arm,record in items.items():
            if src=="C":
                qa.check(all(record[k]==v for k,v in parent["scores"][arm].items()),"Sai số D16")
            row = dict(source=src,arm=arm,mode=tables.MODES[arm],parent=record.get("parent",""),
                       raw=seal["inputs"][src]["raw"],issued=record["issued"],people=record["people"],
                       **record["box"],**record["support"],**{"te_"+k:v for k,v in record["trackeval"].items()})
            for leg,v in record.get("edges",{}).items():
                row.update({leg+"_"+k:n for k,n in v.items()})
            for label,part in record["vsDuel"].items():
                row.update({"duel_"+label+"_"+k:v for k,v in part.items()})
            rows.append(row)
    return rows

def check_mot20(rows):
    index = stress.index_by(rows,"source","arm")
    qa.check(set(index)=={(s,a) for s in ("A","C") for a in detectors.crowd.ARMS},"Thiếu MOT20")
    for (src,arm),row in index.items():
        n,a,i,r,t,p,q,it,ip,iq = number(row,"reference active ignored retained tp fp fn IDTP IDFP IDFN")
        c,m,s,u,v,w = number(row,"codes mixed covered split minorityByCode minorityByPerson")
        qa.check(n==44653==t+q==it+iq and a-i==r==t+p==it+ip and t==int(row["matched"]) and
                 m<=c<=int(row["issued"]) and u<=s<=int(row["people"])==163 and m<=v<=t and u<=w<=t and
                 all(row[k]==index[src,"duel"][k] for k in ("reference","active","retained","tp","fp","fn")) and
                 all(row[k]==row["te_"+k] for k in ("IDTP","IDFP","IDFN")) and
                 isclose(float(row["IDF1"]),2*it/(n+r)) and isclose(float(row["te_IDF1"]),2*it/(n+r)),
                 "Mâu thuẫn MOT20")
        stress.check_pairs(row,index[src,"duel"],"duel",(None,None))
        qa.check(row["parent"]==detectors.PAIRS.get(arm,""),"Sai nhánh cha")
        for leg in ("added","removed"):
            keys = [leg+"_"+k for k in ("correct","wrong","unknown","total")]
            if arm in detectors.PAIRS:
                a,b,d,total = number(row," ".join(keys))
                qa.check(a+b+d==total,"Sai tổng số cạnh")
            else:
                qa.check(not any(row[k] for k in keys),"Gán cạnh cho nhánh gốc")


def check_wild(errors,groups):
    index = stress.index_by(errors,"camera","rule","point")
    cams = tuple(map(str,range(1,8)))
    qa.check(set(index)=={(c,r,p) for c in cams for r in ("full","stable") for p in ("all","head","foot")},
             "Lệch bảng nguồn")
    for (c,r,p),row in index.items():
        obs,na,nb,n,out,k,h = number(row,"observed noBoxProjected noBoxOutside matched outside projected within50")
        qa.check(obs==n+na+nb and n==out+k and h<=k and
                 (r=="full" or na==nb==0 and n<=int(index[c,"full",p]["matched"])),"Đổi tập hộp")
        qa.check((k>0 and 0<=float(row["p50"])<=float(row["p90"]) and isclose(float(row["share"]),h/k))
                 or (k==0 and not any(row[z] for z in ("p50","p90","share"))),"Sai sai lệch")
        if p=="all":
            qa.check(all(int(row[f])==sum(int(index[c,r,z][f]) for z in ("head","foot")) for f in
                         ("observed","noBoxProjected","noBoxOutside","matched","outside","projected","within50")),
                     "Lệch tổng đầu chân")
    def total(f):
        return sum(int(index[c,"full","all"][f]) for c in cams)
    qa.check(total("matched")==20463 and total("projected")==19979,"Lệch D13")
    ix = stress.index_by(groups,"arm","sourceCount","singleCamera")
    qa.check({k[0] for k in ix}==set(projection.ARMS),"Thiếu nhánh quy nguồn")
    for (arm,n,c),r in ix.items():
        qa.check(1<=int(n)<=7 and (c in cams if n=="1" else c=="0") and
                 all(sum(number(r," ".join(keys)))==int(r[k]) for k,keys in
                     (("tp",projection.TP),("fp",projection.FP))) and
                 (n!="1" or int(r["mixedTp"])==int(r["mixedFp"])==0),"Trùng hoặc thiếu loại nguồn")
    for arm in projection.ARMS:
        sample = [r for r in groups if r["arm"]==arm]
        qa.check(sum((int(r["tp"])+int(r["fp"]))*int(r["sourceCount"]) for r in sample)==
                 total("projected")+total("noBoxProjected"),"Thêm hoặc mất nguồn")


def check_tables(data):
    control,visual,xml,delta,mot,errors,groups = (data[k] for k in NAMES)
    check_video(visual,xml,delta,gap.CASES)
    check_mot20(mot)
    check_wild(errors,groups)
    votes = stress.index_by(control,"session")
    qa.check({k[0] for k in votes}=={r["session"] for r in xml} and
             all(sum(number(r,"correct wrong lacksMatch noTargetAgrees noTargetDiffers noTargetNotScored unknown"))
                 ==int(r["origins"]) for r in control) and sum(int(r["origins"]) for r in control)==53,
             "Lệch phiếu đối chứng")
    return sum(map(len,data.values()))


def load_csv(folder,meta):
    data = {}
    for name,r in meta["tables"].items():
        raw = stress.audit.read(folder/(name+".csv"),r["sha256"])
        data[name] = list(csv.DictReader(StringIO(raw,newline="")))
        qa.check(len(data[name])==r["rows"],"Bảng thiếu dòng")
    return data


def write_tables(out,spec,meta,content):
    qa.check(not out.exists() and out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),
             "Cần đích cache mới")
    out.mkdir(exist_ok=False,parents=True)
    written = {k:tables.write(out/(k+".csv"),v) for k,v in zip(spec.NAMES,content,strict=True)}
    meta.update(parent=spec.PARENT,policy={p.name:runtime.pin(p) for p in spec.POLICIES},tables=written,
                report=runtime.pin(Path(spec.__file__)),release=False)
    stats = spec.check_tables(load_csv(out,meta))
    raw = (json.dumps(meta,ensure_ascii=False,indent=2,sort_keys=True,allow_nan=False)+"\n").encode()
    with (out/spec.EVIDENCE).open("xb") as file:
        file.write(raw)
    print("Đã kiểm",stats,"dòng")
    print(sha256(raw).hexdigest())


def verified(folder,pin,spec):
    meta = json.loads(stress.audit.read(folder/spec.EVIDENCE,pin))
    qa.check(meta["release"] is False and meta["parent"]==spec.PARENT and
             set(meta["tables"])==set(spec.NAMES) and meta["policy"]==
             {p.name:runtime.pin(folder/p.name) for p in spec.POLICIES},"Sai giao thức")
    qa.check(set(meta["jobs"])=={k+s for k in spec.JOBS for s in "ab"} and
             set(meta["sessions"])==set(spec.JOBS) and
             all(r["exit"]==0 and len(r["commit"])==40 and r["seconds"]>0 for r in meta["jobs"].values()),
             "Sai biên nhận")
    return meta,load_csv(folder,meta)


def verify(folder,pin):
    import sys
    meta,data = verified(folder,pin,sys.modules[__name__])
    json.loads(stress.audit.read(folder/stress.EVIDENCE,PARENT))
    qa.check(meta["votes"]==gap.VOTES and meta["sessions"]["EXT-D17-pre-"]["seal"]==gap.PRE,
             "Đổi bộ phiếu")
    n = check_tables(data)
    print("Đã xác minh",n,"dòng D17–D20")
    return n


def run(root,out):
    import sys
    meta,inputs = side_data(root,JOBS,POLICIES)
    parent = runtime.verify(qa.REPORT/stress.EVIDENCE,PARENT)
    qa.check(all(meta["sourceSHA"].get(k,v)==v for k,v in parent["sourceSHA"].items()),"Đổi mã chung")
    cfg,seal,stats = inputs["EXT-D18"]
    pre = inputs["EXT-D17-pre-"][1]
    votes = runtime.verify(root/"EXT-D17-votes.json",gap.VOTES)
    qa.check(cfg["pre"]==votes["pages"]==gap.PRE and cfg["votes"]==gap.VOTES and not votes["groundTruth"]
             and not votes["release"] and cfg["parent"]==gap.anchor.X01,"Đổi lịch hoặc phiếu")
    meta.update(votes=gap.VOTES,windows=len(pre["cases"]),pages=len(pre["pages"]))
    old = runtime.verify(root/"X01a/seal.json",gap.anchor.X01)
    control = []
    for clip,item in stats["sessions"].items():
        origins = sum(r["left"] for r in pre["cases"] if r["session"]==clip)
        qa.check(seal["predictions"][clip]["clean"]==old["predictions"][clip] and
                 seal["diagnostics"][clip]["clean"]["local"]==pre["local"][clip],"Lệch X01")
        if clip not in CLIPS:
            control.append(dict(session=clip,origins=origins,**item["control"]))
        else:
            qa.check(item["cases"]["clean"]["duel"]["visual"]["origins"]==origins,"Sai mẫu")
    cfg20,seal20,d20 = inputs["EXT-D20"]
    base,part,src,old_pin = gap.factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",src)
    scores = runtime.verify(root/base/"metrics.json",old_pin)
    qa.check(cfg20["views"]==projection.D13 and seal20["predictions"]==source["predictions"][part]
             and seal20["diagnostics"]==source["diagnostics"][part],"Lệch X03")
    for arm in projection.ARMS:
        for field in ("tp","fp"):
            qa.check(sum(v[field] for v in d20["groups"] if v["arm"]==arm)==
                     scores["scores"][part][arm][field],"Sai tổng điểm sàn")
    content = (control,*video_tables(seal,stats,gap.CASES),mot20(root,*inputs["EXT-D19"]),
               d20["errors"],d20["groups"])
    write_tables(out,sys.modules[__name__],meta,content)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    parser.add_argument("--verify")
    args = parser.parse_args()
    verify(args.root,args.verify) if args.verify else run(args.root,args.out)
