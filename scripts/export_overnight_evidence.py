"""Xuất bằng chứng theo lần chạy đêm 22/12. Không nạp ảnh, nhãn hay checkpoint."""
import argparse
import csv
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import subprocess

ROOT=Path(__file__).resolve().parents[1]
SCALARS=("switches","changesAfterGap","fragments","idtp","tp","fp","fn","mae","median",
         "p95","duplicateTicks","conflictingGroups","unresolvedGroups","complete","trials",
         "other","unpaired","missing","pairLoss","pairGain","reassigned",
         "started","missedStart","ticks","same","consistent90","everOther","mergedGroups")
STRESS=("cases","disturbed","restored","negative","idtpUp","idtpDown",
        "adjacent_introduced","gap_introduced","adjacent_removed","gap_removed",
        "sameKey","differentKey","unknown","different","idtpDelta","switchesDelta",
        "changesAfterGapDelta","idtpVsNative","restoredNegative","restoredIDTPDown")
COLUMNS=("id","start","commit","seconds","exit","input","scope","mode","decision","seal",
         "evidence","sha256","spatial_idf1",*SCALARS,"fixedSwitches","introduced","removed",
         "sourceFlips","sourceAfterGap","issues","measure","n","value","unit",*STRESS,
         "control","conflict","incomplete","splitMatched","transferred","lost","gained",
         "duplicateDelta","gapAdded","gapRemoved")


def read(path):
    return json.loads(path.read_bytes())


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def revision(history,stamp):
    when=datetime.fromisoformat(stamp)
    if when.tzinfo is None:
        raise ValueError("Thiếu múi giờ")
    return next(sha for timestamp,sha in history if timestamp<=when.timestamp())


def mot(base,scope,mode,m,decision):
    fixed=m.get("fixed")
    switches=fixed.get("switches") if isinstance(fixed,dict) else fixed
    delta=m.get("switchDelta",{}).get("adjacent",{})
    gap=m.get("switchDelta",{}).get("gap",m.get("vsOff",{}).get("gap",{}))
    source=m.get("source",{})
    extra={k:m.get("lineage",{}).get(k) for k in ("splitMatched","transferred","lost","gained")}
    extra.update({k:m.get("moves",{}).get(k) for k in ("conflict","incomplete")})
    return dict(base,scope=scope,mode=mode,decision=decision,spatial_idf1=m["idf1"],**extra,
                gapAdded=gap.get("introduced"),gapRemoved=gap.get("removed"),
                fixedSwitches=switches,introduced=delta.get("introduced"),removed=delta.get("removed"),
                sourceFlips=source.get("flips"),sourceAfterGap=source.get("afterGap"),
                issues=" / ".join(m.get("issuesVsParent",m.get("issues",[]))),
                **{k:m.get(k) for k in SCALARS})


def verify_files(root,seal):
    """Kiểm tất cả dự đoán và nhật ký có dấu băm trong lô."""
    def check(folder,name,sha):
        if (not re.fullmatch(r"[a-zA-Z0-9_.-]+",name) or name in (".","..")
                or folder.is_symlink() or (folder/name).is_symlink() or digest(folder/name)!=sha):
            raise ValueError("Sai dữ liệu dự đoán "+name)
    if "index" not in seal:
        for key,sha in seal["files"].items():
            check(root,key+".zlib",sha)
        return seal["files"].keys()
    for key,entry in seal["index"].items():
        if not re.fullmatch(r"[a-zA-Z0-9_-]+",key):
            raise ValueError("Sai tên đầu vào")
        folder=root/key
        if isinstance(entry.get("files"),list):
            for i,pin in enumerate(entry["files"]):
                check(folder,str(i)+".zlib",pin)
            continue
        files=entry.get("files")
        if files is None:
            files={"swap":entry["swap"]} if "meta" in entry else entry
        for mode,pin in files.items():
            check(folder,mode+".json",pin)
        if "log" in entry:
            check(folder,"events.json",entry["log"])
    return seal["index"].keys()


