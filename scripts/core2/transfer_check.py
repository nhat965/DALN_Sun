"""Kiểm tra độc lập biên nhận EXT, không nạp detector, thư viện học sâu hay ảnh vào bộ chấm."""
from collections import Counter
from pathlib import Path
import json
import math

from . import runtime, transfer_factors as factors

REPORT = runtime.ROOT/"reports/research/core2_20261222"
VIDEO = "5d4079d9543d6cddc7d07d01c420829a36e24b35a38bbee770bb82574feeb45b"
REVIEW = "df76ccf0c816a723a786c0fac0888592a9b0902e5f9c76101a3c360223cc4bd7"
HOLD = ("ThreePastShop2cor","TwoEnterShop3front","TwoLeaveShop2cor")
DUPLICATE = "ShopAssistant1front"
APIS = ("prior","G04","duel","fixed","K01R","K07","K14R","K19","duel_K19")


def check(ok, text):
    if not ok:
        raise ValueError(text)


def records(root, jobs, failed=()):
    rows = {}
    for name in jobs:
        d = json.loads((root/(name+".json")).read_bytes())
        if name in failed:
            check(d["exit"] != 0 and not (root/name/"metrics.json").exists(), "Không hợp lệ như lượt bị loại")
        else:
            check(d["exit"] == 0, "Lệnh không thành công "+name)
        check(d["log"].lower() == runtime.pin(root/(name+".log")), "Khác nhật ký "+name)
        rows[name] = d
    return rows


def code_pins(configs):
    pins = {}
    def add(key,sha):
        path = key.replace(".","/")+".py"
        check(runtime.pin(runtime.ROOT/path) == sha, "Khác mã chạy "+path)
        check(pins.setdefault(path,sha) == sha, "Hai phiên dùng mã khác nhau")
    for driver,cfg in configs:
        for key,digest in cfg["code"].items():
            add(key,digest)
        add("scripts.core2.transfer_"+driver,cfg["driver"])
        if "evaluator" in cfg:
            add("scripts.core2.transfer_eval",cfg["evaluator"])
        check(cfg["release"] is False and cfg["protocol"] == runtime.pin(REPORT/"EXTERNAL_PROTOCOL.md"),
              "Thay giao thức")
    return pins


def captures(first,second):
    """Hai lượt suy luận độc lập. Thời gian thu và đỉnh bộ nhớ có thể khác."""
    check(not first.samefile(second), "Cùng thư mục thu video")
    result, config = [], []
    for i,folder in enumerate((first,second)):
        seal = runtime.verify(folder/"seal.json",factors.VIDEO if not i else runtime.pin(folder/"seal.json"))
        cfg = runtime.verify(folder/"config.json",seal["config"])
        check(seal["release"] is False and cfg["release"] is False and len(seal["entries"]) == 17, "Thiếu luồng")
        config.append({k:v for k,v in cfg.items() if k != "created"})
        summary = {}
        for key,meta in seal["entries"].items():
            check(Path(key).name == key and "/" not in key and "\\" not in key, "Tên nguồn không hợp lệ")
            path = folder/("transfer-"+key+"-y.json")
            receipt = runtime.verify(path.with_suffix(".seal"),meta["receipt"])
            data = runtime.verify(path,meta["data"])
            check(receipt == dict(data["stamp"],sha=meta["data"]) and receipt["source"] == meta["input"]
                  and receipt["model"] == cfg["detector"] and receipt["frames"] == len(data["frames"]) == meta["frames"],
                  "Thiếu khung hoặc khác detector")
            summary[key] = dict(source=meta["input"], rate=meta["rate"], clock=meta["clock"], file=meta["file"],
                                frames=len(data["frames"]), stamp=data["stamp"], content=runtime.digest(data["frames"]))
        result.append(summary)
    check(config[0] == config[1], "Thay tham số detector")
    check(result[0] == result[1], "Hộp hoặc thông số nguồn đổi giữa hai lần thu")
    return dict(frames=sum(v["frames"] for v in result[0].values()), streams=len(result[0]),
                content=runtime.digest(result[0]), config=config[0])


def pair(root,first,second,digest=None):
    check(first != second,"Không tự so một lượt với chính nó")
    files = {}
    for name in ("config","seal","metrics"):
        path = name+".json"
        a, b = (root/p/path for p in (first,second))
        check(not a.samefile(b), "Cùng tệp")
        pin = runtime.pin(a)
        check(pin == runtime.pin(b), "Sai băm "+first+" và "+second+" tại "+path)
        files[name] = pin
    check(digest is None or files["metrics"] == digest, "Thay điểm đã lưu")
    scores = runtime.verify(root/first/"metrics.json",files["metrics"])
    seal = runtime.verify(root/first/"seal.json",files["seal"])
    cfg = runtime.verify(root/first/"config.json",files["config"])
    check(scores["seal"] == files["seal"] and files["config"] == seal.get("policy",seal.get("config"))
          and seal["release"] is False and scores["release"] is False, "Dấu niêm phong không khớp")
    return files,cfg,seal,scores


