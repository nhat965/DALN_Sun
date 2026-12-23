"""Kiểm toàn vẹn và tái dựng các bảng ngoài miền từ biên nhận đã khóa."""
import argparse
import json
from pathlib import Path

from . import runtime,transfer_check as qa,transfer_receipts as receipts,transfer_tables as tables
from . import transfer_isolate as isolated

EVIDENCE = "EXTERNAL_EVIDENCE.json"
PUBLIC = ("EXPERIMENT_RESULTS","PER_CAMERA_RESULTS","PER_TRAJECTORY_RESULTS","QUALITY_GATE",
          "EXTERNAL_RESULTS","EXTERNAL_GATE","CAVIAR_GROUPS","CAVIAR_SCENES","CITIC_TRAJECTORIES",
          "CITIC_STRESS","MULTIVIEW","TRACKEVAL","VIDEO_EDGES","VIDEO_SAMPLE","FACTORS","BALLOTS",
          "EXTERNAL_PROJECTION","EXTERNAL_CAUSES","WILD_FACTOR_BOXES","WILD_GAPS","WILD_BRIDGE","WILD_SIMULTANEOUS","WILD_HANDOVER","TIMINGS","RUNS")
HISTORY = {
    "D32R":"c8f7cfcd867153cdf912acf106e46a1c791f0f0020dbc29d0912291d82083a6b",
    "D33":"de93afeb83619eac90dbe24e3a365ee1332a9e6db00ee01e30a86ac6d5d16db8",
    "D34":"d3949dd7d8cae68137b01d43ff60d2b8dce998f4bde543d518f300f7d79c35ab",
}
ARCHIVE = "587023773b7f6b8eefc74c905a0d869fb45dc0099e4bf6f959dc831ad5d1168f"


def data_integrity(root):
    for key,pin in HISTORY.items():
        a,b = root/(key+"-report.json"),root/(key+"-repeat-report.json")
        qa.check(not a.samefile(b) and not runtime.verify(a,pin)["release"] and runtime.pin(b)==pin,
                 "Sai kết quả đối chứng lịch sử")
    for k,v in isolated.EXTRA.items():
        qa.check(runtime.pin(runtime.ROOT/k)==v,"Khác adapter cục bộ "+k)
    for name,pin in (("local-dependencies-R11.zip",isolated.isolate.ARCHIVE),
                     ("QA-EXT-ISOLATE-a/extra.zip",ARCHIVE),
                     ("R11-j/E01/seal.json",isolated.isolate.PREDICTION),
                     ("R11-j/E01-metrics.json",isolated.isolate.SCORE)):
        qa.check(runtime.pin(root/name)==pin,"Sai gói hoặc mô phỏng "+name)


def summary(source,other,arrays):
    scores = {}
    for prefix,session in (("X02","CITIC-Y9"),("X02","CITIC-YX"),("X03","full"),("X03","last40")):
        m = source[prefix][3]["scores"][session]
        scores[session] = {a:tables.fields(v,("idf1","switches","changesAfterGap","idtp","fp","fn",
                                            "minorityRows","complete","trials","countMAE")) for a,v in m.items()}
    scores["CAVIAR"] = {r["arm"]:tables.fields(r,("IDF1","IDSW","macroIDF1","Frag"))
                        for r in arrays["CAVIAR_GROUPS"] if r["group"]=="toàn bộ"}
    scores["multiview"] = {a:v["globalIDs"] for a,v in other["EXT-D6W"][3]["scores"].items()}
    by_arm = {}
    for row in arrays["EXTERNAL_GATE"]:
        by_arm.setdefault(row["arm"],{})[row["dataset"]] = row["meetsAll"]
    qa.check(all(set(item)=={"CITIC-Y9","full"} for item in by_arm.values()),"Không có cùng đối chứng")
    return dict(results=scores,eligibleForReview=[a for a,states in by_arm.items() if all(states.values())],
                production="Core 1.0",researchChampion=None,release=False)


