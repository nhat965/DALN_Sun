"""Bảng tái lập D21–D25, tách thử mất nguồn và phép có dùng nhãn."""
import argparse
from fractions import Fraction
from math import isclose
from pathlib import Path
import sys

from . import runtime,transfer_check as qa,transfer_window_report as windows
from . import transfer_expiry as expiry, transfer_mot17 as mot17, transfer_label_oracle as oracle
from . import transfer_partial_loss as partial,transfer_footpoint as foot

PARENT = "86440a723c2e0da9524a64ebc04de3820d95b42f02a9cae910eaeebd0231665a"
EVIDENCE = "EXT_MECHANISM_EVIDENCE.json"
POLICIES = (expiry.POLICY,partial.POLICY)
JOBS = {"EXT-D21":("expiry",0),"EXT-D22":("mot17",0),"EXT-D23":("label_oracle",0),
        "EXT-D24":("partial_loss",1),"EXT-D25":("footpoint",1)}
NAMES = ("RETAIL_EXPIRY","EXPIRY_SENSITIVITY","MOT17_ACTIVE","WILD_LABEL_ORACLE",
         "RETAIL_PARTIAL_LOSS","CAVIAR_PARTIAL_LOSS","PARTIAL_SENSITIVITY","WILD_FOOTPOINT_ORACLE")
CASES = ("clean",*expiry.OFFSETS)
tables,stress,gap,number = windows.tables,windows.stress,windows.gap,windows.number


def expirations(cfg,seal,stats):
    qa.check(cfg["parent"]==expiry.D18 and cfg["offsets"]==expiry.OFFSETS and cfg["votes"]==gap.VOTES,
             "Đổi D18")
    rows = []
    for key in expiry.CLIPS:
        item = seal["diagnostics"][key]
        b = item["memory"]
        for name,offset in expiry.OFFSETS.items():
            qa.check(item["synthetic"][name]==dict(removedAt=[b+1] if offset==1 else [],same=offset<=0),
                     "Sai đối chứng tổng hợp")
        for test in CASES:
            diag = item["cases"][test]
            meta = tables.fields(diag,("ticks","kept","detector","hiddenBoxes","hiddenFrames","n","baseline"))
            meta["baseline"] = meta["baseline"] or ""
            for arm in gap.ARMS:
                rows.append(dict(session=key,scenario=test,arm=arm,mode=tables.MODES[arm],rate=item["rate"],
                                 memory=b,**meta,**diag["localEdges"],**stats["scores"][key][test][arm]))
    return rows,windows.sensitivity(rows,"MP4",CASES)


def streets(cfg,seal,stats):
    qa.check(cfg["history"]==mot17.HISTORY and cfg["trackeval"]==mot17.te.SOURCE and
             cfg["fixture"]==mot17.te.FIXTURE and set(stats["scores"])==set(mot17.HISTORY),"Sai MOT17")
    data = []
    for k,items in stats["scores"].items():
        old = runtime.verify(runtime.ROOT/("reports/generated/"+k+"-score.json"),mot17.HISTORY[k])
        diag = seal["diagnostics"][k]
        qa.check(set(items)==set(seal["predictions"][k])==set(mot17.ARMS) and
                 diag["outputs"]==old["outputs"] and diag["prediction"]==old["predictionSha256"] and
                 diag["source"]==old["sourceManifestSha256"] and
                 all(old["results"]["active"][f]==v for f,v in items["prior"].items()),
                 "Sai băm ACTIVE")
        for a in mot17.ARMS:
            data.append(dict(session=diag["sequence"],arm=a,mode=tables.MODES[a],
                             ticks=diag["diagnostics"]["ticks"],observed=diag["diagnostics"]["kept"],
                             people=old["reference"]["markedPersonIds"],
                             zeroVisibility=old["reference"]["markedPersonZeroVisibilityRows"],**items[a]))
    return data


def reference(root,inputs,meta):
    base,part,pin,_ = gap.factors.BASE["wild"]
    source = runtime.verify(root/base/"seal.json",pin)
    for key in ("EXT-D23","EXT-D25"):
        cfg,seal,stats = inputs[key]
        qa.check(all(z["oracle"] is True and z["eligible"] is False for z in (cfg,seal,stats)) and
                 cfg["views"]==oracle.D20 and cfg["parent"]==pin,"Phép có nhãn phải tách khỏi mô hình")
        before = seal
        if key=="EXT-D23":
            for s in "ab":
                before = runtime.verify(root/(key+s)/"before_labels.json",seal["before"])
                qa.check(meta["jobs"][key+s]["beforeLabels"]==seal["before"] and
                         before["policy"]==seal["policy"],"Đổi dự đoán trước nhãn")
        qa.check(before["predictions"]==source["predictions"][part] and
                 before["diagnostics"]==source["diagnostics"][part],"Lệch X03")
    _,seal,stats = inputs["EXT-D23"]
    rows = []
    for rule,arms in stats["scores"].items():
        for name,m in arms.items():
            d = seal["diagnostics"][rule][name]
            rows.append(dict(rule=rule,arm=name,oracle=1,eligible=0,**d,
                             **tables.fields(m,(*tables.CORE,*tables.SPATIAL,"ceilingAtFixedMatches")),
                             **{"duel_"+kind+"_"+k:v for kind,q in m["vsDuel"].items() for k,v in q.items()}))
    return rows,[dict(r,oracle=1,modelEligible=0) for r in inputs["EXT-D25"][2]["errors"]]


