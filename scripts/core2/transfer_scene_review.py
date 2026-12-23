"""D28. Bỏ trọn nhóm góc CAVIAR theo D12 trên các bảng có băm."""
import argparse
from collections import Counter
from math import isclose
from pathlib import Path

from . import runtime, transfer_audit as audit,transfer_validate as valid,transfer_window_report as windows

POLICY = "EXTERNAL_SCENE_PROTOCOL.md"
TABLE = "CAVIAR_SCENE_STRESS.csv"
PIN = "1a048455d32e7c77a8e1924164b483fa4e2a7f66ca3fa4c1d1d65bb2841f8cf5"
ARMS = ("duel","K19")
FIELDS = ("IDTP","IDFP","IDFN","IDSW","eligible","same","wrongLink","missing")
CASES = ("clean","loss500","loss1000","whole","left","right")


def partition(clips,scenes):
    members = {key:{k for k in clips if k in {key,key+"front",key+"cor"}} for key in scenes}
    audit.check(members and all(members.values()) and set.union(*members.values())==clips
                and sum(map(len,members.values()))==len(clips),"Không phân hoạch được các cảnh")
    return members


def total(rows):
    s = Counter()
    for r in rows:
        s.update({k:int(r[k]) for k in FIELDS})
    audit.check(s["eligible"]>=s["same"]+s["wrongLink"]+s["missing"] and min(s.values(),default=-1)>=0,
                "Sai cặp cửa sổ")
    return dict(s,IDF1=windows.micro(s))


def summarize(tables):
    scenes = [r for r in tables["CAVIAR_SCENES"] if r["group"]=="all"]
    names = {r["omitted"] for r in scenes}
    ref = windows.stress.index_by(tables["CAVIAR_WINDOWS"],"scenario","session","arm")
    part = windows.stress.index_by(tables["CAVIAR_PARTIAL_LOSS"],"scenario","session","arm")
    clips = {key[1] for key in ref}
    audit.check(len(clips)==11 and len(names)==8 and {key[1] for key in part}==clips,"Sai bộ CAVIAR")
    membership = partition(clips,names)
    for k in clips:
        for a in ARMS:
            audit.check(all(ref["clean",k,a][f]==part["clean",k,a][f] for f in FIELDS),
                        "Thay phép sạch D18")
    rows = []
    for case in CASES:
        src = ref if case in CASES[:3] else part
        for minus in ["-",*sorted(names)]:
            keep = sorted(clips-membership.get(minus,set()))
            d,m = [total(src[case,s,a] for s in keep) for a in ARMS]
            audit.check(d["eligible"]==m["eligible"] and d["missing"]==m["missing"] and
                        d["IDTP"]+d["IDFN"]==m["IDTP"]+m["IDFN"] and
                        d["IDTP"]+d["IDFP"]==m["IDTP"]+m["IDFP"],"Khác mẫu số")
            row = dict(scenario=case,omitted=minus,clips=len(keep),eligible=d["eligible"],missing=d["missing"],
                       reference=d["IDTP"]+d["IDFN"],predicted=d["IDTP"]+d["IDFP"],
                       duelIDF1=d["IDF1"],K19IDF1=m["IDF1"],deltaIDF1=m["IDF1"]-d["IDF1"],
                       deltaIDTP=m["IDTP"]-d["IDTP"],deltaSwitch=m["IDSW"]-d["IDSW"],
                       deltaCorrect=m["same"]-d["same"],deltaWrong=m["wrongLink"]-d["wrongLink"])
            if case=="clean":
                comp = [audit.only(tables["ID_LOSS_CONTRASTS"],session=k,parent="duel",arm="K19") for k in keep]
                for f in valid.identity.LOSSES:
                    row["saved_"+f] = sum(int(r["saved_"+f]) for r in comp)
                audit.check(sum(row["saved_"+f] for f in valid.identity.LOSSES)==row["deltaIDTP"],"Lệch D26")
                if minus!="-":
                    for a,rec in zip(ARMS,(d,m),strict=True):
                        old = audit.only(scenes,omitted=minus,arm=a)
                        audit.check(int(old["clips"])==len(keep) and int(old["IDSW"])==rec["IDSW"] and
                                    isclose(float(old["IDF1"]),rec["IDF1"],abs_tol=1e-12),"Lệch D12")
            rows.append(row)
    audit.check(len(rows)==54,"Thiếu tổ hợp")
    return rows


def run(folder,out=None):
    valid.validate(folder,PIN)
    data = {}
    for name,pin in valid.EVIDENCE:
        data.update(windows.load_csv(folder,runtime.verify(folder/name,pin)))
    rows = summarize(data)
    payload = valid.index_bytes(rows)
    if out is not None:
        audit.check(out.resolve().is_relative_to((runtime.ROOT/".cache").resolve()) and not out.exists(),
                    "Cần đích cache mới")
        out.mkdir(parents=True,exist_ok=False)
        with (out/TABLE).open("xb") as f:
            f.write(payload)
        print(runtime.write(out/"proof.json",dict(policy=runtime.pin(folder/POLICY),parent=PIN,
              report=runtime.pin(Path(__file__)),rows=len(rows),table=runtime.pin(out/TABLE),release=False)))
    else:
        audit.check(payload==(folder/TABLE).read_bytes(),"Khác bảng đã giao")
    for case in CASES:
        part = [r for r in rows if r["scenario"]==case and r["omitted"]!="-"]
        print(case,*[(round(min(r[k] for r in part),6),round(max(r[k] for r in part),6))
                     for k in ("deltaIDF1","deltaSwitch","deltaWrong","deltaIDTP")])
    print("D28",len(rows),runtime.pin((out or folder)/TABLE))


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    run(**vars(parser.parse_args()))
