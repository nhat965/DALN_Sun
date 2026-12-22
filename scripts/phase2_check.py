"""Kiểm bằng chứng đã khóa. Có thể xuất lại ba bảng CSV vào một thư mục mới."""
import argparse
import csv
from hashlib import sha256
import json
from pathlib import Path

BASE="689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670"
TRACE="52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07"
A02="4387ab8ae390077f136eb590de036c7677dc32252812f5a5cb208b86d5e81522"
A03="cf2bdd2fab7a73b665b0f3ad783b7945399cc7f6deca2a14f2a0ce542bd3818c"
PINS={
    "C01b":"68c1b5001bfd529231bbe9ba18b849ac2132b799ff1ba0ffbfdbb91dfbc02d06",
    "C02":"9c626cd5758800dce8365a1f0dc011f5bd31a0c6c202bc2fc35492bcd09c4124",
    "C03":"adddeea046d9f843d3f2cbffb032a4d85aaac4a729312f701eb6bd5e84a2b81c",
    "C04":"616b652e0bbcc06d11c782b23201217a4fedbc656b4620afb787ee894afc2a64",
    "C05":"667df33f959b59d03a1827cd9d5e9f64b12f3bc34b0a23979101a1956bb6b939",
    "C06":"160aae0df5c881343152aaf9917ef04295825db4d7f09bb4d1981e0f8cc21f5a",
}
STARTS={"A02":"09:26:36","C01b":"09:25:56","C02":"09:27:26","C03":"09:28:42",
        "C04":"09:26:05","C05":"09:27:43","C06":"09:29:32"}


def require(ok,msg):
    if not ok:
        raise ValueError(msg)


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def read(path,expected):
    require(digest(path)==expected,"Sai bằng chứng "+str(path))
    return json.loads(path.read_bytes())


def table(folder,name,items):
    fields=list(dict.fromkeys(k for row in items for k in row))
    with (folder/name).open("x",newline="",encoding="utf-8-sig") as f:
        writer=csv.DictWriter(f,fieldnames=fields,lineterminator="\n")
        writer.writeheader()
        writer.writerows(items)


def record(summary,details,stage,key,arm,mode,item,ref):
    name="T50" if mode=="covered" else mode
    status=("CHAMPION" if mode=="core" else "CONTROL") if stage=="A02" else "REJECT"
    refname="core-A" if mode=="core" else arm
    base=dict(experiment=stage,session=key,control=refname,mode=name)
    m=item["metrics"]
    require(m["known"]+m["unknown"]==m["started"]*150,"Sai mẫu số")
    delta=item.get("vsControl",item.get("vsDuel",{}))
    row=dict(**base,decision=status,base_commit="012d90c",time_vn="2026-12-22T"+STARTS[stage]+"+07:00",
             sha256=A02 if stage=="A02" else PINS[stage],
             **{("spatial_idf1" if k=="idf1" else k):v for k,v in m.items()})
    for k in ("trajectoriesUp","trajectoriesDown","excludingLargest","lostMatches","gainedMatches"):
        row[k]=delta.get(k)
    for k in ("adjacent","gap"):
        row[k+"_new"]=delta.get("introduced",{}).get(k,{}).get("introduced")
    summary.append(row)
    current=item["trajectories"]
    require(sum(r.get("switches",0) for r in current)==m["switches"],"Sai tổng đổi")
    for tr,old in zip(current,ref["trajectories"],strict=True):
        require(tr["trajectory"]==old["trajectory"],"Sai thứ tự đường")
        record=dict(base,**tr)
        for k in ("switches","changesAfterGap","other","missing","same","unpaired","starts","matches","complete"):
            record.setdefault(k,0)
        gain=old.get("switches",0)-record["switches"]
        record.update(switches_saved=gain,
                      switches_saved_without_this=ref["metrics"]["switches"]-m["switches"]-gain)
        details.append(record)


def check(root,export=None):
    read(root/"A00/baseline.json",BASE)
    source=read(root/"A01/seal.json",TRACE)
    a=read(root/"A02-audit.json",A02)
    causes=read(root/"A03-events.json",A03)
    require(a["trace"]==TRACE and a["baseline"]==BASE and causes["a02"]==A02,"Sai chuỗi")
    result,detail,cameras=[],[],[]
    for key,entry in source["index"].items():
        for name,pin in [("duel.json","duel"),("events.json","events"),("source.jsonl.gz","trace")]:
            require(digest(root/"A01"/key/name)==entry[pin],"Sai truy vết")
        sample=a["results"][key]
        for camera,c in sample["diagnosis"]["cameras"].items():
            require(c.get("toDuel",0)+c.get("negativeSupport",0)+c.get("noProjection",0)==c["local"],"Sai nguồn")
            reject=causes["results"][key]["cameras"][camera]
            cameras.append(dict(session=key,camera=camera,**c,**{"reject_"+k:v for k,v in reject.items()}))
        for mode,item in sample["arms"].items():
            ref=item if mode=="core" else sample["arms"]["duel"]
            record(result,detail,"A02",key,"duel",mode,item,ref)
    d=a["results"]["64am-retail_1"]
    require(d["arms"]["id5_gap"]["vsDuel"]["states"]["other>missing"]==104 and
            d["arms"]["covered"]["vsGap"]["states"]=={"same>missing":44,"unpaired>same":50}
            and d["diagnosis"]["stages"]["mixedBeforeSupport"]==1140,"Sai hồi quy A02")
    require(causes["results"]["64am-retail_1"]["cameras"]["3"]["base_floor"]==3923,"Sai miền chiếu")
    for stage,pin in PINS.items():
        folder=root/stage
        scores=read(folder/"metrics.json",pin)
        seals=read(folder/"seal.json",scores["seal"])["index"]
        for key,r in scores["results"].items():
            nested=stage in ("C04","C05","C06")
            for arm,items in (r if nested else {"duel":r}).items():
                original=a["results"][key]["arms"]["covered" if arm=="T50" else "duel"]
                require(items["off"]["metrics"]==original["metrics"],"Sai đối chứng")
                for mode,item in items.items():
                    if nested:
                        path=folder/key/arm/(mode+".json")
                        stamp=seals[key][arm][mode]["sha"]
                    else:
                        path=folder/key/(mode+".json")
                        stamp=seals[key]["files"][mode]
                        require(digest(folder/key/(mode+"-events.json"))==seals[key]["events"][mode],"Sai sự kiện")
                    require(digest(path)==stamp,"Sai dự đoán")
                    if mode!="off":
                        record(result,detail,stage,key,arm,mode,item,original)
    if (root/"E02.json").exists():
        recovery=read(root/"E02.json","35937fa1c7caa95931d58c4b13fa82148508f0ca05024b73cd0113790d5cb117")
        require(recovery["results"]["64am-retail_1"]["T50"]["both"]["counts"]["joint_conflict"]==6,
                "Sai mâu thuẫn liên góc")
    if export:
        export.mkdir(parents=True,exist_ok=False)
        table(export,"EXPERIMENT_RESULTS.csv",result)
        table(export,"PER_TRAJECTORY_RESULTS.csv",detail)
        for row in cameras:
            for field in sorted(set().union(*(r.keys() for r in cameras))):
                row.setdefault(field,0)
        table(export,"PER_CAMERA_RESULTS.csv",cameras)
    print("Đã kiểm",len(result),"kết quả,",len(detail),"quỹ đạo theo nhánh,",len(cameras),"camera theo phiên")


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("--export",type=Path)
    args=p.parse_args()
    check(args.root,args.export)