def check_expiry(rows,delta):
    index = stress.index_by(rows,"session","scenario","arm")
    qa.check(set(index)=={(s,k,a) for s in expiry.CLIPS for k in CASES for a in gap.ARMS},"Thiếu D21")
    for (s,k,a),r in index.items():
        windows.check_visual(r,index[s,k,"duel"])
        b,n,l,u,h,q,w,f = number(r,"memory n left right shared bridged windows hiddenFrames")
        hz = Fraction(r["rate"])
        qa.check(b==max(1,int(float(hz)/30*30)) and n==(0 if k=="clean" else b+expiry.OFFSETS[k]) and
                 w==(0 if k=="clean" else 16) and f==n*w and h<=min(l,u) and q<=min(w,h) and
                 (k!="above" or h==0) and r["baseline"]==("clean" if k=="clean" else
                 "loss1000" if n==gap.anchor.nearest(hz) else ""),"Sai điều kiện hết hạn")
        qa.check(all(r[z]==index[s,k,"duel"][z] for z in ("memory","n","left","right","shared","bridged")),
                 "Thay hộp giữa các nhánh")
    expected = windows.sensitivity(rows,"MP4",CASES)
    qa.check(delta==[{k:str(v) for k,v in r.items()} for r in expected],"Sai thống kê D21")


def check_street(rows):
    scenes = {"MOT17-04-DPM":(1050,16880,47557,83,241),"MOT17-11-DPM":(900,6358,9436,75,1092)}
    index = stress.index_by(rows,"session","arm")
    qa.check(set(index)=={(s,a) for s in scenes for a in mot17.ARMS},"Thiếu MOT17")
    for (s,a),r in index.items():
        qa.check(tuple(number(r,"ticks observed referenceObservations people zeroVisibility"))==scenes[s],
                 "Sai số liệu MOT17")
        n,m,k,t,p,q,i = number(r,"referenceObservations retainedPredictedObservations suppressedPredictedObservations CLR_TP CLR_FP CLR_FN IDSW")
        qa.check(n==t+q and m==t+p and m+k==int(r["observed"]) and
                 all(r[z]==index[s,"prior"][z] for z in ("retainedPredictedObservations","CLR_TP","CLR_FP","CLR_FN"))
                 and all(0<=float(r[z])<=1 for z in ("HOTA","DetA","AssA","IDF1","IDP","IDR")) and
                 isclose(float(r["MOTA"]),1-(p+q+i)/n,abs_tol=1e-12) and
                 isclose((n+m)*float(r["IDF1"]),2*n*float(r["IDR"]),abs_tol=1e-10) and
                 isclose(n*float(r["IDR"]),m*float(r["IDP"]),abs_tol=1e-10),"Sai chỉ số TrackEval")


def check_oracle(rows):
    index = stress.index_by(rows,"rule","arm")
    qa.check(set(index)=={(r,a) for r in ("full","stable") for a in oracle.ARMS},"Thiếu nhánh oracle")
    for (rule,arm),r in index.items():
        n,c,g,m,s,t = number(r,"sources covered groups mixed split tp")
        stress.check_spatial(dict(r,observed=n,projected=n))
        stress.check_pairs(r,index[rule,"duel"],"duel",("switches","changesAfterGap"))
        qa.check(r["oracle"]=="1" and r["eligible"]=="0" and n==(19979 if rule=="full" else 15822)
                 and c==int(index[rule,"duel"]["covered"]) and g==int(r["predicted"])<=n
                 and int(r["reference"])==9518 and m<=g and s<=c and
                 isclose(float(r["ceilingAtFixedMatches"]),2*t/(9518+g)) and
                 float(r["idf1"])<=float(r["ceilingAtFixedMatches"])+1e-12,"Sai đối chứng nhãn")
        if arm.startswith("reference"):
            qa.check(c==g and m==s==0,"Nhóm tham chiếu lẫn hoặc tách")
        if arm=="referenceCenters":
            qa.check(t==c and int(r["fp"])==0,"Sai tâm nhãn")


