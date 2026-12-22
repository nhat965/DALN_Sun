"""D01b · Đối chiếu adapter với cảnh mô phỏng từ qa_shopmap."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

from packages.shopmap.support_grid import load_support_grid
from scripts.shopmap_floor_audit import PINS,require


def cli(folder,scene,store,name,survey=None):
    path=folder/(name+".json")
    args=[sys.executable,"-B","-m","scripts.shopmap_survey_check",store,str(scene),str(path)]
    if survey:
        args.extend(["--survey",str(survey)])
    else:
        args.append("--synthetic")
    subprocess.run(args,check=True)
    return json.loads(path.read_bytes())


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("shopmap",type=Path)
    p.add_argument("out",type=Path)
    args=p.parse_args()
    folder=args.out
    folder.mkdir(exist_ok=False)
    doc=json.loads((args.root/"E01/simulation-1.json").read_bytes())
    scene=folder/"synthetic.json"
    scene.write_bytes(doc["sceneText"].encode())
    store=doc["store"]
    missing=cli(folder,scene,store,"blank")
    require(missing["scope"]==doc["session"]["scope"],"Đổi khóa mô phỏng")
    def mark(x,y):
        return dict(id=f"{x}-{y}",xy=[x,y],views=missing["camera_ids"][:2],support="observed")
    segments=[((1,1),(3,1)),((1,2),(1,4)),((2,2),(4,2)),((4,3),(4,5))]
    form=dict(scope=missing["scope"],unit="m",version="survey-v1",measurement_source="synthetic",
              tolerance_m=.05,segments=[dict(split="fit" if i<2 else "check",a=mark(*a),b=mark(*b),
              distance_m=3,error_m=.002,map_length_error=.002) for i,(a,b) in enumerate(segments)])
    for index,target in enumerate(("REVIEW_ONLY","OUTSIDE_TOLERANCE")):
        form["segments"][-1]["distance_m"]=3+.2*index
        path=folder/f"form-{index}.json"
        path.write_text(json.dumps(form,indent=2),encoding="utf-8")
        result=folder/f"result-{index}.json"
        subprocess.run([sys.executable,"-B","-m","scripts.shopmap_survey_check",store,str(scene),
                        str(result),"--survey",str(path),"--synthetic"],check=True)
        r=json.loads(result.read_bytes())
        require(r["status"]==target and abs(r["candidate_scale"]-1.5)<1e-9 and not r["release"],"Sai tỷ lệ")
    prefix="Site03/Crop/VGGT-Height/"
    name,support=prefix+"scene.json",prefix+"support.npz"
    grid=load_support_grid(args.shopmap/name,args.shopmap/support,map_sha256=PINS[name],
                           support_sha256=PINS[support],enabled=True)
    (folder/"coverage.json").write_text(json.dumps(grid.summary(),indent=2),encoding="utf8")
    dest=folder/"site03.json"
    subprocess.run([sys.executable,"-B","-m","scripts.shopmap_survey_check","site03-height",
                    str(args.shopmap/name),str(dest)],check=True)
    data=json.loads(dest.read_bytes())
    require(data["scope"]["map_version"]==PINS[name] and data["status"]=="MISSING_REFERENCE"
            and not data["scale_verified"] and not data["release"],"Mở sai bản đồ")


if __name__=="__main__":
    main()