def tracking(path,base):
    doc=read(path)
    marker=digest(path.parent/"seal.json")
    if doc["seal"]!=marker:
        raise ValueError("Niêm phong sai "+str(path))
    if verify_files(path.parent,read(path.parent/"seal.json"))!=doc["results"].keys():
        raise ValueError("Thiếu đầu vào trong bộ chấm")
    base=dict(base,seal=marker,control=doc.get("control"))
    for key,branches in doc["results"].items():
        if "natural" in branches:
            yield mot(base,key,"natural",branches["natural"],"đối chứng")
            for case in branches["trials"]:
                cameras=",".join(map(str,case["cameras"]))
                task=dict(base,input="synthetic" if cameras else "real")
                for branch,m in case["arms"].items():
                    yield mot(task,key,f'{branch} @ {case["t"]} [{cameras}]',m,
                              "đối chứng" if branch=="off" else "thử độ bền")
        else:
            for mode,m in branches.items():
                control=mode in ("duel","id5","settle_history","settle_history_recover",doc.get("control"))
                ref=branches.get(doc.get("control","duel"),{})
                row=mot(base,key,mode,m,"đối chứng" if control else "không thay mốc")
                if "duplicateTicks" in ref and "duplicateTicks" in m:
                    row["duplicateDelta"]=m["duplicateTicks"]-ref["duplicateTicks"]
                yield row


def maps(name,d):
    if name.startswith("M01"):
        for mode,r in d["classes"].items():
            yield mode,"cells",None,r["cells"],"ô"
    elif name=="M02":
        for mode,r in d["results"].items():
            for field in ("median","p95"):
                yield mode,field,r["full"]["n"],r["full"][field],"m danh định"
    elif name in ("M03","M04"):
        for mode,r in d["results"].items():
            if "commonSupport" in r:
                v=r["commonSupport"]
                yield mode,"common_match_rate",v["opportunities"],v["match_rate"],"tỷ lệ"
            else:
                yield mode,"held_median",r["held"]["n"],r["held"]["median"],"độ lệch tương đối"
    elif name.startswith(("M05","M07")):
        for camera,r in d["result"].items():
            for field in ("missed","maxVisibleError"):
                yield camera,field,r["tested"],r[field],"điểm" if field=="missed" else "tỷ lệ"
    elif name.startswith("M06"):
        for mode,r in d["results"]["held"].items():
            for field in ("pairs","heights"):
                yield mode,field+"_rmse",r[field]["n"],r[field]["rmseM"],"m danh định"


def diagnose(name,doc):
    for key,row in doc["results"].items():
        if name=="D01b":
            for mode,r in row["arms"].items():
                for event,stats in r.items():
                    c=stats["counts"]
                    for field in ("any_mixed","within10cm","sharedSupported","votes_supported_supported"):
                        yield key,mode,event+"_"+field,c["total"],c.get(field,0),"cặp"
        elif name=="D02":
            for camera,sub in row["arms"].items():
                for source,r in sub.items():
                    for mode in ("foot","square","circle","reported"):
                        values=r[mode] if mode=="foot" else r[mode]["allFallback"]
                        for field in ("median","p95"):
                            yield key,f"C{camera}/{source}/{mode}",field,values["n"],values[field],"m"


def restoration_counts(result,mode):
    original=result["natural"]["idsSHA256"]
    negative=down=0
    for trial in result["trials"]:
        row,off=trial["arms"][mode],trial["arms"]["off"]
        if row["idsSHA256"]==original!=off["idsSHA256"]:
            negative+=int(bool(row["issues"]))
            down+=int(row["idtp"]<off["idtp"])
    return dict(restoredNegative=negative,restoredIDTPDown=down)


