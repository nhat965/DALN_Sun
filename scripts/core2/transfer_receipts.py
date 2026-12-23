"""Biên nhận các phép kiểm ngoài miền. Không nạp detector, không đọc pixel gốc."""
from datetime import datetime
from pathlib import Path
import json
import re
import subprocess

from . import runtime,transfer_check as qa,transfer_factors as factors

VIDEO2 = "2e68cb2400188b887491e0e46f610d5fc07d44d62cf443abeb70e92254c1e297"
DETECTIONS = "474db281e77b3762e1969abf0873c14f9d7b7f3661322f1f812377c5286dc3c4"
REVIEW2 = "6c3f8b3d2b3f66d6fa695782d29d2a8a0cfcef1702239299f53f5a8c3d2846f0"
READINGS = "0fab158e1600231094269346e2ce9c6f52309cf3d5291277160b809c971799ca"
CLOCK = "b2bd1e053a05b436bd4378ed418dfecd64f70ea69071c6482281654e9059b3bb"
DRAW = "903b6459052ed09485f05b530d196e161e38ddaaca85f14ee23da17c4e8c3909"
POINTS = "eb8e3c8ee719c1b99fcd54f77a1d5bc17c98178982b7d3acee97f6cf2c7983e1"
SAMPLE = "00bbae898e0ac35b85df587709c2b9968e1d09d911758f9364e9270a4e34f05b"
INTEGRITY = "e5a26fe8c4c69ff32ba019f1d327d95b67c6a381bf6cf9f5366b0e92d3aa5017"
SCORES = {
    "X01":qa.VIDEO,"X02":factors.BASE["citic"][3],"X03":factors.BASE["wild"][3],
    "EXT-D1C":"e146c026728c012237abdbbde325f48445b50af337f9598dcbf80d39ee287b0d",
    "EXT-D1W":"b390303704f9b2cf1cb08693cb36a4bc274b919c56c0d81a9a6a375569810c7e",
    "EXT-D3C":"b81557168321cf037ec154011c8b19bbc4d56b37aa8a08342e4e82e14f02d821",
    "EXT-D3W":"bfc715c385a218afb7ae1967bb77ad706977baa7e5e5d7dcd6b483181ba4703b",
    "EXT-D5":"62d801842a4de615a134fc5494722013987538492921a12a34cf5bbee54d3925",
    "EXT-D6C":"bffc9efb25811d0854a44c54f6c7831dcda9547cd371f215d161c7039ccc97b4",
    "EXT-D6W":"761a63e205f094ec3b5db0ae7e99232032b39dabf5e1beefc9d1904c5988a131",
    "EXT-D7":"a48c58a4c11c34f04408615524ef3d93924c99b7420ddfa893383ec3d854d1c4",
    "EXT-D9":"ef25985f8d7aaf32e2b674af64ca86afd9a6e48459ff7f13df13e61cb59474f9",
    "EXT-D10":"17b97661798f18895b82da59fa98d0d1ca8428f998a0a549a8befc32719838c0",
    "EXT-D11":"93797392b5eee70a150135c6f69b688a435fbb7632adad4e95452487babdd075",
}
DRIVERS = {"X01":"video","X02":"video","X03":"wild","EXT-D1":"factors","EXT-D3":"conditional",
           "EXT-D5":"multiview","EXT-D6":"trackeval","EXT-D7":"gaps","EXT-D9":"hall","EXT-D10":"bridge",
           "EXT-D11":"handover"}
EXTRA = {"X00a":"capture","X00b":"capture","X03b":"wild","X03c":"wild","X03d":"integrity",
         "EXT-CRC":"integrity","EXT-Clock":"clock","EXT-D2a":"review","EXT-D2b":"review",
         "EXT-D4-draw":"windows","EXT-D4a":"windows","EXT-D4b":"windows",
         **{"EXT-D8"+k:"edge_review" for k in "abcd"}}


def driver(key):
    return DRIVERS[key.rstrip("WC")]


def runs(name):
    return name+"a",name+("d" if name=="X03" else "b")


