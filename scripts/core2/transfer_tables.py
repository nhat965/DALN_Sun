"""Bảng EXT. Không bình quân giữa bộ chấm hộp, sàn và chỉ báo chưa có nhãn."""
import csv
from collections import defaultdict
import re

from . import runtime,transfer_check as qa

Q13 = "a7186a086023134c305f45d8ff6265ccf9a8a6648b338650a0e9b956782e32b7"
SPATIAL = ("idf1","switches","changesAfterGap","idtp","idfp","idfn","predicted","adjacent",
           "minorityRows","fragments","complete","trials","mae","p95","countMAE","same","other","missing","unpaired",
           "started","missedStart","outsideROI")
BOX = ("IDF1","IDSW","IDTP","IDFP","IDFN","Frag","active","unlabelled","countMAE","MOTA")
UNLABELLED = ("observed","returnsAfterGap","addedVsDuel","removedVsDuel")
SAME_LOCAL = ("adjacent","gap","adjacentChanges","gapChanges","observedUnderSecond")
CORE = ("reference","tp","fp","fn","people","issued")
EVENTS = ("common","appeared","stopped","both","beforeOnlyChanges","afterOnlyChanges",
          "improved","worse","unchanged","noOpportunity","excludingBest")
MODES = {"prior":"trước G04","duel":"đối chứng","G04":"đối chứng","rounded_duel":"đối chứng FPS",
         "fixed":"chỉ thay quản lý ID","K01R":"nhân quả","K07":"ngoại tuyến","K14R":"ngoại tuyến",
         "K19":"ngoại tuyến","duel_K19":"ngoại tuyến"}


def write(path,records):
    if not records:
        raise ValueError("Bảng trống")
    keys = dict.fromkeys(k for row in records for k in row)
    with path.open("x",encoding="utf-8",newline="") as f:
        writer = csv.DictWriter(f,fieldnames=keys,lineterminator="\n")
        writer.writeheader()
        writer.writerows(records)
    return dict(rows=len(records),sha256=runtime.pin(path))


def fields(m,names):
    return {k:m[k] for k in names if k in m}


def row(case,key,arm,m,info,vsbase,stamp,*,local=None,mode=None):
    output = dict(run=case,session=key,arm=arm,mode=mode or MODES[arm],frames=info["ticks"],
                  scoredFrames=m.get("frames",info["ticks"] if "idf1" in m else None),
                  kept=info["kept"],**fields(m,CORE))
    qa.check(not ("idf1" in m and "IDF1" in m),"Không trộn thước đo hộp và sàn")
    if local is not None:
        qa.check(not set(m) & {"idf1","IDF1","IDSW","MOTA","HOTA","switches","reference","IDTP","tp","fn","fp"},
                 "Chưa có nhãn để xác định độ chính xác")
    if "idf1" in m:
        f = fields(m,SPATIAL)
        output.update(metric="Spatial IDF1",spatialIDF1=f.pop("idf1"),**f)
        for k in ("idtp","idfp","idfn"):
            output["spatial"+k.upper()] = output.pop(k)
        output.update({"vsDuel_"+k:v for k,v in fields(m["vsDuel"]["adjacent"],EVENTS).items()})
        for side in ("before","after"):
            output.update({"common10s_"+side+"_"+k:v for k,v in m["common10s"][side].items()})
        output["common10s_starts"] = m["common10s"]["starts"]
        output["reasonsVsDuel"] = "|".join(qa.gate(m,vsbase)) if arm not in ("duel","G04") else ""
    elif "IDF1" in m:
        output.update(metric="IDF1 hộp",**fields(m,BOX))
        output.update({"vsDuel_"+k:v for k,v in fields(m["vsDuel"]["adjacent"],EVENTS).items()})
    else:
        qa.check(local is not None and m["observed"] == local["observed"] and m["issued"] == local["issued"],
                 "Lệch chẩn đoán video đơn")
        output.update(metric="chưa có nhãn",**fields(m,UNLABELLED))
        output.update({"local_"+k:v for k,v in fields(local,SAME_LOCAL).items()})
    if "edgeQuality" in m:
        output.update({"added_"+k:v for k,v in m["edgeQuality"]["added"].items()})
    output["metricsSHA"] = stamp
    return output


def main_rows(main,reviews):
    records = []
    for name,(pins,_,seal,metrics) in main.items():
        for key,m in metrics["scores"].items():
            for arm,values in m.items():
                view = reviews[key]["stats"][arm] if key in reviews else None
                records.append(row(name,key,arm,values,seal["diagnostics"][key],m["duel"],pins["metrics"],local=view))
    return records


