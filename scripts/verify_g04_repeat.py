"""Kiểm chạy lại T50 đã khóa. So nội dung dự đoán độc lập với giờ tạo dấu."""
import argparse
from datetime import datetime
from pathlib import Path

from scripts.export_overnight_evidence import digest, read, verify_files

PIN = "b6567c995901f5edabc093de3e7b65ebbe4969960b527b6fe5fdb4d3b512d16d"
SCORE = "479df8764897480a93fc19180d55edfe8278cc44e04d5896c6162a1ed2f9c2b0"


def validated(folder):
    pin = digest(folder/"seal.json")
    seal = read(folder/"seal.json")
    score = read(folder/"metrics.json")
    if score.pop("seal")!=pin or score["release"] or score["status"]!="BLOCKED":
        raise ValueError("Dấu hoặc trạng thái không hợp lệ")
    stamp = datetime.fromisoformat(seal.pop("at"))
    if stamp.tzinfo is None or seal["policy"]["release"]:
        raise ValueError("Thiếu múi giờ hoặc sai phạm vi")
    if verify_files(folder,seal)!=score["results"].keys():
        raise ValueError("Khác tập dữ liệu")
    for key,entry in seal["index"].items():
        if entry["files"].keys()!=score["results"][key].keys() or "log" not in entry:
            raise ValueError("Thiếu nhánh hoặc nhật ký")
    return seal,score


def compare(original,repeat):
    if original.resolve()==repeat.resolve():
        raise ValueError("Cần hai thư mục riêng")
    if digest(original/"seal.json")!=PIN or digest(original/"metrics.json")!=SCORE:
        raise ValueError("Khác mốc T50")
    seal,score=validated(original)
    if (seal,score)!=validated(repeat):
        raise ValueError("Khác chính sách, dữ liệu hoặc kết quả")
    return sum(len(r["files"]) for r in seal["index"].values()), len(seal["index"])


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("original",type=Path)
    parser.add_argument("repeat",type=Path)
    args=parser.parse_args()
    count,streams=compare(args.original,args.repeat)
    print(f"Khớp {count} dự đoán, {streams} nhật ký, chính sách và toàn bộ chỉ số.")