def receipts(root):
    jobs = {j:driver(name) for name in SCORES for j in runs(name)}
    jobs.update(EXTRA)
    failures = ("X03b","X03c")
    docs = qa.records(root,jobs,failures)
    commits,rows = set(),[]
    for key,r in sorted(docs.items()):
        start,end = (datetime.fromisoformat(r[k]) for k in ("start","stop"))
        qa.check(start.tzinfo and end.tzinfo and end>start and
                 abs((end-start).total_seconds()-r["seconds"])<.001,"Thời lượng không khớp")
        cmd = r["command"].split()
        qa.check(cmd[0]=="scripts.core2.transfer_"+jobs[key] and
                 any(Path(v).name in (key,key+"-report.json") for v in cmd[1:]),"Sai lệnh "+key)
        qa.check(re.fullmatch("[a-f0-9]{40}",r["commit"]),"Sai mã commit")
        commits.add(r["commit"])
        if key in failures:
            qa.check("ValueError: payload Wildtrack_dataset/Image_subsets/" in
                     (root/(key+".log")).read_text(encoding="utf-8-sig"),"Thiếu bằng chứng lỗi đọc ảnh")
        row = dict(run=key,**{k:r[k] for k in ("start","stop","seconds","commit","exit","command")},
                   logSHA=r["log"].lower(),receiptSHA=runtime.pin(root/(key+".json")))
        timing = root/key/"timing.json"
        if timing.is_file():
            payload = json.loads(timing.read_bytes())
            qa.check(payload["peakProcessBytes"]>0,"Thiếu bộ nhớ tiến trình")
            if key.startswith(("EXT-D1W","EXT-D3W","EXT-D5","EXT-D6W","EXT-D7","EXT-D10","EXT-D11")):
                qa.check(payload["audit"]["preflight"]==factors.PROOF and not payload["audit"]["release"],
                         "Thiếu đối chiếu CRC")
                row["imageRetries"] = len(payload["audit"]["retries"])
            row.update(timingSHA=runtime.pin(timing),peakProcessBytes=payload["peakProcessBytes"],
                       peakAllocatedGPUBytes=payload.get("peakGPU"),detectionSeconds=payload.get("detectionSeconds"))
        else:
            qa.check(key in EXTRA and key!="X03d","Thiếu số đo thời gian "+key)
        if key in ("X00a","X00b"):
            row["peakAllocatedGPUBytes"] = runtime.verify(root/key/"seal.json",
                    factors.VIDEO if key=="X00a" else VIDEO2)["peakGPU"]
        if key=="X03d":
            row["imageRetries"] = len(runtime.verify(root/key/"integrity.json",INTEGRITY)["retries"])
        rows.append(row)
    for stamp in commits:
        subprocess.run(["git","cat-file","-e",stamp+"^{commit}"],cwd=runtime.ROOT,check=True)
    return rows


def controls(root):
    proof = runtime.verify(root/"EXT-CRC/seal.json",factors.PROOF)
    index = runtime.verify(root/"EXT-CRC/index.json",proof["index"])
    audit = runtime.verify(root/"X03d/integrity.json",INTEGRITY)
    qa.check(proof["images"]==sum("/Image_subsets/" in k for k in index)==2800 and
             audit["preflight"]==factors.PROOF and audit["metrics"]==SCORES["X03"] and
             proof["code"]==runtime.pin(Path(__file__).with_name("transfer_integrity.py")),"Sai kiểm ảnh")
    runtime.verify(root/"X00b/seal.json",VIDEO2)
    cap = qa.captures(root/"X00a",root/"X00b")
    qa.check(cap["frames"]==24954 and cap["streams"]==17 and cap["content"]==DETECTIONS,"Khác detector")
    clock = runtime.verify(root/"EXT-Clock-report.json",CLOCK)
    qa.check(clock["parent"]==factors.VIDEO and not clock["release"] and
             clock["driver"]==runtime.pin(Path(__file__).with_name("transfer_clock.py")),"Sai đồng hồ")
    return cap,clock["results"],proof