def paired_diagnostics(path,base):
    name=base["id"]
    parent=path.parent/name.split("-",1)[1]
    doc=read(path)
    if (doc["seal"]!=digest(parent/"seal.json") or doc["release"]
            or name.startswith("D03-") and doc["metrics"]!=digest(parent/"metrics.json")):
        raise ValueError("Sai liên kết chẩn đoán "+name)
    base=dict(base,seal=doc["seal"],decision="chẩn đoán")
    for key,r in doc["results"].items():
        if name.startswith("D03-"):
            for mode,row in r["arms"].items():
                counts=row["total"]
                if any(sum(p[k] for p in row["phases"])!=v for k,v in counts.items()):
                    raise ValueError("Sai tổng theo pha")
                yield dict(base,scope=key,mode=mode,control=r["control"],
                           **{k:counts.get(k) for k in SCALARS})
        else:
            for axis in ("temporal","crossCamera"):
                for field,group in r[axis]["total"].items():
                    if not isinstance(group,dict) or "counts" not in group:
                        continue
                    for name,count in group["counts"].items():
                        delta=group["vsID5"][name]
                        if group["counts"]["id5"]+delta["introduced"]-delta["removed"]!=count:
                            raise ValueError("Sai chênh lệch giữa các cặp")
                        yield dict(base,scope=key,mode=name,control="id5",measure=field,
                                   n=group["opportunities"],value=count,unit="cặp",**delta)


def later_diagnostics(root,base):
    for name,file in (("M08","objects"),("M09","pairs"),("M10","warnings"),
                      ("M10b","warnings-v2"),("M11","M11-audit"),("M11b","M11b-audit")):
        p=root/(file+".json")
        if not p.exists():
            continue
        d=read(p)
        if d["status"]!="MAP_ONLY" or d["physicalAccuracy"] is not None:
            raise ValueError("Sai phạm vi bản đồ")
        meta=dict(base(name,p),input="reconstructed",scope="Site03",decision="chỉ kiểm định bản đồ")
        r=d["results"]
        if name in ("M08","M09"):
            for fold in r.get("folds",r.get("leaveOneOut")):
                omitted=fold.get("omittedCamera") or ",".join(fold["omitted"])
                for group in ("all","shelves"):
                    f=fold[group]
                    for field in ("kept","lost","added","footprintIoU"):
                        yield dict(meta,mode=group+"/"+omitted,measure=field,n=f["kept"]+f["lost"],
                                   value=f[field],unit="tỷ lệ" if field=="footprintIoU" else "vật")
        else:
            if d["source"]!=digest(root/"objects.json"):
                raise ValueError("Sai bản đo độ bền")
            if name.startswith("M11") and d["seal"]!=digest(root/(name+"-seal.json")):
                raise ValueError("Lệch dự đoán cảnh báo")
            if name.startswith("M10") and d["comparison"]!=digest(root/"pairs.json"):
                raise ValueError("Lệch kiểm tra cặp")
            for g,modes in r.items():
                for mode,scores in modes.items():
                    for field,count in scores.items():
                        yield dict(meta,mode=g+"/"+mode,measure=field,n=sum(scores.values()),
                                   value=count,unit="lượt vật",seal=d.get("seal"))
    p=root/"D07-audit.json"
    if p.exists():
        d=read(p)
        if d["d03"]!=digest(root/"D03-T20-audit.json") or d["seal"]!=digest(root/"T20"/"seal.json"):
            raise ValueError("Sai liên kết D07")
        meta=dict(base("D07",p),decision="chẩn đoán",seal=d["seal"],control=d["control"])
        for key,arms in d["results"].items():
            for mode,phases in arms.items():
                for phase,matrix in phases.items():
                    n=sum(sum(items.values()) for items in matrix.values())
                    for src,items in matrix.items():
                        for dest,count in items.items():
                            if count:
                                yield dict(meta,scope=key,mode=mode+"/"+phase,measure=src+"->"+dest,
                                           n=n,value=count,unit="mốc")
    for name in ("D06-check","D06"):
        p=root/(name+"-audit.json")
        if not p.exists():
            continue
        doc=read(p)
        meta=dict(base(name,p),input="synthetic",decision="so cùng sự cố",control="off")
        for group,r in doc["groups"].items():
            kind,scope=group.split("/")
            for mode,c in r["arms"].items():
                yield dict(meta,scope=scope,mode=kind+"/"+mode,cases=r["cases"],disturbed=r["disturbed"],
                           restoredNegative=c["intersections"]["restored/negative"],
                           restoredIDTPDown=c["intersections"]["restored/idtpDown"],
                           **{k:c[k] for k in STRESS if k in c})


