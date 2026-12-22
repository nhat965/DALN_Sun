"""Tạo chỉ mục CSV theo ID chạy. Giữ dữ liệu chi tiết và ảnh trong cache."""
import argparse
import csv
from collections import defaultdict
from datetime import datetime
from pathlib import Path
import re

from scripts.export_overnight_evidence import COLUMNS, digest

FIELDS = ("id","start","head_at_start","seconds","exit","decision","rows","scope","measure",
          "min","max","unit","evidence","sha256","seal","driverSha256","codeZipSha256")


def decision(name,code):
    if code not in ("","0"):
        return "lỗi đã lưu"
    if not code:
        return "chưa có mã thoát"
    if name.startswith(("QA-","baseline")):
        return "kiểm tra đạt"
    if name in ("B00","B01","B02"):
        return "giữ mốc"
    if name.startswith("S"):
        return "đo độ bền"
    if name.startswith("V"):
        return "trực quan hóa"
    if name.startswith(("D","P")) or name=="T37":
        return "chẩn đoán"
    if name in ("T48","T48b","T50"):
        return "sửa lỗi ngoại tuyến, giữ Core"
    if name.startswith("M"):
        if name in ("M02","M03","M04","M06","M09","M13","M14","M15","M22","M24"):
            return "loại phương án"
        return "chỉ kiểm bản đồ"
    return "không thay mốc"


def bounds(rows):
    # Khoảng mô tả mọi nhánh và đối chứng, không lựa chọn theo kết quả.
    for field,unit in (("switches","lần"),("disturbed","ca"),("value","")):
        valid=[r for r in rows if r["scope"]=="64am-retail_1" and r[field]!=""]
        if not valid:
            valid=[r for r in rows if r[field]!=""]
        if valid:
            first=valid[0]
            if field=="value":
                valid=[r for r in valid if r["measure"]==first["measure"] and r["unit"]==first["unit"]]
                unit=first["unit"]
            scope=first["scope"]
            values=[r[field] for r in valid if r["scope"]==scope]
            try:
                lo,hi=min(values,key=float),max(values,key=float)
            except ValueError:
                continue
            return dict(scope=scope,measure=field if field!="value" else first["measure"],
                        min=lo,max=hi,unit=unit)
    return {}


def collect(root,path):
    entries=defaultdict(list)
    with path.open(encoding="utf-8-sig",newline="") as stream:
        reader=csv.DictReader(stream)
        if tuple(reader.fieldnames or ())!=COLUMNS:
            raise ValueError("Sai cột chi tiết")
        for row in reader:
            entries[row["id"]].append(row)
    if not entries:
        raise ValueError("Thiếu dữ liệu")
    output=[]
    for name,rows in entries.items():
        first=rows[0]
        fields=("id","start","commit","seconds","exit","evidence","sha256","codeZipSha256","driverSha256")
        if any(r[k]!=first[k] for r in rows for k in fields):
            raise ValueError("Trùng ID khác nguồn")
        source=(root/first["evidence"]).resolve()
        if not source.is_relative_to(root.resolve()) or digest(source)!=first["sha256"]:
            raise ValueError("Khác dấu bằng chứng")
        stamps={r["seal"] for r in rows if r["seal"]}
        record={k:first[k] for k in fields}
        record["head_at_start"]=record.pop("commit")
        record.update(decision=decision(name,first["exit"]),rows=len(rows),
                      seal=next(iter(stamps)) if len(stamps)==1 else "",**bounds(rows))
        moment=datetime.fromisoformat(first["start"])
        if moment.tzinfo is None or any(isinstance(v,str) and re.match(r"^\s*[=+@-]",v)
                                        for k,v in record.items() if k not in ("min","max")):
            raise ValueError("Trường văn bản không hợp lệ")
        output.append(record)
    return sorted(output,key=lambda r:(datetime.fromisoformat(r["start"]),r["id"]))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("detail",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    result=collect(args.root,args.detail)
    with args.out.open("x",encoding="utf-8-sig",newline="") as stream:
        writer=csv.DictWriter(stream,fieldnames=FIELDS,lineterminator="\n")
        writer.writeheader()
        writer.writerows(result)
    print(len(result),sum(r["rows"] for r in result),digest(args.out))


if __name__=="__main__":
    main()