def review(root):
    runtime.verify(qa.REPORT/"EXTERNAL_REVIEW.json",READINGS)
    first = runtime.verify(root/"EXT-D2a/seal.json",qa.REVIEW)
    second = runtime.verify(root/"EXT-D2b/seal.json",REVIEW2)
    qa.check(all(first[k]==second[k] for k in first if k!="pages") and not second["pages"],
             "Không tái lập được các liên kết bất đồng")
    runtime.verify(root/"EXT-D2b/directions.json",second["answers"])
    for key,pin in first["pages"].items():
        qa.check(runtime.pin(root/"EXT-D2a"/key)==pin,"Sai ảnh soát D2")
    draw = runtime.verify(root/"EXT-D4-draw/seal.json",DRAW)
    qa.check(draw["driver"]==runtime.pin(Path(__file__).with_name("transfer_windows.py")) and
             draw["policy"]==runtime.pin(qa.REPORT/"EXTERNAL_VIDEO_PROTOCOL.md") and draw["source"]==factors.VIDEO,
             "Thay giao thức D4")
    marks = runtime.verify(root/"EXT-D4-marks.json",POINTS)
    qa.check(not marks["groundTruth"] and marks["panels"]==DRAW,"Thiếu biên nhận điểm đánh dấu")
    for k,v in draw["pages"].items():
        qa.check(len(draw["intervals"][k])==9 and runtime.pin(root/"EXT-D4-draw"/(k+".png"))==v,
                 "Ảnh D4 thay đổi")
    paths = [root/("EXT-D4"+k+"-report.json") for k in "ab"]
    qa.check(not paths[0].samefile(paths[1]),"Lặp báo cáo D4")
    for p in paths:
        r = runtime.verify(p,SAMPLE)
        qa.check(r["marks"]==POINTS and r["panels"]==DRAW and not r["release"] and not r["groundTruth"]
                 and r["samples"].keys()==marks["points"].keys()==draw["intervals"].keys()==draw["pages"].keys(),
                 "Lệch mẫu D4")
    measurements,answers = qa.review(root)
    return measurements,dict(answers),r["samples"]


def compare(main,other):
    """Chỉ cho phép đổi một yếu tố khi mọi đối chứng có cùng băm và cùng số đo."""
    for key in ("EXT-D1C","EXT-D1W","EXT-D3C","EXT-D3W"):
        base,subset = ("X02","CITIC-Y9") if key.endswith("C") else ("X03","full")
        _,cfg,seal,measure = other[key]
        stamps,_,parent,scores = main[base]
        qa.check(stamps["seal"]==cfg["parent"] and seal["predictions"].keys()==measure["scores"].keys(),
                 "Sai đối chứng "+key)
        shared = {"duel","K01R","fixed"} if key.startswith("EXT-D1") else {"duel","K01R","K07","K14R"}
        for arm in shared:
            qa.check(seal["predictions"][arm]==parent["predictions"][subset][arm] and
                     measure["scores"][arm]==scores["scores"][subset][arm],"Điểm hoặc băm đối chứng đổi "+key)
        if key.startswith("EXT-D1"):
            qa.check(len(measure["scores"])==12 and set(measure["scores"])==
                     {a for group in factors.CORNERS.values() for a in group},"Thiếu tổ hợp D1")
        else:
            qa.check(cfg["factors"]==runtime.pin(factors.PROTOCOL) and len(measure["scores"])==8,
                     "Thiếu mô hình K20")
    if "EXT-D5" in other:
        _,cfg,seal,measure = other["EXT-D5"]
        expected = dict(main["X03"][2]["predictions"]["full"],**other["EXT-D3W"][2]["predictions"])
        qa.check(cfg["parent"]==main["X03"][0]["seal"] and seal["predictions"]==expected and
                 seal["kept"]==main["X03"][2]["diagnostics"]["full"]["kept"] and
                 set(measure["scores"])=={"local_all","local_projected",*expected},"Sai nguồn D5")
        boxes(measure,seal["kept"])
    if "EXT-D6W" in other:
        qa.check(other["EXT-D6W"][1]["parent"]==SCORES["EXT-D5"] and
                 other["EXT-D6W"][2]["predictions"]==other["EXT-D5"][2]["predictions"] and
                 other["EXT-D6W"][2]["local"]==other["EXT-D5"][2]["local"],"Lệch D6 và D5")
        for arm,m in other["EXT-D6W"][3]["scores"].items():
            prior = other["EXT-D5"][3]["scores"][arm]
            qa.check(m["globalIDs"]["IDTP"]==prior["IDTP"] and m["separateIDs"]["IDTP"]==prior["viewIDTP"]
                     and "IDSW" not in m["globalIDs"] and "MOTA" not in m["globalIDs"],
                     "Không được sử dụng thời gian giả giữa các camera")
    if "EXT-D6C" in other:
        _,cfg,seal,measure = other["EXT-D6C"]
        labels = {k:v for k,v in main["X01"][2]["predictions"].items() if not k.startswith("retail-")}
        qa.check(seal["predictions"]==labels and cfg["parent"]==qa.VIDEO,"Không giữ các hộp CAVIAR")
        grouped = qa.subgroups(main["X01"][3]["scores"])
        for new,old in (("all","toàn bộ"),("extra","bổ sung"),("duplicate","trùng SS-CAV4"),("old","cũ")):
            for a,m in measure["scores"]["groups"][new].items():
                qa.check(all(m[k]==grouped[old][a][k] for k in ("IDTP","IDFP","IDFN")),"Lệch CAVIAR "+new)


