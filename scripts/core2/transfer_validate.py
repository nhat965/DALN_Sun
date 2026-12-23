"""Đối chiếu các bảng X01–03, D1–27 bằng Python chuẩn. Không cần quyền đọc ảnh."""
import argparse
import csv
from datetime import datetime
from hashlib import sha256
from io import StringIO
from pathlib import Path
import re

from . import runtime,transfer_audit as original,transfer_visibility_report as vis
from . import transfer_stress_report as stress,transfer_window_report as windows
from . import transfer_mechanism_report as mech,transfer_id_report as identity,transfer_chain_report as chain

VIS_PIN = "1dfb984eabbbfec2c0dbf0729e54447c65c72a8f10e39cbd7d7cf5d6e3fc8f89"
INDEX = "EXTERNAL_EXPERIMENT_INDEX.csv"
EVIDENCE = (("EXTERNAL_EVIDENCE.json",identity.BASE),(vis.SEAL,VIS_PIN),
            (stress.EVIDENCE,windows.PARENT),(windows.EVIDENCE,mech.PARENT),
            (mech.EVIDENCE,identity.PARENT),(identity.EVIDENCE,chain.PARENT))
check = original.check


def job(name,r,source,stamp,failed):
    a,b = [datetime.fromisoformat(r[k]) for k in ("start","stop")]
    check(a.tzinfo and b.tzinfo and b>a and abs((b-a).total_seconds()-float(r["seconds"]))<.001
          and re.fullmatch("[a-f0-9]{40}",r["commit"]) and
          re.fullmatch("[a-f0-9]{64}",r["log"].lower()) and
          bool(r["exit"])==failed and r["command"].split()[-1].endswith("/"+name),"Sai biên nhận "+name)
    if failed:
        check(not stamp,"Gán điểm cho lượt lỗi")
    else:
        check(stamp.keys()>=set(("config","seal")) and ("metrics" in stamp or name.startswith("EXT-D17-pre-"))
              and all(re.fullmatch("[a-f0-9]{64}",v) for v in stamp.values()),"Thiếu băm đầu ra")
    return dict(run=name,start=r["start"],stop=r["stop"],seconds=r["seconds"],commit=r["commit"],
                exit=r["exit"],command=r["command"],logSHA=r["log"].lower(),
                receiptSHA=r.get("receipt",""),imageRetries=r.get("retries",""),timingSHA=r.get("timing",""),
                peakProcessBytes=r.get("peakProcessBytes",""),peakAllocatedGPUBytes=r.get("peakAllocatedGPUBytes",""),
                configSHA=stamp.get("config",""),sealSHA=stamp.get("seal",""),metricsSHA=stamp.get("metrics",""),
                evidence=source,status="loại do lỗi" if failed else "khóa mẫu" if "metrics" not in stamp else
                "đối chứng có nhãn" if name[:-1] in {"EXT-D23","EXT-D25","EXT-D27"} else "đã kiểm")


def records(sources):
    result = {}
    for filename,meta in sources.items():
        if filename=="EXTERNAL_EVIDENCE.json":
            continue
        check(meta["release"] is False,"Quyết định vận hành không đúng")
        for table,failed in (("jobs",False),("excluded",True)):
            for name,r in meta.get(table,{}).items():
                check(name not in result,"Lặp biên nhận")
                stamps = {} if failed else (meta["stamps"] if filename==vis.SEAL else meta["sessions"][name[:-1]])
                result[name] = job(name,r,filename,stamps,failed)
    return sorted(result.values(),key=lambda r:(datetime.fromisoformat(r["start"]),r["run"]))


def index_bytes(items):
    data = StringIO(newline="")
    writer = csv.DictWriter(data,fieldnames=list(items[0]),lineterminator="\n")
    writer.writeheader()
    writer.writerows(items)
    return data.getvalue().encode("utf8")


def validate(folder,final_pin,*,export=None):
    original.audit(folder,identity.BASE)
    vis.verify(folder,folder,VIS_PIN)
    stress.verify(folder,windows.PARENT)
    windows.verify(folder,mech.PARENT)
    mech.verify(folder,identity.PARENT)
    identity.verify(folder,chain.PARENT)
    files = list(EVIDENCE)
    if final_pin:
        chain.verify(folder,final_pin)
        files.append((chain.EVIDENCE,final_pin))
    sources = {k:runtime.verify(folder/k,v) for k,v in files}
    base = sources[vis.SEAL]
    check(base["policy"]==runtime.pin(folder/vis.vis.POLICY.name),"Thay giao thức D13")
    names,counts = set(),0
    for k,meta in sources.items():
        for name,entry in meta["tables"].items():
            check(name not in names and name.isidentifier() and name.isascii(),"Trùng tên hoặc sai bảng")
            names.add(name)
            text = original.read(folder/(name+".csv"),entry["sha256"])
            rows = list(csv.reader(StringIO(text,newline="")))
            check(len(rows)==1+entry["rows"] and len(set(rows[0]))==len(rows[0]) and
                  all(len(row)==len(rows[0]) for row in rows),"Lệch dòng hoặc cột "+name)
            counts += entry["rows"]
    items = records(sources)
    check(len(items)==32+2*bool(final_pin) and {i["run"] for i in items if i["exit"]}=={"EXT-D15a","EXT-D15b"},
          "Thiếu lượt D13 trở đi")
    payload = index_bytes(items)
    if export is not None:
        check(export.resolve().is_relative_to((runtime.ROOT/".cache").resolve()) and export.name==INDEX,
              "Chỉ tạo bảng mới trong thư mục tạm")
        export.parent.mkdir(exist_ok=True,parents=True)
        with export.open("xb") as f:
            f.write(payload)
    else:
        check((folder/INDEX).read_bytes()==payload,"Lệch chỉ mục thí nghiệm")
    print("Đã kiểm",len(names),"bảng,",counts,"dòng và",len(items),"biên nhận bổ sung.")
    print("SHA-256 chỉ mục",sha256(payload).hexdigest())
    return len(names),counts


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("folder",type=Path)
    p.add_argument("--chain",help="SHA-256 của EXT_CHAIN_EVIDENCE.json để đối chiếu cả D27")
    p.add_argument("--export",type=Path,help="Xuất chỉ mục mới trong cache thay cho đọc chỉ mục đã chốt")
    args = p.parse_args()
    validate(args.folder,args.chain,export=args.export)
