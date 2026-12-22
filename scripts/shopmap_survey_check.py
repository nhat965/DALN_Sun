"""Chạy qua adapter ShopMap chuẩn, chỉ xuất kết quả mới."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess

from packages.shopmap.survey_check import check


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("store")
    p.add_argument("scene",type=Path)
    p.add_argument("output",type=Path)
    p.add_argument("--survey",type=Path)
    p.add_argument("--synthetic",action="store_true")
    args=p.parse_args()
    flags=["--synthetic"] if args.synthetic else []
    raw=subprocess.check_output(["node",str(Path(__file__).with_name("shopmap.mjs")),
                                 *flags,args.store,str(args.scene)])
    scene=json.loads(raw)["map"]
    data=args.survey.read_bytes() if args.survey else None
    survey=json.loads(data) if data is not None else None
    if data is not None and not isinstance(survey,dict):
        p.error("Phiếu đo phải là một đối tượng")
    result=check(scene,survey,enabled=True)
    result["survey_sha256"]=sha256(data).hexdigest() if data is not None else None
    result["camera_ids"]=[c["camera_id"] for c in scene["cameras"]]
    result["floor"]={k:scene["floor_geometry"][k] for k in ("width","depth")}
    with args.output.open("x",encoding="utf8") as f:
        json.dump(result,f,ensure_ascii=False,indent=2,allow_nan=False)
    print(result["status"],result["scope"]["map_version"])


if __name__=="__main__":
    main()