def boxes(measure,kept):
    base = measure["scores"]["local_projected"]
    for arm,m in measure["scores"].items():
        qa.check(m["reference"]==42721 and set(m["cameras"])==set("1234567") and m["IDTP"]<=m["viewIDTP"],
                 "Sai số góc hoặc hộp tham chiếu")
        if arm!="local_all":
            qa.check(m["observed"]==kept and all(m[k]==base[k] for k in ("tp","fp","fn","adjacent","gap")),
                     "Thay số hộp giữa các nhánh")
        for k in ("reference","observed","tp","fp","fn","IDSW","Frag","adjacent","gap",
                  "adjacentChanges","gapChanges"):
            qa.check(m[k]==sum(v[k] for v in m["cameras"].values()),"Tổng theo camera không khớp "+k)
        qa.check(m["IDSW"]==m["adjacentChanges"]+m["gapChanges"] and
                 m["viewIDTP"]==sum(v["IDTP"] for v in m["cameras"].values()),"Sai số chuyển tiếp")
        for key,c in m["cameras"].items():
            leave = m["excludeInScoring"][key]
            qa.check(all(c[k]+leave[k]==m[k] for k in ("reference","observed")),"Sai phép loại góc khi chấm")


def collect(root):
    main,other = {},{}
    cap,clock,proof = controls(root)
    configs = [("capture",cap["config"])]
    for name,digest in SCORES.items():
        item = qa.pair(root,*runs(name),digest)
        _,cfg,seal,scores = item
        src = driver(name)
        if name.startswith("X"):
            if name=="X03":
                qa.check(cfg["archive"]==proof["archive"] and cfg["detector"]==cap["config"]["detector"]
                         and (cfg["first"],cfg["last"],cfg["step"],cfg["hz"])==(0,1995,5,2)
                         and all(all(row.values()) for row in scores["parity"].values()),"Sai WILDTRACK")
                cfg = cfg["config"]
            else:
                qa.check(seal["source"]==factors.VIDEO,"Khác nguồn video")
            qa.agreement(scores["scores"],seal)
            main[name] = item
        else:
            policies = {"factors":"DIAGNOSTICS","conditional":"K20_PROTOCOL","multiview":"MULTIVIEW_PROTOCOL",
                        "trackeval":"TRACKEVAL_PROTOCOL","gaps":"GAPS_PROTOCOL","hall":"HALL_PROTOCOL",
                        "bridge":"BRIDGE_PROTOCOL","handover":"HANDOVER_PROTOCOL"}
            qa.check(cfg["policy"]==runtime.pin(qa.REPORT/("EXTERNAL_"+policies[src]+".md")) and
                     not cfg["release"] and cfg["seed"]==22012,"Đổi giao thức "+name)
            cfg = cfg["pipeline"]
            other[name] = item
        configs.append((src,cfg))
        qa.check(cfg["policy"]==main["X01"][1]["policy"] and cfg["policy"]["support"]=="allProjected"
                 and not cfg["policy"]["topology"],"Thay chính sách liên kết ngoài miền")
    info = main["X01"][2]["diagnostics"]
    qa.check(len(info)==15 and len(clock)==11 and all(v["frames"]==info[k]["ticks"] for k,v in clock.items())
             and sum(v["ticks"] for v in info.values())==16766,"Thiếu mốc giải mã X01")
    compare(main,other)
    late_checks(main,other)
    return main,other,qa.code_pins(configs)


