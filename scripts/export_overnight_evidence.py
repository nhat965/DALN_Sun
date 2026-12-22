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
         "started","missedStart","ticks","same","consistent90","everOther","mergedGroups",
         "intervals","positionEdits","changedRows")
STRESS=("cases","disturbed","restored","negative","idtpUp","idtpDown",
        "adjacent_introduced","gap_introduced","adjacent_removed","gap_removed",
        "sameKey","differentKey","unknown","different","idtpDelta","switchesDelta",
        "changesAfterGapDelta","idtpVsNative","restoredNegative","restoredIDTPDown")
COLUMNS=("id","start","commit","seconds","exit","input","scope","mode","decision","seal",
         "evidence","sha256","spatial_idf1",*SCALARS,"fixedSwitches","introduced","removed",
         "sourceFlips","sourceAfterGap","issues","measure","n","value","unit",*STRESS,
         "control","conflict","incomplete","splitMatched","transferred","lost","gained",
         "duplicateDelta","gapAdded","gapRemoved","phasesUp","phasesDown","codeZipSha256","driverSha256")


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
                target=doc.get("control") or next((v for v in ("settle_history_recover","settle_history","id5_gap","id5")
                        if v in branches and mode.startswith(v+"_")),"duel")
                ref=branches.get(target,{})
                row=mot(dict(base,control=target),key,mode,m,"đối chứng" if control else "không thay mốc")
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
            if name.startswith("D11-"):
                if (doc["phases"]!=digest(path.parent/("D03-"+parent.name+"-audit.json"))
                        or doc["d09"]!=digest(path.parent/"D09-T29-audit.json")):
                    raise ValueError("Liên kết D11 không hợp lệ")
                for method, phases in r["transitions"].items():
                    for phase,matrix in phases.items():
                        n=sum(sum(v.values()) for v in matrix.values())
                        for a,values in matrix.items():
                            for b,count in values.items():
                                if count:
                                    yield dict(base,scope=key,mode=method+"/"+phase,control=doc["control"],
                                               measure=a+"->"+b,n=n,value=count,unit="mốc")
            for axis in ("temporal","crossCamera"):
                for field,group in r[axis]["total"].items():
                    if not isinstance(group,dict) or "counts" not in group:
                        continue
                    for method,count in group["counts"].items():
                        delta=group["vsID5"][method]
                        if group["counts"]["id5"]+delta["introduced"]-delta["removed"]!=count:
                            raise ValueError("Sai chênh lệch giữa các cặp")
                        yield dict(base,scope=key,mode=method,control="id5",measure=field,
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
    p=root/"D08-audit.json"
    if p.exists():
        doc=read(p)
        if doc["release"] or not doc["equivalentPredictionsLogsAndScores"] or any(
            doc["scores"][name]!=digest(root/name/"metrics.json") for name in ("T28","T29")
        ):
            raise ValueError("Sai đối chiếu pha D08")
        meta=base("D08",p)
        for key,phases in doc["results"].items():
            for phase in phases:
                yield dict(meta,scope=key,mode=f"phase_{phase['phase']:02d}",decision="chẩn đoán",
                           measure="partial_after",n=phase["before"],value=phase["after"],unit="đoạn",
                           **{k:phase[k] for k in ("switches","introduced","missing","lost","duplicateDelta")})
    p=root/"D10-audit.json"
    if p.exists():
        doc=read(p)
        if doc["release"] or doc["d05"]!=digest(root/"D05b-audit.json"):
            raise ValueError("Sai đối chiếu cặp D10")
        meta=base("D10",p)
        for key,arms in doc["results"].items():
            for mode,item in arms.items():
                for category,row in item["groups"].items():
                    yield dict(meta,scope=key,mode=mode+"/"+category,decision="chẩn đoán",
                               measure="same",n=row["ticks"],value=row.get("same",0),unit="cặp nhóm")
    for name in ("M13","M14","M15","M16","M17"):
        p=root/(name+"-audit.json")
        if p.exists():
            yield from orientation_rows(name,base(name,p),read(p))
    p=root/"M12-audit.json"
    if p.exists():
        d=read(p)
        if d["status"]!="MAP_ONLY" or d["scaleVerified"] or d["release"]:
            raise ValueError("Sai phạm vi M12")
        meta=base("M12",p)
        for row in d["results"]["pairs"]:
            for group in ("all","shelves"):
                for field in ("kept","lost","added","meanIoU","footprintIoU","maxCenterShiftM"):
                    values=row[group]
                    unit="m danh định" if field.endswith("M") else "tỷ lệ" if "IoU" in field else "vật"
                    yield dict(meta,input="reconstructed",scope="Site03",
                               mode=f"{group}/{row['first']}/{row['second']}",
                               decision="chỉ kiểm định bản đồ",measure=field,n=values["trials"],
                               value=values[field],unit=unit)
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


def orientation_rows(name,meta,doc):
    if doc["release"] or doc["experiment"]!=name:
        raise ValueError("Lệch thí nghiệm hướng trục")
    if name=="M16":
        for case,methods in doc["results"].items():
            for arm,sizes in methods.items():
                yield dict(meta,scope="synthetic",input="synthetic",decision="phản ví dụ",
                           mode=case+"/"+arm,measure="spread",unit="vật",n=len(sizes),
                           value=max(sizes)-min(sizes))
        return
    n={"M13":7,"M14":16,"M15":21,"M17":42}[name]
    if (doc["status"]!="MAP_ONLY" or doc["scaleVerified"] or len(doc["results"])!=n
            or len({tuple(row["omitted"]) for row in doc["results"]})!=n):
        raise ValueError("Sai phạm vi hoặc số trường hợp")
    for row in doc["results"]:
        source=",".join(row["omitted"]) or "full"
        for arm in ("origin","canonical" if name=="M17" else "center"):
            item=row[arm]
            sizes=item["sizes"]
            if len(sizes)!=(8 if name=="M17" else 4):
                raise ValueError("Sai số hướng")
            context=dict(meta,scope="Site03",input="reconstructed",decision="chẩn đoán",mode=source+"/"+arm)
            yield dict(context,measure="spread",value=max(sizes)-min(sizes),unit="vật",n=len(sizes))
            if name=="M17":
                yield dict(context,measure="differentPairs",value=item["differentPairs"],
                           n=item["all"]["pairs"],unit="cặp")
                iou=item["shelves"]["minIoU"]
                pairs=item["shelves"]["valid"]
            else:
                values=[v["shelves"]["footprintIoU"] for v in item["pairs"]
                        if v["shelves"]["footprintIoU"] is not None]
                iou=min(values,default=None)
                pairs=len(values)
            yield dict(context,measure="minShelfFootprintIoU",value=iou,n=pairs,unit="tỷ lệ")
        for group in ("all","shelves"):
            for field in ("kept","lost","added"):
                yield dict(meta,scope="Site03",input="reconstructed",decision="chẩn đoán",
                           mode=source+"/control/"+group,measure=field,n=row["control"][group]["trials"],
                           value=row["control"][group][field],unit="vật")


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


def latency_rows(folder,meta):
    from scripts.g04_history_latency import summarize
    stamp=read(folder/"verified.json")
    plan=read(folder/"plan.json")
    if (stamp["release"] or plan["release"] or not plan["offline"] or plan["training"]
            or len(plan["order"])!=63 or len(set(plan["keys"]))!=4
            or any(not re.fullmatch("[A-Za-z0-9_-]+",key) for key in plan["keys"])):
        raise ValueError("Sai phạm vi P01")
    files={"plan.json"}
    for key in plan["keys"]:
        files.add(key+".json")
        files.update(f"{key}-{i:03d}.json" for i in range(len(plan["order"])))
    if files!=stamp["files"].keys() or any(digest(folder/f)!=stamp["files"][f] for f in files):
        raise ValueError("Thiếu hoặc sai tệp đo thời gian")
    for key in plan["keys"]:
        report=read(folder/(key+".json"))
        records=[read(folder/f"{key}-{i:03d}.json") for i in range(len(plan["order"]))]
        if (plan["order"]!=[r["mode"] for r in records] or
                any(r["frames"]!=report["frames"] for r in records)):
            raise ValueError("Sai lịch đo")
        for mode,stats in report["summary"].items():
            for field,summary in stats.items():
                if summarize([r[field] for r in records if r["mode"]==mode])!=summary:
                    raise ValueError("Thống kê thời gian sai")
                for q in ("p50","p95"):
                    if summary[q] is not None:
                        yield dict(meta,scope=key,decision="đo ngoại tuyến",mode=mode,measure=field+"_"+q,
                                   n=summary["n"],value=summary[q],unit="giây/đoạn")
    yield dict(meta,scope="P01",mode="process",decision="đo ngoại tuyến",measure="peakRSS",
               value=stamp["peakBytes"],unit="byte")


def frame_rows(root,name,meta):
    data=read(root/(name+"-audit.json"))
    if data["status"]!="MAP_ONLY":
        raise ValueError("Khác phạm vi cảnh")
    meta=dict(meta,input="synthetic",scope="Site03",decision="chỉ kiểm định bản đồ")
    if name=="M20":
        if (data["scope"]!=read(root/"M20-pins.json") or data["scope"]["evidence"]!=digest(root/"objects.json")
                or data["reference"]!=digest(root/"M11b-seal.json") or data["affectsTracking"]
                or data["compared"]!=len(read(root/"M11b-seal.json")["index"])):
            raise ValueError("Khác bằng chứng M20")
        for field in ("differences","alerts"):
            yield dict(meta,mode="all_support",measure=field,n=data["compared"],value=data[field],
                       unit="lượt cảnh báo" if field=="alerts" else "tổ hợp")
        return
    if (data["site"]!="Site03" or data["release"] or data["physicalAccuracy"] is not None
            or data["scaleVerified"] or data["experiment"]!=name.rstrip("b")
            or data["frameId"]!=read(root/"objects.json")["frameId"]):
        raise ValueError("Lệch khung "+name)
    if name=="M19":
        for level,r in data["perturbed"].items():
            if not 0<=r["flipped"]<=r["comparable"]<=r["trials"]-r["noisyAbstentions"]:
                raise ValueError("Sai số ca so sánh M19")
            for field,n in (("flipped","comparable"),("noisyAbstentions","trials")):
                yield dict(meta,mode=level+"mm",measure=field,n=r[n],value=r[field],unit="ca")
        for i,case in enumerate(data["synthetic"]):
            yield dict(meta,scope="synthetic",mode=f"case_{i:02d}",measure="footprintIoU",
                       n=case["accepted"],value=case["footprintIoU"],unit="tỷ lệ")
        return
    d=data["results"]
    folds=d["folds"]
    if len(folds)!=42:
        raise ValueError("Thiếu cấu hình rút nguồn")
    if name=="M21":
        for field in ("changed","different","verified","rejected"):
            if sum(bool(v[field]) for v in folds)!=d["totals"][field]:
                raise ValueError("Sai tổng M21")
            yield dict(meta,mode="reference" if field=="verified" else "subset",measure=field,
                       n=len(folds),value=d["totals"][field],unit="cấu hình")
        for row in folds:
            yield dict(meta,mode=",".join(row["removed"]) or "full",measure="shelves",
                       value=row["shelves"],unit="kệ")
        return
    for mode,counts in d["renaming"].items():
        for field in ("changed","rejected"):
            yield dict(meta,mode=mode,measure="rename_"+field,n=counts["trials"],
                       value=counts[field],unit="hoán vị")
            yield dict(meta,mode=mode,measure="drop_"+field,n=len(folds),unit="cấu hình",
                       value=sum(row["results"][mode].get(field,False) for row in folds))
            for level,r in d["noise"][mode].items():
                yield dict(meta,mode=mode+"/"+level+"mm",measure=field,n=r["trials"],
                           value=r[field],unit="ca")


def reconstruction_depth(root,meta):
    doc=read(root/"M22-audit.json")
    if (doc["status"]!="MAP_ONLY" or doc["release"] or doc["scaleVerified"]
            or doc["original"]!=digest(root/"depth_checked.json") or doc["independent"]):
        raise ValueError("Sai dữ liệu M22")
    test=doc["results"]
    for group in ("common","full"):
        for mode,values in test["aggregate"].items():
            r=values[group]
            n=r["opportunities"]
            if n!=r["matches"]+r["free_space_conflicts"]+r["occluded"]:
                raise ValueError("Sai tổng độ sâu")
            for field in ("matches","free_space_conflicts","occluded","median_relative_error"):
                if group=="common" and field!="median_relative_error" and sum(
                    part[group][mode][field] for part in test["folds"])!=r[field]:
                    raise ValueError("Lệch số đo trên miền chung")
                yield dict(meta,scope="Site03",input="reconstructed",control="original",
                           mode=mode+"/"+group,measure=field,n=n,value=r[field],
                           unit="tỷ lệ" if field.endswith("error") else "bộ ba",decision="chỉ kiểm định bản đồ")


def follow_sensitivity(folder,meta,index):
    from scripts import g04_follow_stress as study
    seal=read(folder/"seal.json")
    doc=read(folder/"metrics.json")
    cases=study.batch(index)
    if (doc["seal"]!=digest(folder/"seal.json") or doc["release"] or doc["base"]!=study.D03
            or seal["script"]!=digest(Path(study.__file__)) or seal["parent"]!=study.PARENT
            or seal["plan"]!=study.PLAN or doc["horizon"]!=150 or seal["block"]!=index):
        raise ValueError("Khác cấu hình S10")
    plan,control=study.pins(folder.parent)
    locations=study.locate(folder.parent/"S09",cases)
    for case,item,summary in zip(cases,seal["cases"],doc["cases"],strict=True):
        verified,source=study.verified(locations[case],case,plan)
        if (summary["case"]!=item["case"] or list(case)!=item["case"] or item["source"]!=source
                or tuple(item["files"])!=tuple(verified["files"]) or
                tuple(summary["results"])!=tuple(control["index"])):
            raise ValueError("Khác lô S10")
        label=study.upstream.protocol.joint.case_name(case)
        for key,methods in summary["results"].items():
            path=folder/(label+"-"+key+".zlib")
            if path.is_symlink() or digest(path)!=item["files"][key] or tuple(methods)!=study.MODES[1:]:
                raise ValueError("Khác đầu ra S10")
            for mode,m in methods.items():
                for field,stats in m.items():
                    if sum(stats[k] for k in ("higher","lower","equal"))!=stats["defined"]:
                        raise ValueError("Tổng pha không khớp")
                    yield dict(meta,scope=key,mode=mode+"/"+label,measure=field,n=stats["defined"],
                               value=stats["delta"],unit="lượt" if field in ("complete","consistent90") else "mốc",
                               input="real" if case[0]=="control" else "synthetic",decision="thử độ bền",
                               control=doc["control"],seal=doc["seal"],phasesUp=stats["higher"],
                               phasesDown=stats["lower"])


def flow_rows(folder,meta):
    doc=read(folder/"pairs.json")
    seal=read(folder/"seal.json")
    if (doc["release"] or digest(folder/"seal.json")!=doc["seal"] or
            list(doc["results"])!=list(seal["index"]) or seal["policy"]["release"]):
        raise ValueError("Lệch dự đoán ghép hộp")
    for key,rows in doc["results"].items():
        files=seal["index"][key]["files"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]+",key) or list(rows)!=list(files):
            raise ValueError("Sai tên đầu vào")
        for camera,by_lag in rows.items():
            if not camera.isdecimal() or digest(folder/key/f"C{camera}.jsonl")!=files[camera]:
                raise ValueError("Khác cặp ảnh")
            for lag,modes in by_lag.items():
                for mode,counts in modes.items():
                    if (counts["eligible"]!=counts["good"]+counts["miss"] or
                            counts["candidates"]!=counts["good"]+counts["bad"]+counts["unknown"]):
                        raise ValueError("Sai tổng cặp hộp")
                    for field,value in counts.items():
                        yield dict(meta,scope=key+"/C"+camera,mode=mode+"/"+lag,measure=field,
                                   value=value,unit="hộp" if field in ("boxes","supported") else "cặp",
                                   control="raw",decision="kiểm tra ghép hộp",seal=doc["seal"])


def switch_rows(root,base):
    path=root/"D12-audit.json"
    doc=read(path)
    meta=base("D12",path)
    if (doc["release"] or doc["independent"] or doc["study"]!="D12"
            or doc["flow"]!=digest(root/"T37"/"seal.json")
            or doc["pairs"]!=digest(root/"T37"/"pairs.json")):
        raise ValueError("Sai liên kết D12")
    related=read(root/"D13-audit.json")
    second=base("D13",root/"D13-audit.json")
    if (related["release"] or related["independent"] or related["study"]!="D13"
            or related["d12"]!=digest(path) or list(related["results"])!=list(doc["results"])):
        raise ValueError("Sai liên kết D13")
    for parent,(seal,metrics,modes) in doc["parents"].items():
        if parent not in ("T20","T34") or seal!=digest(root/parent/"seal.json") or (
                metrics!=digest(root/parent/"metrics.json")):
            raise ValueError("Không xác minh được số lần đổi")
        result=read(root/parent/"metrics.json")["results"]
        if list(result)!=list(doc["results"]):
            raise ValueError("Sai phiên D12")
        for scope,branches in result.items():
            for mode in modes:
                prior=doc["results"][scope][mode]
                current=related["results"][scope][mode]
                counts=prior["counts"]
                n=branches[mode]["switches"]
                if (counts["total"]!=n or any(current["all"][k]!=v for k,v in counts.items())
                        or current["outsideTopFive"].get("total",0)+prior["topFive"]!=n):
                    raise ValueError("D12 hoặc D13 sai đối chứng")
                for fields,name,source in ((dict(counts,topFive=prior["topFive"]),mode,meta),
                                           (current["all"],mode,second),
                                           (current["outsideTopFive"],mode+"/outsideTopFive",second)):
                    den=fields.get("total",0)
                    if not den and not fields:
                        fields={"total":0}
                    if source is second and (sum(fields.get(k,0) for k in
                            ("otherMatch","unmatchedOnly","noRival"))!=den
                            or fields.get("fallbackOnly",0)+fields.get("bothComputed",0)
                            !=fields.get("sameLocalAndBoth",0)):
                        raise ValueError("D13 mất mẫu")
                    for field,v in fields.items():
                        if type(v) is not int or not 0<=v<=den:
                            raise ValueError("Sai số đếm lần đổi")
                        yield dict(source,scope=scope,mode=name,control=parent,seal=seal,measure=field,
                                   value=v,n=den,unit="lần đổi",decision="chẩn đoán")


def alert_rows(root,base):
    from scripts.g04_restart_sweep import digest as pinned
    path=root/"D14"/"audit.json"
    doc=read(path)
    seal=read(path.parent/"seal.json")
    if (doc["seal"]!=digest(path.parent/"seal.json") or doc["release"] or seal["policy"]["release"]
            or doc["d13"]!=digest(root/"D13-audit.json") or list(doc["results"])!=list(seal["index"])):
        raise ValueError("Liên kết D14 không hợp lệ")
    meta=dict(base("D14",path),decision="chẩn đoán",seal=doc["seal"])
    for key,methods in doc["results"].items():
        files=seal["index"][key]["files"]
        if list(methods)!=list(files):
            raise ValueError("Thiếu nhánh D14")
        for mode,record in methods.items():
            if not re.fullmatch("[a-zA-Z0-9_-]+",key+mode) or pinned(path.parent/f"{key}-{mode}.json")!=files[mode]:
                raise ValueError("Cảnh báo đã thay đổi")
            for alarm,data in record["alarms"].items():
                edges,journeys=data["edges"],data["journeys"]
                if (sum(edges[k] for k in ("sameReference","otherReference","unresolved"))!=edges["total"]
                        or sum(journeys[k] for k in ("before","at","after","missed"))!=journeys["everOther"]
                        or journeys["started"]+record["missedStart"]!=record["trials"]):
                    raise ValueError("D14 mất mẫu")
                for group,fields in data.items():
                    for field,v in fields.items():
                        ticks=field in ("same","other","unpaired","missing")
                        n=edges["total"] if group=="edges" else journeys["started"]*(doc["horizon"] if ticks else 1)
                        yield dict(meta,scope=key,mode=mode+"/"+alarm,measure=group+"/"+field,n=n,
                                   value=v,unit="biên" if group=="edges" else "mốc" if ticks else "lượt")


def alignment_rows(root,base):
    first=root/"D15-audit.json"
    second=root/"D16-audit.json"
    doc,alignment=read(first),read(second)
    if (doc["release"] or alignment["release"] or alignment["d15"]!=digest(first)
            or doc["plan"]!=digest(root/"S09"/"plan.json") or list(doc["results"])!=list(alignment["results"])):
        raise ValueError("Sai liên kết D15, D16")
    from scripts.g04_follow_stress import batch
    cases=[list(c) for i in range(4) for c in batch(i)]
    for key,result in doc["results"].items():
        if result["cases"]!=len(cases) or result["counts"]["collapsed"]!=len(result["events"]):
            raise ValueError("Không đủ ca D15")
        for k,v in result["counts"].items():
            yield dict(base("D15",first),scope=key,mode="context_union",measure=k,n=len(cases),value=v,
                       unit="tổng sự kiện trên các điều kiện",
                       input="synthetic",control="id5_gap",decision="chẩn đoán")
        meta=base("D16",second)
        for case,r in zip(cases,alignment["results"][key],strict=True):
            if case!=r["case"]:
                raise ValueError("Không đủ ca D16")
            for group,table in r["counts"].items():
                if not group.startswith("reciprocal/"):
                    continue
                for measure,v in table.items():
                    yield dict(meta,scope=key,mode=group+"/"+"/".join(map(str,case)),measure=measure,
                               n=sum(table.values()),value=v,unit="nguồn",decision="chẩn đoán",
                               control="id5_gap",input="real" if case[0]=="control" else "synthetic")


def stability_rows(folder,meta,index):
    from scripts import g04_follow_stress as study
    seal=read(folder/"seal.json")
    cfg=seal["policy"]
    doc=read(folder/"metrics.json")
    root=folder.parent
    if (cfg["study"]!="S11" or cfg["block"]!=index or cfg["release"] or doc["release"]
            or digest(folder/"seal.json")!=doc["seal"] or cfg["plan"]!=study.PLAN
            or cfg["parent"]!=digest(root/"T43"/"seal.json")
            or cfg["script"]!=digest(root/"rejected"/"S11"/"scripts"/"g04_stable_stress.py")
            or cfg["source"]!=digest(Path(study.__file__))):
        raise ValueError("Sai cấu hình S11")
    plan,_=study.pins(root)
    cases=study.batch(index)
    inputs=study.locate(root/"S09",cases)
    for c,item,record in zip(cases,seal["cases"],doc["cases"],strict=True):
        source=study.verified(inputs[c],c,plan)[1]
        if (item["case"]!=list(c) or record["case"]!=list(c) or item["source"]!=source
                or source!=record["source"] or list(item["files"])!=plan["keys"]
                or list(record["results"])!=plan["keys"]):
            raise ValueError("Khác đầu vào S11")
        label=study.upstream.protocol.joint.case_name(c)
        for key,r in record["results"].items():
            path=folder/(label+"-"+key+".zlib")
            if path.is_symlink() or digest(path)!=item["files"][key]:
                raise ValueError("Sai tệp S11")
            for mode in cfg["modes"]:
                extra={} if mode=="id5_gap" else dict(pairLoss=r["pairLoss"],pairGain=r["pairGain"],
                                                      measure="fixedMAE",value=r["fixedMAE"],unit="m")
                yield mot(dict(meta,scope=key,seal=doc["seal"],control="id5_gap/"+label,
                               input="real" if c[0]=="control" else "synthetic"),key,mode+"/"+label,
                          {**r[mode],**extra},"thử độ bền") | extra


def density_rows(root,meta):
    doc=read(root/"M23b-audit.json")
    if (doc["release"] or doc["site"]!="Site03" or doc["status"]!="MAP_ONLY"
            or doc["experiment"]!="M23b" or doc["intervention"]!="synthetic"
            or doc["parent"]!=digest(root/"M17-audit.json")
            or doc["centroid"]!=digest(root/"M21-audit.json")
            or doc["scripts"]["shopmap_density_study.py"]!=digest(ROOT/"scripts/shopmap_density_study.py")):
        raise ValueError("Sai liên kết M23b")
    expected={(f,p,s) for f in ("points","blocks") for p in (90,75,50) for s in range(32)}
    for item in doc["cases"]:
        case=item["family"],item["percent"],item["seed"]
        if case not in expected or set(item["scores"])!={"origin","canonical","centroid"}:
            raise ValueError("Sai lô M23b")
        expected.remove(case)
        suffix="/".join(map(str,case))
        for m,scores in item["scores"].items():
            values=scores["shelves"]
            if values["trials"]!=5 or values["kept"]+values["lost"]!=5:
                raise ValueError("Sai mẫu số M23b")
            for field in ("kept","added","footprintIoU","sameBaseIoU"):
                common=field=="sameBaseIoU"
                yield dict(meta,scope="Site03",mode=m+"/"+suffix,measure=field,n=values["trials"],
                           value=scores["sameBase"]["footprintIoU"] if common else values[field],
                           control=("origin" if common else m)+"/full",input="synthetic",
                           unit="kệ" if field in ("kept","added") else "tỷ lệ diện tích",
                           decision="kiểm độ bền bản đồ")
    if expected:
        raise ValueError("Thiếu điều kiện M23b")


def cycle_rows(folder,meta,index):
    from scripts import g04_cycle_replay as study
    doc=read(folder/"metrics.json")
    if (doc["seal"]!=study.PINS[index] or doc["study"]!="S12" or doc["release"]
            or doc["independent"] or doc["reference"]!="reconstructed"):
        raise ValueError("Sai liên kết S12")
    for (label,item,_,_),case in zip(study.verified(folder.parent,index),doc["cases"],strict=True):
        if (item["case"]!=case["case"] or item["source"]!=case["source"]
                or list(case["results"])!=list(item["files"])):
            raise ValueError("Khác đầu vào S12")
        for key,r in case["results"].items():
            common=dict(meta,seal=doc["seal"],control="id5_gap/"+label,scope=key,
                        input="real" if item["case"][0]=="control" else "synthetic")
            for mode,first in (("id5_gap","origin"),("covered","revised")):
                control=mode=="id5_gap"
                row=mot(common,key,mode+"/"+label,{**r[mode],**r[first]},
                        "đối chứng" if control else "thử độ bền")
                if not control:
                    row.update(lost=r["lost"],gained=r["gained"],introduced=r["adjacent"]["introduced"],
                               removed=r["adjacent"]["removed"],gapAdded=r["gap"]["introduced"],
                               gapRemoved=r["gap"]["removed"])
                yield row
            for measure,v in r["phases"].items():
                if v["higher"]+v["lower"]+v["equal"]!=v["defined"]:
                    raise ValueError("Sai số pha S12")
                yield dict(common,mode="covered/"+label,measure=measure,n=v["defined"],value=v["delta"],
                           phasesUp=v["higher"],phasesDown=v["lower"],decision="thử độ bền",
                           unit="chênh lệch cộng dồn")


def check_count(value):
    if type(value) is not int or value<0:
        raise ValueError("Số đếm không hợp lệ")
    return value


def impact_rows(root,base):
    audit=root/"D18-audit.json"
    first=read(audit)
    if (first["release"] or first["independent"] or first["study"]!="D18"
            or first["prediction"]!=digest(root/"T48"/"seal.json")
            or first["metrics"]!=digest(root/"T48"/"metrics.json")
            or first["follow"]!=digest(root/"D03-T46-audit.json")
            or first["driver"]!=digest(ROOT/"scripts/g04_cycle_impact.py")):
        raise ValueError("Khác liên kết D18")
    meta=base("D18",audit)
    for key,r in first["results"].items():
        common=dict(meta,scope=key,control="id5_gap",mode="covered",decision="chẩn đoán")
        if r["reduction"]["delta"]!=r["adjacent"][0]-r["adjacent"][1]:
            raise ValueError("Sai tổng D18")
        for k in ("up","down","equal"):
            yield dict(common,measure="reduction/"+k,n=r["matched"],
                       value=check_count(r["reduction"][k]),unit="quỹ đạo")
        yield dict(common,measure="largestRemoved",n=r["removed"],
                   value=check_count(r["largestRemoved"]),unit="lần đổi")
        for name,z in r["impact"].items():
            w=z["windows"]
            if w["up"]+w["down"]+w["equal"]!=r["starts"]:
                raise ValueError("Sai số lượt D18")
            for k in ("up","down","equal"):
                yield dict(common,measure=name+"/"+k,n=r["starts"],
                           value=check_count(w[k]),unit="cửa sổ")
    path=root/"D19-audit.json"
    if not path.exists():
        return
    second=read(path)
    if (second["release"] or second["independent"] or second["study"]!="D19"
            or second["parent"]!=digest(audit) or second["results"].keys()!=first["results"].keys()
            or second["driver"]!=digest(ROOT/"scripts/g04_impact_stress.py")
            or second["s12"]!=[digest(root/f"S12-{i}"/"metrics.json") for i in range(4)]):
        raise ValueError("Khác liên kết D19")
    meta=base("D19",path)
    for key,r in second["results"].items():
        for mode,s in r.items():
            if s["trials"]!=(96 if mode=="noiseRemoved" else 97):
                raise ValueError("Sai số điều kiện D19")
            for k,unit in (("distinct","quỹ đạo"),("multiple","điều kiện"),
                           ("nonempty","điều kiện"),("total","lần đổi cộng dồn")):
                yield dict(meta,scope=key,control="id5_gap",mode="covered/"+mode,measure=k,
                           input="synthetic" if mode=="noiseRemoved" else "real + synthetic",
                           n=s["trials"],value=check_count(s[k]),unit=unit,decision="chẩn đoán")


def medoid_rows(root,meta):
    doc=read(root/"M24-audit.json")
    ref=read(root/"M23b-audit.json")
    if (doc["release"] or doc["parent"]!=digest(root/"M23b-audit.json") or doc["site"]!=ref["site"]
            or doc["scripts"]["shopmap_grid_medoid.py"]!=digest(
                root/"rejected"/"M24"/"scripts"/"shopmap_grid_medoid.py")):
        raise ValueError("Sai liên kết M24")
    for a,b in zip(ref["cases"],doc["cases"],strict=True):
        fields=("family","percent","seed")
        if a["scores"]["origin"]["shelves"]!=b["origin"] or any(a[k]!=b[k] for k in fields):
            raise ValueError("Sai đối chứng M24")
        label="/".join(str(a[k]) for k in fields)
        for k in ("kept","added","footprintIoU"):
            yield dict(meta,scope="Site03",mode="medoid/"+label,control="origin/"+label,measure=k,
                       input="synthetic",n=b["revised"]["trials"],value=b["revised"][k],
                       unit="tỷ lệ diện tích" if k=="footprintIoU" else "kệ",decision="loại")


def replay_rows(root,meta,study_id="D17"):
    from scripts import g04_cycle_replay as study
    path=root/(study_id+"-audit.json")
    doc=read(path)
    parent="T48" if study_id=="D17" else "T50"
    if (doc["release"] or doc["study"]!=study_id or doc["reference"]!=list(study.PINS)
            or (study_id=="D17" and digest(path)!="b445f1ce571654992bd34055bf6c9f90dd2d81003ced9b9aba40373c99caea54")
            or (study_id=="D20" and doc["driver"]!=digest(Path(study.__file__)))
            or doc["parent"]!=digest(root/parent/"seal.json")
            or doc["model"]!=read(root/parent/"seal.json")["policy"]["cycles"]):
        raise ValueError("Sai liên kết "+study_id)
    cases=[c for i in range(4) for c in study.source.batch(i)]
    keys=read(root/parent/"seal.json")["index"].keys()
    for c,entry in zip(cases,doc["results"],strict=True):
        if entry["case"]!=list(c) or entry["changes"].keys()!=keys:
            raise ValueError("Sai lô D17")
        for key,value in entry["changes"].items():
            yield dict(meta,scope=key,mode="covered/"+"/".join(map(str,c)),control="S12",
                       input="real" if c[0]=="control" else "synthetic",measure="changedFrames",
                       value=check_count(value),unit="khung",decision="kiểm hồi quy")


def records(root,history):
    def base(name,path,stamp=None):
        z=read(root/(name+".json")) if stamp is None else stamp
        archive=root/(name.split("/")[0].split("-")[0]+"-code.zip")
        driver=None
        if name in ("D17","D18","D19","D20"):
            driver=read(path)["driver"]
        return dict(id=name,start=z["start"],commit=revision(history,z["start"]),seconds=z["seconds"],
                    driverSha256=driver,
                    codeZipSha256=digest(archive) if archive.exists() and (
                        archive.stem==name+"-code" or re.fullmatch(r"S1[012]-[0-3]",name)) else None,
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
    for p in sorted([*root.glob("D0[349]-*-audit.json"),*root.glob("D11-*-audit.json")]):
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
    if (root/"M23b-audit.json").exists():
        yield from density_rows(root,base("M23b",root/"M23b-audit.json"))
    if (root/"M24-audit.json").exists():
        yield from medoid_rows(root,base("M24",root/"M24-audit.json"))
    for study_id in ("D17","D20"):
        p=root/(study_id+"-audit.json")
        if p.exists():
            yield from replay_rows(root,base(study_id,p),study_id)
    if (root/"D18-audit.json").exists():
        yield from impact_rows(root,base)
    if (root/"M22-audit.json").exists():
        yield from reconstruction_depth(root,base("M22",root/"M22-audit.json"))
    if (root/"D14"/"audit.json").exists():
        yield from alert_rows(root,base)
    if (root/"D16-audit.json").exists():
        yield from alignment_rows(root,base)
    if (root/"D13-audit.json").exists():
        yield from switch_rows(root,base)
    for study in ("T37",):
        folder=root/study
        if (folder/"pairs.json").exists():
            yield from flow_rows(folder,base(study,folder/"pairs.json"))
    for i in range(4):
        s12=root/("S12-"+str(i))
        if (s12/"metrics.json").exists():
            yield from cycle_rows(s12,base(s12.name,s12/"metrics.json"),i)
        s11=root/("S11-"+str(i))
        if (s11/"metrics.json").exists():
            yield from stability_rows(s11,base(s11.name,s11/"metrics.json"),i)
        folder=root/("S10-"+str(i))
        if (folder/"metrics.json").exists():
            yield from follow_sensitivity(folder,base(folder.name,folder/"metrics.json"),i)
    for name in ("M18b","M19","M20","M21"):
        p=root/(name+"-audit.json")
        if p.exists():
            yield from frame_rows(root,name,base(name,p))
    if (root/"P01"/"verified.json").exists():
        yield from latency_rows(root/"P01",base("P01",root/"P01"/"verified.json"))
    for name in ("D01b","D02"):
        p=root/(name+"-audit.json")
        meta=base(name,p)
        for key,mode,field,n,value,unit in diagnose(name,read(p)):
            yield dict(meta,scope=key,mode=mode,decision="chẩn đoán",measure=field,n=n,value=value,unit=unit)
    for name in ("V01","V02","V03","V04","V05"):
        if (root/(name+".json")).is_file():
            p=root/(name+".log")
            meta=base(name,p if p.is_file() else root/(name+".json"))
            yield dict(meta,scope="hình đối chiếu",decision="trực quan hóa",input="tổng hợp")
    for name in ("D01","M18","M23","T04-one","T19","T36-screen","baselineCrop","baselineMap",
                 "S03-summary","S01-resume",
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
    for study in ("S01","S02b","S04","S08"):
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
    from scripts import g04_position_sweep, g04_joint_stress, g04_history_stress, g04_union_stress
    for study,stress in (("S03",g04_position_sweep),("S05",g04_joint_stress),
                         ("S07",g04_history_stress),("S09",g04_union_stress)):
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
    history=subprocess.check_output(["git","log","--first-parent","--format=%ct %H"],cwd=ROOT,text=True)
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