def phase_rows(root,base):
    from scripts import g04_phase_sweep as sweep
    spec,control=sweep.reference(root/"T27")
    folder=root/"S06"
    finished=sweep.completed(folder,spec,control)
    if set(finished)!=set(range(1,15)):
        raise ValueError("Chưa đủ các pha S06")
    for p in sorted(folder.glob("*/done.json")):
        stamp=read(p)
        phase=stamp["phase"]
        path=p.parent/"metrics.json"
        if stamp!=finished.get(phase) or stamp["metrics"]!=digest(path):
            raise ValueError("Lô pha đã thay đổi")
        for record in tracking(path,base(f"S06/phase/{phase:02d}",path,stamp)):
            record["decision"]="đối chứng" if record["mode"] in sweep.MODES[:2] else "thử độ bền"
            yield record


def records(root,history):
    def base(name,path,stamp=None):
        z=read(root/(name+".json")) if stamp is None else stamp
        return dict(id=name,start=z["start"],commit=revision(history,z["start"]),seconds=z["seconds"],
                    exit=z["exit"],input="real",evidence=path.relative_to(root).as_posix(),sha256=digest(path))
    for name,path in [("baselineMOT",root/"baseline.json"),
                      *((p.parent.name,p) for p in sorted(root.glob("B[0-9][0-9]/baseline.json")))]:
        if digest(path)!=digest(root/"baseline.json"):
            raise ValueError("Đối chứng tái lập không khớp")
        data=read(path)
        meta=base(name,path)
        if name=="baselineMOT":
            meta["id"]="B00"
        yield mot(meta,"retail0","Core 1.0",data["core"],"giữ mốc")
        for key,branches in data["results"].items():
            for mode,m in branches.items():
                yield mot(meta,key,mode,m,"đối chứng")
    for p in sorted([*root.glob("T*/metrics.json"),*root.glob("H*/metrics.json"),
                     *root.glob("S03-control/metrics.json")]):
        yield from tracking(p,base(p.parent.name,p))
    for p in sorted(root.glob("D0[34]-*-audit.json")):
        yield from paired_diagnostics(p,base(p.name.removesuffix("-audit.json"),p))
    for name,file in (("M01","support"),("M01b","support_checked"),("M02","planes"),
                      ("M03","depth"),("M04","depth_checked"),("M05","visibility"),
                      ("M05-final","visibility-final"),("M05b","visibility-b1024"),
                      ("M06","scales"),("M06b","scales_checked"),("M07b","visibility-m07b")):
        p=root/(file+".json")
        meta=base(name,p)
        for mode,field,n,value,unit in maps(name,read(p)):
            yield dict(meta,input="reconstructed",scope="Site03",mode=mode,
                       decision="chỉ kiểm định bản đồ",measure=field,n=n,value=value,unit=unit)
    for p in sorted(root.glob("D05*-audit.json")):
        meta=base(p.name.removesuffix("-audit.json"),p)
        audit=read(p)
        if (audit["d04"]!=digest(root/"D04-T20-audit.json")
                or audit["seal"]!=digest(root/"T20"/"seal.json") or audit["release"]):
            raise ValueError("Sai liên kết D05")
        for scope,modes in audit["results"].items():
            for mode,pairs in modes.items():
                total=sum(c["counts"]["split"] for c in pairs.values())
                for field in ("split","mixed","uncertain","clean","cleanFar","cleanFew"):
                    yield dict(meta,scope=scope,mode=mode,decision="chẩn đoán",measure=field,
                               n=total,value=sum(c["counts"][field] for c in pairs.values()),
                               unit="cặp",seal=audit["seal"])
    yield from later_diagnostics(root,base)
    for name in ("D01b","D02"):
        p=root/(name+"-audit.json")
        meta=base(name,p)
        for key,mode,field,n,value,unit in diagnose(name,read(p)):
            yield dict(meta,scope=key,mode=mode,decision="chẩn đoán",measure=field,n=n,value=value,unit=unit)
    for name in ("D01","T04-one","T19","V01","V02","baselineCrop","baselineMap",
                 *(p.stem for p in sorted(root.glob("QA-*.json")))):
        p=root/(name+".log")
        if not p.exists():
            continue
        if name in ("T04-one","T19"):
            # Tệp thời gian bị gián đoạn. Mốc này chỉ là lúc tạo log cục bộ.
            stamp={"T04-one":"2026-12-22T02:38:49.473352+07:00",
                   "T19":"2026-12-22T03:43:44.461528+07:00"}[name]
            meta=dict(id=name,evidence=p.name,sha256=digest(p),start=stamp,
                      commit=revision(history,stamp),mode="giờ tạo log")
        else:
            meta=base(name,p)
        failed=name in ("D01","T04-one","T19") or meta.get("exit")!=0
        yield dict(meta,scope="kiểm tra",decision="không chấm" if failed else "đối chiếu")
    # Mỗi dòng S01 tóm tắt một đại lượng của một nhánh trong một lô.
    from scripts import g04_restart_sweep as sweep
    for study in ("S01","S02b","S04"):
        folder=root/study
        if not folder.exists():
            continue
        plan=read(folder/"plan.json")
        finished=sweep.completed(folder,plan)
        for p in sorted(folder.glob("*/done.json")):
            stamp=read(p)
            key=stamp["kind"],stamp["block"]
            if finished.get(key)!=stamp:
                raise ValueError("Lô đã thay đổi trong khi xuất CSV")
            name=f'{study}/{key[0]}/{key[1]:03d}'
            meta=base(name,p,stamp)
            results=read(p.parent/"metrics.json")["results"]
            if digest(p.parent/"metrics.json")!=stamp["metrics"]:
                raise ValueError("Đổi số liệu lô")
            for branch,c in stamp["summary"].items():
                scope,mode=branch.split("/")
                c=dict(c,**restoration_counts(results[scope],mode))
                yield dict(meta,input="synthetic",scope=scope,mode=mode,decision="thử độ bền",
                           seal=stamp["seal"],**{k:c.get(k,0) for k in STRESS})
    if (root/"S06").is_dir():
        yield from phase_rows(root,base)
    from scripts import g04_position_sweep, g04_joint_stress
    for study,stress in (("S03",g04_position_sweep),("S05",g04_joint_stress)):
        folder=root/study
        if not folder.exists():
            continue
        plan=read(folder/"plan.json")
        finished=stress.completed(folder,plan)
        for p in sorted(folder.glob("*/done.json")):
            stamp=read(p)
            case=tuple(stamp["case"])
            path=p.parent/"metrics.json"
            if stamp!=finished.get(case) or stamp["metrics"]!=digest(path):
                raise ValueError("Lô độ nhạy thay đổi")
            name=study+"/%s/%03d/%02d"%case
            meta=dict(base(name,path,stamp),input="real" if case[0]=="control" else "synthetic")
            for record in tracking(path,meta):
                if record["mode"]!=record["control"]:
                    record["decision"]="thử độ bền"
                yield record


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    history=subprocess.check_output(["git","log","-100","--format=%ct %H"],cwd=ROOT,text=True)
    revisions=[(int(t),rev) for t,rev in (line.split() for line in history.splitlines())]
    rows=list(records(args.root,revisions))
    for row in rows:
        if any(isinstance(v,str) and re.match(r"^\s*[=+@-]",v) for v in row.values()):
            raise ValueError("Trường văn bản không hợp lệ")
    with args.out.open("x",encoding="utf-8-sig",newline="") as f:
        table=csv.DictWriter(f,fieldnames=COLUMNS,lineterminator="\n")
        table.writeheader()
        table.writerows(rows)
    print(len(rows),len({v["id"] for v in rows}),digest(args.out))


if __name__=="__main__":
    main()