EDGE_DRAW = "f4218cb055d4975ce5118648f5760676ea1e9668ed1e669de6dc794a7bfd0535"
EDGE_REPEAT = "a5cbcfbdb062689f9dbba440828d299b3175487b823f62da3b62b9a0ef787044"
EDGE_MARKS = "c39669a0a7ead8e561fba4c47ce39e59ca94ba8f5ce29fa6fdd67cfa3dfd1b80"
EDGE_RESULTS = "f77fb3262cc6cb9f10e21e8812c3330ecad15debdcf8d248513fbe874b09dbec"


def edges(root):
    a = runtime.verify(root/"EXT-D8a/seal.json",EDGE_DRAW)
    b = runtime.verify(root/"EXT-D8b/seal.json",EDGE_REPEAT)
    qa.check(b==dict(a,pages={}) and a["total"]==311 and a["panels"]==158 and not a["release"]
             and runtime.pin(Path(__file__).with_name("transfer_edge_review.py"))==a["driver"] and
             a["policy"]==runtime.pin(qa.REPORT/"EXTERNAL_VIDEO_EDGES.md"),"Lệch lượt soát D8")
    for folder in ("EXT-D8a","EXT-D8b"):
        runtime.verify(root/folder/"index.json",a["answers"])
    mark = runtime.verify(qa.REPORT/"EXTERNAL_EDGE_NOTES.json",EDGE_MARKS)
    qa.check(mark["seal"]==EDGE_DRAW and not mark["groundTruth"] and mark["pages"].keys()==a["pages"].keys()
             and sum(len(v) for v in mark["pages"].values())==a["panels"],"Sổ điểm không đủ")
    for key,stamp in a["pages"].items():
        qa.check(runtime.pin(root/"EXT-D8a"/key)==stamp,"Ảnh D8 không khớp")
    for k in "cd":
        r = runtime.verify(root/("EXT-D8"+k+"-report.json"),EDGE_RESULTS)
        qa.check(not r["groundTruth"] and not r["release"] and r["marks"]==EDGE_MARKS and
                 r["first"]==EDGE_DRAW and r["repeat"]==EDGE_REPEAT,"Khác biên nhận đánh dấu")
    for arm,m in r["results"]["all"].items():
        for part,tally in m.items():
            for k,count in tally.items():
                qa.check(sum(v[arm][part][k] for session,v in r["results"].items() if session!="all")==count,
                         "Sai tổng liên kết "+part)
        p = m["opposite"]
        qa.check(m["disputed"]["total"]==m["disputed"]["sameEndpoints"]+p["total"] and
                 p["total"]==p["forCandidate"]+p["forDuel"]+p["unknown"] and
                 p["upper"]-p["lower"]==2*p["unknown"],"Sai biên nhạy cảm")
    return r["results"]