def retail(root):
    path = root/"Q13"
    audit = runtime.verify(path/"CHECKS.json",Q13)
    if audit["release"] or audit["researchChampion"] or any(d["status"]!="REJECT" for d in audit["decisions"].values()):
        raise ValueError("Thay kết luận Q13, cần thẩm định lại")
    for k,info in audit["tables"].items():
        other = path/(k+".csv")
        qa.check(runtime.pin(other) == info["sha"],"Khác bảng "+k)
        with other.open(encoding="utf8",newline="") as f:
            qa.check(sum(1 for _ in csv.DictReader(f)) == info["rows"],"Thiếu dòng "+k)
    with (path/"EXPERIMENT_RESULTS.csv").open(encoding="utf8",newline="") as f:
        rows = list(csv.DictReader(f))
    fields = ("run","session","arm","mode","spatialIDF1","switches","changesAfterGap","other","missing",
              "known_other","known_missing","unknown","idtp","tp","fp","fn","reference","predicted",
              "strictMixed","twoVotes","fragments","complete","phaseWorse","runStartedAt",
              "driverCommit","metricsSHA","decision")
    controls = {("K01R","control"),("K07","peer_split"),("K14R","stable"),("K19","handover"),("K20","joint_live")}
    selected = [{k:r[k] for k in fields} for r in rows if r["run"]=="B01" or (r["run"],r["arm"]) in controls]
    qa.check(len(selected)==27 and len(rows)==591 and len(audit["decisions"])==193, "Sai phạm vi Q13")
    wanted = {(r["run"],r["arm"],r["session"]) for r in selected}
    qa.check(len(wanted)==len(selected),"Trùng dòng lịch sử")
    sections = {"EXPERIMENT_RESULTS":selected}
    for k,expected in (("PER_CAMERA_RESULTS",156),("PER_TRAJECTORY_RESULTS",189),("QUALITY_GATE",27)):
        with (path/(k+".csv")).open(encoding="utf8",newline="") as f:
            part = [r for r in csv.DictReader(f) if (r["run"],r["arm"],r["session"]) in wanted]
        qa.check(len(part)==expected,"Lệch số dòng "+k)
        if k=="PER_TRAJECTORY_RESULTS":
            qa.check(all(re.fullmatch("P[0-9]{2}",r["trajectory"]) for r in part),"Chỉ giữ bí danh theo phiên")
        sections[k] = part
    return sections,audit["tables"]


def groups(scores):
    result = []
    for key,series in qa.subgroups(scores).items():
        for arm,m in series.items():
            result.append(dict(group=key,arm=arm,**m))
    extra = {arm:qa.aggregate([m[arm] for key,m in scores.items()
                               if "IDF1" in m[arm] and key!="Meet_Crowd"]) for arm in qa.APIS}
    result.extend(dict(group="trừ Meet_Crowd",arm=arm,**m) for arm,m in extra.items())
    return result


def without_scene(scores):
    """EXT-D12. Hai góc cùng tên cảnh luôn bị loại cùng lúc."""
    rows = []
    sources = [name for name,r in scores.items() if "IDF1" in r["duel"]]
    for group,clips in (("all",sources),("extra",qa.HOLD)):
        scenes = defaultdict(list)
        for name in clips:
            scenes[name.removesuffix("front").removesuffix("cor")].append(name)
        qa.check(len(clips)==len(set(clips)) and len(scenes)>1,"Thiếu nhóm CAVIAR")
        for scene,omit in sorted(scenes.items()):
            keep = [key for key in clips if key not in omit]
            base = qa.aggregate([scores[key]["duel"] for key in keep])
            for arm in ("duel","K14R","K19","duel_K19"):
                stats = qa.aggregate([scores[key][arm] for key in keep])
                qa.check(all(stats[k]==base[k] for k in ("reference","active","frames","tp","fp","fn")),
                         "Đổi cơ hội sau loại cảnh")
                rows.append(dict(group=group,omitted=scene,excluded=len(omit),arm=arm,**stats,
                                 deltaIDF1=stats["IDF1"]-base["IDF1"],
                                 deltaMacro=stats["macroIDF1"]-base["macroIDF1"],
                                 deltaIDSW=stats["IDSW"]-base["IDSW"]))
    return rows