def check_axes(rows):
    index = stress.index_by(rows,"camera","rule","axis")
    qa.check(set(index)=={(str(c),r,a) for c in range(1,8) for r in ("full","stable") for a in foot.AXES},
             "Thiếu xử lý từng trục")
    for (c,rule,a),r in index.items():
        base = index[c,rule,"original"]
        n,f,k,v,h,u,b,w,e,x,y = number(r,"foot cropped eligible valid common within50 better worse equal entered left")
        qa.check(r["oracle"]=="1" and r["modelEligible"]=="0" and n==f+k and n>=k and k>=v>=h>=u and
                 all(r[z]==base[z] for z in ("foot","cropped","eligible","common")) and
                 b+w+e==h and x<=b and y<=w and u==int(base["within50"])+x-y and
                 (a!="original" or b==w==0 and k==v) and
                 ((h and isclose(float(r["share"]),u/h) and 0<=float(r["p50"])<=float(r["p90"])) or
                 (not h and not any(r[z] for z in ("share","p50","p90")))),"Sai mẫu số phép chiếu")

def check_partial(visual,xml):
    for rows in (visual,xml):
        index = stress.index_by(rows,"session","scenario","arm")
        for (s,k,a),r in index.items():
            window_count = 16 if s in expiry.CLIPS else 2
            width,n,h,c = number(r,"width memory hiddenFrames affected")
            qa.check(width==(640 if s in expiry.CLIPS else 384) and c<=h and h==(0 if k=="clean" else
                     window_count*(n+1)) and n==int(index[s,"clean",a]["memory"]),"Sai số khung bị che")
            qa.check(sum(int(index[s,z,a]["hiddenBoxes"]) for z in ("left","right"))==
                     int(index[s,"whole",a]["hiddenBoxes"]),"Lệch hai nửa ảnh")


def check_tables(data):
    expiry_rows,delta,street,diag,visual,xml,comparison,axes = (data[k] for k in NAMES)
    check_expiry(expiry_rows,delta)
    check_street(street)
    check_oracle(diag)
    windows.check_video(visual,xml,comparison,partial.CASES)
    check_partial(visual,xml)
    check_axes(axes)
    boundary = stress.index_by(expiry_rows,"session","scenario","arm")
    for r in visual:
        if r["scenario"] in ("clean","whole"):
            v = boundary[r["session"],"clean" if r["scenario"]=="clean" else "above",r["arm"]]
            qa.check(all(r[k]==v[k] for k in (*windows.VISUAL,"ticks","hiddenBoxes","hiddenFrames","kept")),
                     "Khác phép ngắt D21")
    return sum(map(len,data.values()))


def verify(folder,pin):
    meta,data = windows.verified(folder,pin,sys.modules[__name__])
    parent = runtime.verify(folder/windows.EVIDENCE,PARENT)
    qa.check(meta["sessions"]["EXT-D21"]["metrics"]==partial.D21 and
             all(parent["sourceSHA"].get(k,v)==v for k,v in meta["sourceSHA"].items()),"Sai lịch sử")
    source = windows.load_csv(folder,parent)
    feet = stress.index_by(source["WILD_RESIDUALS"],"camera","rule","point")
    qa.check(all(r["foot"]==feet[r["camera"],r["rule"],"foot"]["projected"]
                 for r in data["WILD_FOOTPOINT_ORACLE"]),"Thay tập điểm chân")
    n = check_tables(data)
    print("Đã xác minh",n,"dòng D21–D25")
    return n


def run(root,out):
    meta,inputs = windows.side_data(root,JOBS,POLICIES)
    meta["collector"] = runtime.pin(Path(windows.__file__))
    parent = runtime.verify(qa.REPORT/windows.EVIDENCE,PARENT)
    qa.check(parent["sessions"]["EXT-D18"]["metrics"]==expiry.D18 and
             parent["sessions"]["EXT-D20"]["metrics"]==oracle.D20 and
             meta["sessions"]["EXT-D21"]["metrics"]==partial.D21 and
             all(parent["sourceSHA"].get(k,v)==v for k,v in meta["sourceSHA"].items()),"Đổi mã hoặc nguồn")
    cfg,seal,stats = inputs["EXT-D24"]
    qa.check(cfg["parent"]==expiry.D18 and cfg["expiry"]==partial.D21 and cfg["votes"]==gap.VOTES and
             cfg["cases"]==list(partial.CASES),"Đổi lịch D24")
    _,_,p18,s18 = qa.pair(root,"EXT-D18a","EXT-D18b",expiry.D18)
    for clip,r in stats["sessions"].items():
        qa.check(r["cases"]["clean"]==s18["sessions"][clip]["cases"]["clean"] and
                 seal["predictions"][clip]["clean"]==p18["predictions"][clip]["clean"],"Thay đối chứng")
        if clip in expiry.CLIPS:
            qa.check(seal["predictions"][clip]["whole"]==inputs["EXT-D21"][1]["predictions"][clip]["above"],
                     "Đổi nguồn D21")
    oracle_rows,axes = reference(root,inputs,meta)
    content = (*expirations(*inputs["EXT-D21"]),streets(*inputs["EXT-D22"]),oracle_rows,
               *windows.video_tables(seal,stats,partial.CASES),axes)
    windows.write_tables(out,sys.modules[__name__],meta,content)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path,nargs="?")
    parser.add_argument("--verify")
    args = parser.parse_args()
    verify(args.root,args.verify) if args.verify else run(args.root,args.out)