def late_checks(main,other):
    if "EXT-D7" in other:
        _,_,seal,d = other["EXT-D7"]
        expected = dict(main["X03"][2]["predictions"]["full"],**other["EXT-D1W"][2]["predictions"])
        qa.check(expected==seal["predictions"] and set(d["scores"])==set(expected),"Sai dự đoán D7")
        for name,m in d["scores"].items():
            if name in other["EXT-D5"][3]["scores"]:
                qa.check(all(v==other["EXT-D5"][3]["scores"][name][k] for k,v in m.items()),
                         "Sai hộp "+name)
        for name,values in d["comparisons"].items():
            a,b = name.split("__")
            for m in values:
                qa.check(m["both"]+m["stopped"]==m["before"] and m["both"]+m["appeared"]==m["after"]
                         and m["neither"]+m["before"]+m["appeared"]==m["opportunities"],"Sai cặp khớp")
                if m["rule"]=="full" and m["axis"]=="total":
                    k = m["kind"]+"Changes"
                    qa.check(m["before"]==d["scores"][a][k] and m["after"]==d["scores"][b][k],
                             "Sai tổng D7")
    if "EXT-D9" in other:
        _,_,seal,d = other["EXT-D9"]
        for name,methods in d["scores"].items():
            for arm,m in methods.items():
                if name in ("Y9","YX"):
                    source = "CITIC-"+name
                    qa.check(seal["predictions"][name][arm]==main["X02"][2]["predictions"][source][arm]
                             and m["idf1"]==main["X02"][3]["scores"][source][arm]["idf1"],"Sai CITIC")
                qa.check(sum(v["reference"] for v in m["people"].values())==m["reference"]==1769
                         and sum(v["minIDTP"] for v in m["people"].values())<=m["idtp"]<=
                         sum(v["maxIDTP"] for v in m["people"].values()),"Sai phân bổ IDTP")
    if "EXT-D10" in other:
        _,cfg,seal,d = other["EXT-D10"]
        qa.check(cfg["parent"]==SCORES["EXT-D7"] and seal["predictions"]==other["EXT-D7"][2]["predictions"],
                 "Đổi dự đoán D10")
        for key in {row["contrast"] for row in d["counts"]}:
            for rule in ("full","stable"):
                total, = [v for v in other["EXT-D7"][3]["comparisons"][key] if v["kind"]=="gap"
                          and v["axis"]=="bridge" and v["value"]=="1" and v["rule"]==rule]
                subset = [r for r in d["counts"] if r["contrast"]==key and r["rule"]==rule]
                qa.check(sum(r["count"] for r in subset)==total["opportunities"],"Sai tổng hỗ trợ")
                for kind,flag in (("before","switchedBefore"),("after","switchedAfter")):
                    qa.check(sum(row["count"] for row in subset if row[flag])==total[kind],"Sai số đổi D10")
    if "EXT-D11" in other:
        _,cfg,seal,d = other["EXT-D11"]
        qa.check(cfg["parent"]==SCORES["EXT-D7"] and cfg["boxes"]==SCORES["EXT-D5"] and
                 seal["predictions"]==other["EXT-D7"][2]["predictions"] and
                 seal["starts"]==other["EXT-D10"][2]["starts"],"Sai căn cứ D11")
        hands(d,other["EXT-D5"][3]["scores"]["duel"]["tp"])
        ballot = other["EXT-D1W"][3]["ballots"]["stable"]
        for v in d["concurrent"]:
            if v["rule"]=="stable":
                base = ballot["legacy" if v["arm"] in ("duel","fixed","duel_K19") else "graph"]
                qa.check(v["hits"]==base["knownKept"] and v["split"]==base["splitTicks"] and
                         v["multi"]==base["actorTicks"] and
                         all(v[k]==base[k] for k in ("tp","fn","fp","precision","recall")),
                         "Lệch phiếu ổn định D1 và D11")


def hands(d,matched):
    from . import transfer_handover as h
    scopes = {(a,r) for a in h.ARMS for r in ("full","stable")}
    qa.check(len(d["concurrent"])==len(scopes) and
             {(v["arm"],v["rule"]) for v in d["concurrent"]}==scopes,"Thiếu hàng đồng thời")
    keys = {(a,r,t) for a,r in scopes for t in h.TYPES}
    qa.check(len(d["transitions"])==len(keys) and
             {(v["arm"],v["rule"],v["group"]) for v in d["transitions"]}==keys,"Thiếu hàng chuyển góc")
    for r in d["concurrent"]:
        qa.check(0<=r["split"]<=r["multi"]<=r["actorTicks"]<=r["hits"]<=matched and
                 (r["rule"]!="full" or r["hits"]==matched) and
                 h.ratio(r["tp"],r["tp"]+r["fp"])==r["precision"] and
                 h.ratio(r["tp"],r["tp"]+r["fn"])==r["recall"],"Sai phép đo cặp đồng thời")
    base = {(r["rule"],r["group"]):r for r in d["transitions"] if r["arm"]=="duel"}
    for r in d["transitions"]:
        before = base[r["rule"],r["group"]]
        n = r["opportunities"]
        qa.check(n==before["opportunities"]==sum(r[k] for k in h.STATES) and
                 r["people"]==before["people"]==r["improved"]+r["worse"]+r["unchanged"] and
                 r["gained"]-r["lost"]==r["consistent"]-before["consistent"] and
                 h.ratio(r["consistent"],n)==r["rate"],"Sai phân hoạch D11")