def verify(folder,expected):
    """Dùng bản kê đã công bố làm chuẩn, không tự xác nhận bằng băm vừa tạo."""
    ref = json.loads((expected/EVIDENCE).read_bytes())
    got = json.loads((folder/EVIDENCE).read_bytes())
    qa.check((folder/EVIDENCE).read_bytes()==(expected/EVIDENCE).read_bytes() and got==ref and
             got["release"] is False and got["researchChampion"] is None and got["production"]=="Core 1.0",
             "Lệch bản kê niêm phong")
    qa.check(set(got["tables"])==set(PUBLIC),"Lệch tập bảng bàn giao")
    details = runtime.verify(folder/"summary.json",ref["summary"])
    qa.check(details["release"] is False and details["eligibleForReview"]==ref["eligibleForReview"],
             "Lệch tổng kết")
    for k,v in ref["tables"].items():
        qa.check(k.isidentifier() and k.isascii() and runtime.pin(folder/(k+".csv"))==v["sha256"],"Lệch "+k)
    for k in PUBLIC:
        qa.check(runtime.pin(expected/(k+".csv"))==ref["tables"][k]["sha256"],"Khác bảng bàn giao "+k)


def run(root,out,check=False):
    root,out = root.resolve(),out.resolve()
    qa.check(out.is_relative_to((runtime.ROOT/".cache").resolve()) and not out.exists(),
             "Cần thư mục mới trong .cache")
    data_integrity(root)
    history = receipts.receipts(root)
    main,other,codes = receipts.collect(root)
    review,answers,sample = receipts.review(root)
    decisions = receipts.edges(root)
    rows,q13 = tables.experiments(root,main,other,review,sample,decisions,history,receipts.runs)
    archives = {"r11":isolated.isolate.ARCHIVE,"extra":ARCHIVE,"testInputs":isolated.isolate.SUITE}
    for key in ("clock","windows","review","edge_review","integrity","isolate","tables","receipts","plot","audit","report"):
        path = "scripts/core2/transfer_"+key+".py"
        codes[path] = runtime.pin(runtime.ROOT/path)
    for key,stamp in isolated.EXTRA.items():
        qa.check(codes.setdefault(key,stamp)==stamp,"Không khớp mã cục bộ")
    proof = dict(protocol="EXT 1.0",release=False,production="Core 1.0",researchChampion=None,sourceSHA=codes,
                 inputs=archives,detector=main["X03"][1]["detector"],observations=receipts.DETECTIONS,
                 historical=dict(results=HISTORY,audit=tables.Q13,tables=q13),
                 videos=dict(sourceA=receipts.factors.VIDEO,sourceB=receipts.VIDEO2,clock=receipts.CLOCK,
                             decisions=answers,review=receipts.READINGS,review2=receipts.EDGE_MARKS,
                             sample=receipts.SAMPLE,d8=receipts.EDGE_RESULTS),
                 sessions={k:v[0] for k,v in {**main,**other}.items()},
                 integrity=dict(proof=receipts.factors.PROOF,dataset=main["X03"][1]["archive"]),
                 eligibleForReview=summary(main,other,rows)["eligibleForReview"])
    qa.check(set(rows)==set(PUBLIC),"Thiếu dữ liệu khi chốt báo cáo")
    proof["policies"] = {name: runtime.pin(qa.REPORT/name) for name in (
        "EXTERNAL_PROTOCOL.md","EXTERNAL_DIAGNOSTICS.md","EXTERNAL_K20_PROTOCOL.md","EXTERNAL_VIDEO_PROTOCOL.md",
        "EXTERNAL_MULTIVIEW_PROTOCOL.md","EXTERNAL_TRACKEVAL_PROTOCOL.md","EXTERNAL_GAPS_PROTOCOL.md",
        "EXTERNAL_VIDEO_EDGES.md","EXTERNAL_HALL_PROTOCOL.md","EXTERNAL_BRIDGE_PROTOCOL.md",
        "EXTERNAL_HANDOVER_PROTOCOL.md")}
    out.mkdir(parents=True,exist_ok=False)
    proof["tables"] = {k:tables.write(out/(k+".csv"),v) for k,v in rows.items()}
    proof["summary"] = runtime.write(out/"summary.json",summary(main,other,rows))
    with (out/EVIDENCE).open("x",encoding="utf-8",newline="\n") as f:
        json.dump(proof,f,ensure_ascii=False,sort_keys=True,indent=2)
        f.write("\n")
    if check:
        verify(out,qa.REPORT)
    print("Đã đối chiếu",len(history),"biên nhận,",len(codes),"phụ thuộc và",len(rows),"bảng")
    print("Qua mọi tiêu chí ngoài miền",proof["eligibleForReview"])
    print(runtime.pin(out/EVIDENCE))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    parser.add_argument("--check",action="store_true")
    run(**vars(parser.parse_args()))