def agreement(rows, seal):
    check(rows.keys() == seal["predictions"].keys() == seal["diagnostics"].keys(), "Thiếu phiên")
    for key,values in rows.items():
        info = seal["diagnostics"][key]
        predictions = seal["predictions"][key]
        check(predictions.keys() == values.keys() and set(APIS) <= values.keys(), "Thiếu nhánh")
        check(predictions["G04"] == predictions["duel"] and info["duelInterventions"] == 0,
              "Có kích hoạt Duel ngoài dự kiến")
        if "rounded_duel" in predictions:
            check(predictions["duel"] == predictions["rounded_duel"], "Làm tròn thay đổi kết quả")
        if "parity" in info:
            check(info["parity"] == {"G04":True,"duel":True}, "Lệch G04 cũ")
        check(info["kept"] == sum(c["projected"] for c in info["cameras"].values()), "Sai tập chiếu")
        for name,m in values.items():
            check(not m.get("matchInstability"), "Không thể chấm cạnh sau thay đổi khớp")
            if "idf1" in m:
                check(m["tp"]+m["fn"] == m["reference"] and m["tp"]+m["fp"] == m["predicted"]
                      and m["idtp"]+m["idfp"] == m["predicted"] and m["idtp"]+m["idfn"] == m["reference"]
                      and math.isclose(m["idf1"],2*m["idtp"]/(m["reference"]+m["predicted"]),abs_tol=1e-12),
                      "Mẫu số điểm sàn sai")
                for kind,count in (("adjacent","switches"),("gap","changesAfterGap")):
                    p = m["vsDuel"][kind]
                    check(p["appeared"]+p["both"]+p["afterOnlyChanges"] == m[count]
                          and p["stopped"]+p["both"]+p["beforeOnlyChanges"] == values["duel"][count],
                          "Lệch số cặp chuyển tiếp")
            elif "IDF1" in m:
                check(m["tp"]+m["fn"] == m["reference"] and m["tp"]+m["fp"] == m["active"]
                      and m["IDTP"]+m["IDFP"] == m["active"] and m["IDTP"]+m["IDFN"] == m["reference"]
                      and math.isclose(m["IDF1"],2*m["IDTP"]/(m["reference"]+m["active"]),abs_tol=1e-12)
                      and m["frames"]+m["unlabelled"] == info["ticks"], "Mẫu số điểm hộp sai")
                check(all(m[k] == values["duel"][k] for k in ("tp","fp","fn","active","reference","frames")),
                      "Sai đối chứng cố định hộp")
                check(sum(e["appeared"]+e["both"]+e["afterOnlyChanges"] for e in m["vsDuel"].values())
                      == m["IDSW"], "Sai số đổi trên hộp")
            else:
                check(key in {"retail-"+c for c in "1234"} and "switches" not in m and "IDSW" not in m,
                      "Thiếu nhãn hoặc chấm thiếu nhãn")


def review(root):
    annotations = json.loads((REPORT/"EXTERNAL_REVIEW.json").read_bytes())
    check(annotations["seal"] == REVIEW and not annotations["qualifiesAsGroundTruth"],"Không hợp lệ làm nhãn")
    d = runtime.verify(root/"EXT-D2a/seal.json",REVIEW)
    check(d["policy"] == runtime.pin(factors.PROTOCOL) and d["driver"] == runtime.pin(Path(__file__).with_name(
        "transfer_review.py")), "Khác mã hoặc giao thức D2")
    answers = runtime.verify(root/"EXT-D2a/directions.json",d["answers"])
    chars = "".join(annotations["reviewedBeforeDirection"])
    check(len(answers) == len(chars) == 48 and set(chars) <= {"S","D","?"}, "Sai mẫu đánh giá")
    result = Counter()
    for i,c in enumerate(chars):
        record = answers[f"{i+1:02d}"]
        check(record["video"] == "retail-"+str(i//12+1), "Sai video rà soát")
        result[record["linkedBy"]+"_"+c] += 1
    return d["measurements"],result


def aggregate(values):
    """Mỗi video có không gian ID riêng. Việc cộng IDTP chỉ diễn ra sau ghép trong từng video."""
    fields = ("active","reference","IDTP","IDFP","IDFN","IDSW","Frag","frames","tp","fp","fn")
    check(bool(values),"Tập hộp rỗng")
    out = {k:sum(m[k] for m in values) for k in fields}
    den = out["active"]+out["reference"]
    check(den > 0 and den == 2*out["IDTP"]+out["IDFP"]+out["IDFN"],"Mẫu số hộp không hợp lệ")
    return dict(out,IDF1=2*out["IDTP"]/den,macroIDF1=sum(m["IDF1"] for m in values)/len(values),
                clips=len(values))


def subgroups(scores):
    groups = {"bổ sung":HOLD,"trùng SS-CAV4":(DUPLICATE,)}
    known = [k for k,r in scores.items() if "IDF1" in r["duel"]]
    groups["cũ"] = tuple(k for k in known if k not in HOLD and k != DUPLICATE)
    check(len(groups["cũ"]) == 7 and len(known) == 11 and set((*HOLD,DUPLICATE)) <= set(known),
          "Sai nhóm CAVIAR")
    groups["toàn bộ"] = tuple(known)
    return {name:{arm:aggregate([scores[k][arm] for k in keys]) for arm in APIS} for name,keys in groups.items()}


def gate(m,base):
    """Đánh dấu tiêu chí không đạt theo EXT-X02/X03. Không chấp nhận phát hành tự động."""
    p = m["vsDuel"]["adjacent"]
    criteria = dict(gain=m["idf1"]-base["idf1"] >= .01,
                    switches=(base["switches"]>0 and m["switches"]*10 <= base["switches"]*9),
                    common=p["improved"]>=2 and p["reductionOnCommon"]>0,
                    mixed=m["minorityRows"] <= base["minorityRows"], fn=m["fn"]<=base["fn"],
                    afterGap=m["changesAfterGap"]<=base["changesAfterGap"],
                    complete=m["complete"]>=base["complete"])
    return [k for k,v in criteria.items() if not v]