def samples(samples):
    result = []
    for key in ("retail-1","retail-2","retail-3","retail-4"):
        entries = [v for k,v in samples.items() if k.startswith(key+"-")]
        qa.check(len(entries)==6, "Không đủ sáu đoạn")
        for rule in ("unique","stable"):
            marks = [s[rule] for s in entries]
            for arm in marks[0]["arms"]:
                stats = {f:sum(s[f] for s in marks) for f in ("marked","eligible","orderedPairs")}
                quality = {f:sum(s["points"].get(f,0) for s in marks)
                           for f in ("covered","none","multiple","shared","unstable")}
                counts = {f:sum(s["arms"][arm][f] for s in marks) for f in marks[0]["arms"][arm]}
                qa.check(sum(quality.values())==3*stats["marked"] and
                         counts["same"]+counts["different"]==stats["eligible"],"Lệch mốc đối chiếu D4")
                result.append(dict(session=key,rule=rule,arm=arm,**stats,**quality,**counts))
    return result


def factors(analyses,main):
    records = []
    for key in ("EXT-D1C","EXT-D1W","EXT-D3C","EXT-D3W"):
        name,subset = ("X03","full") if key.endswith("W") else ("X02","CITIC-Y9")
        pins,_,_,metrics = analyses[key]
        info = main[name][2]["diagnostics"][subset]
        for arm,m in metrics["scores"].items():
            mode = MODES.get(arm)
            if mode is None:
                mode = "ngoại tuyến" if arm.endswith("_offline") else "nhân quả"
                if arm.endswith("_duel"):
                    mode = "Duel"
            records.append(row(key,subset,arm,m,info,metrics["scores"]["duel"],pins["metrics"],mode=mode))
    return records


def ballots(analyses):
    records = []
    for rule in ("mutual","stable"):
        before = analyses["EXT-D1W"][3]["ballots"][rule]
        after = analyses["EXT-D3W"][3]["ballots"]
        for arm,values in (("duel",before["legacy"]),("K01R",before["graph"]),
                           ("R0_live",after["R0"][rule]["graph"]),("R1_live",after["R1"][rule]["graph"])):
            records.append(dict(rule=rule,arm=arm,**fields(values,(
                "knownKept","sourceKept","groups","tp","fp","fn","recall","precision","twoVotes","strictMixed",
                "actorTicks","splitTicks","splitRate","mixedRate"))))
    return records


def views(d5):
    records = []
    for arm,m in d5["scores"].items():
        summary = {k:v for k,v in m.items() if k not in ("cameras","excludeInScoring")}
        records.append(dict(arm=arm,camera="all",**summary))
        for c,r in m["cameras"].items():
            omit = m["excludeInScoring"][c]
            records.append(dict(arm=arm,camera=c,**r,otherViewsIDF1=omit["IDF1"],otherViewsIDTP=omit["IDTP"]))
    return records


def trackeval(caviar,wild):
    records = []
    for name,group in caviar["scores"].items():
        for key,values in group.items():
            for arm,m in values.items():
                records.append(dict(dataset="CAVIAR",scope=name,session=key,arm=arm,**m))
    for arm,m in wild["scores"].items():
        for name in ("globalIDs","separateIDs"):
            if name=="globalIDs":
                qa.check(not (m[name].keys() & {"IDSW","MOTA","Frag","CLR_TP","CLR_FP","CLR_FN"}),
                         "Không tạo trục thời gian giả giữa các góc")
            records.append(dict(dataset="WILDTRACK",scope=name,session="full",arm=arm,**m[name]))
        for c,r in m["cameras"].items():
            records.append(dict(dataset="WILDTRACK",scope="camera",session="C"+c,arm=arm,**r))
    return records


def gaps(source):
    return [dict(contrast=name,**e) for name,items in source["comparisons"].items() for e in items]


def people(cases):
    return [dict(scenario=name,arm=arm,trajectory=alias,**person)
            for name,values in cases.items() for arm,m in values.items() for alias,person in m["people"].items()]


def heat(cases):
    return [dict(scenario=name,arm=arm,**{k:v for k,v in m.items() if k!="people"})
            for name,values in cases.items() for arm,m in values.items()]


def cameras(main):
    rows = []
    for run,(_,_,seal,_) in main.items():
        for name,m in seal["diagnostics"].items():
            for key,stats in m["cameras"].items():
                total = stats["observed"]
                projected = stats["projected"]
                outside = stats.get("outside",0)
                qa.check(total==outside+projected,"Lệch số nguồn đầu vào")
                rows.append(dict(run=run,session=name,camera=key,ticks=m["ticks"],observed=total,
                                 projected=projected,outside=outside,retention=projected/total if total else None))
    return rows


def causes(other):
    result = []
    for suffix in ("C","W"):
        key = "EXT-D1"+suffix
        m = other[key][3]
        for name,s in m["explanations"].items():
            qa.check(s["switched"]==m["scores"][name]["switches"]==sum(s["reasons"].values()),
                     "Lệch số đổi D1")
            values = {k:v for k,v in s.items() if k!="reasons"}
            result.append(dict(run=key,arm=name,**values,**{"reason_"+k:v for k,v in s["reasons"].items()}))
        key = "EXT-D3"+suffix
        for name,s in other[key][2]["stats"].items():
            result.append(dict(run=key,arm=name,**s))
    return result


def timing(root,main,runs,jobs):
    result = []
    stamps = {v["run"]:v["timingSHA"] for v in jobs if "timingSHA" in v}
    for name in main:
        for run in runs(name):
            path = root/run/"timing.json"
            timing = runtime.verify(path,stamps[run])
            for site,record in timing["timings"].items():
                result.append(dict(run=run,session=site,**record))
    return result


def experiments(root,main,other,reviews,sample,decisions,jobs,runs):
    sections,q13 = retail(root)
    sc = main["X01"][3]["scores"]
    spatial = main_rows(main,reviews)
    qa.check(len(spatial)==173,"Thiếu dòng X01–03")
    for r in spatial:
        if r["metric"]=="chưa có nhãn":
            qa.check(not r.keys() & {"IDF1","spatialIDF1","switches","MOTA","IDSW"},"Điểm thiếu nhãn")
    gates = quality(main,other)
    contents = {
        **sections,
        "EXTERNAL_RESULTS":spatial,
        "CAVIAR_GROUPS":groups(sc),
        "CAVIAR_SCENES":without_scene(sc),
        "VIDEO_SAMPLE":samples(sample),
        "VIDEO_EDGES":[dict(session=k,arm=a,scope=scope,**values) for k,m in decisions.items()
                       for a,b in m.items() for scope,values in b.items()],
        "FACTORS":factors(other,main),
        "BALLOTS":ballots(other),
        "EXTERNAL_PROJECTION":cameras(main),
        "EXTERNAL_CAUSES":causes(other),
        "MULTIVIEW":views(other["EXT-D5"][3]),
        "TRACKEVAL":trackeval(other["EXT-D6C"][3],other["EXT-D6W"][3]),
        "WILD_GAPS":gaps(other["EXT-D7"][3]),
        "WILD_FACTOR_BOXES":[dict(arm=a,**m) for a,m in other["EXT-D7"][3]["scores"].items()],
        "CITIC_TRAJECTORIES":people(other["EXT-D9"][3]["scores"]),
        "CITIC_STRESS":heat(other["EXT-D9"][3]["scores"]),
        "RUNS":jobs,
        "TIMINGS":timing(root,main,runs,jobs),
        "EXTERNAL_GATE":gates,
    }
    if "EXT-D10" in other:
        contents["WILD_BRIDGE"] = other["EXT-D10"][3]["counts"]
    if "EXT-D11" in other:
        contents["WILD_SIMULTANEOUS"] = other["EXT-D11"][3]["concurrent"]
        contents["WILD_HANDOVER"] = other["EXT-D11"][3]["transitions"]
    return contents,q13


def quality(main,other):
    output = []
    for name,session,extra in (("X02","CITIC-Y9","EXT-D3C"),("X03","full","EXT-D3W")):
        values = dict(main[name][3]["scores"][session],**other[extra][3]["scores"])
        control = values["duel"]
        for arm,m in values.items():
            if arm in ("G04","prior","duel"):
                continue
            failures = qa.gate(m,control)
            output.append(dict(dataset=session,arm=arm,deltaSpatialIDF1=m["idf1"]-control["idf1"],
                               deltaSwitches=m["switches"]-control["switches"],
                               deltaFN=m["fn"]-control["fn"],deltaMixed=m["minorityRows"]-control["minorityRows"],
                               deltaAfterGap=m["changesAfterGap"]-control["changesAfterGap"],
                               deltaComplete=m["complete"]-control["complete"],
                               reductionsMeasurable=control["switches"]>0,
                               failures="|".join(failures),meetsAll=not failures))
    return output
