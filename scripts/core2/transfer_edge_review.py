"""EXT-D8. Tách việc xem chuyển động, khóa sổ và mở chiều liên kết."""
from collections import Counter
from fractions import Fraction
from pathlib import Path
import argparse

from . import runtime, transfer_check as qa

SPEC = qa.REPORT/"EXTERNAL_VIDEO_EDGES.md"
NOTES = "0fab158e1600231094269346e2ce9c6f52309cf3d5291277160b809c971799ca"
KEYS = tuple("retail-"+c for c in "1234")
ARMS = ("K14R","K19")


def inventory(key,pred,links,hz,old,offset):
    base = links["duel"]
    changed = {a:base^links[a] for a in ARMS}
    union = set.union(*changed.values())
    order = sorted(union,key=lambda edge:runtime.digest([22012,key,edge]))
    selected,entries = [],[]
    qa.check(set(old)<=changed["K14R"],"Cạnh cũ không có trong D2")
    for edge in order:
        (t,i),(u,j) = edge
        qa.check(0<=t<u<len(pred["duel"]),"Cạnh thời gian không hợp lệ")
        def joined(arm):
            return pred[arm][t][i][0]==pred[arm][u][j][0]
        methods = {}
        for a,edges in changed.items():
            if edge not in edges:
                continue
            by = "duel" if edge in base else a
            qa.check(joined(by),"Cạnh không nối hai đầu")
            methods[a] = dict(linkedBy=by,different=joined("duel")!=joined(a))
        case = dict(video=key,edge=edge,methods=methods)
        if u-t>hz:
            case["longGap"] = True
        elif edge in old:
            case["prior"] = old[edge]
        else:
            selected.append(edge)
            case["index"] = offset+len(selected)
        entries.append(case)
    return entries,selected


def votes(items,marks,arm,only_different):
    tally = Counter()
    for z in items:
        p = z["methods"].get(arm)
        if not p or (only_different and not p["different"]):
            continue
        qa.check(p["linkedBy"] in ("duel",arm),"Sai nhánh")
        source = "longGap" if "longGap" in z else "prior" if "prior" in z else "index"
        tag = "?" if source=="longGap" else z["prior"] if source=="prior" else marks[z["index"]-1]
        qa.check(tag in ("S","D","?"),"Thiếu quyết định")
        tally[source] += 1
        side = "duel" if p["linkedBy"]=="duel" else "candidate"
        tally[side+tag] += 1
        tally["sameEndpoints"] += int(not p["different"])
    win = tally["candidateS"]+tally["duelD"]
    lose = tally["duelS"]+tally["candidateD"]
    unresolved = tally["candidate?"]+tally["duel?"]
    result = {s+k:tally[s+k] for s in ("duel","candidate") for k in ("S","D","?")}
    result.update({k:tally[k] for k in ("prior","longGap","index","sameEndpoints")})
    result.update(total=win+lose+unresolved)
    if only_different:
        result.update(forCandidate=win,forDuel=lose,unknown=unresolved,
                      lower=win-lose-unresolved,upper=win-lose+unresolved)
    return result


def make(root,out,render):
    from . import transfer_review as review,transfer_windows as windows
    out.mkdir(parents=True,exist_ok=False)
    review.cv.setNumThreads(1)
    review.video.capture.cap.torch.set_num_threads(1)
    pins = runtime.verify(root/"X01a/seal.json",review.ORIGINAL)
    data = runtime.verify(root/"EXT-D2a/seal.json",qa.REVIEW)
    directions = runtime.verify(root/"EXT-D2a/directions.json",data["answers"])
    prior = runtime.verify(qa.REPORT/"EXTERNAL_REVIEW.json",NOTES)
    labels = "".join(prior["reviewedBeforeDirection"])
    qa.check(prior["seal"]==qa.REVIEW and len(labels)==len(directions)==48,"Không đúng lượt soát trước")
    items,pages,count = [],{},0
    for key,v in windows.inventory(root).items():
        old = {tuple(map(tuple,r["edge"])):labels[int(k)-1] for k,r in directions.items() if r["video"]==key}
        qa.check(len(old)==12,"Thiếu mẫu D2")
        pred,_,_ = review.video.single(key,v["frames"],v["meta"])
        review.video.scoring.verify(pred,pins["predictions"][key])
        local = pred["prior"]
        links = {a:review.edges(pred[a]) for a in ("duel",*ARMS)}
        expected = data["measurements"][key]["stats"]
        for arm,edges in links.items():
            qa.check(all([p[1:] for p in a]==[p[1:] for p in b] for a,b in zip(local,pred[arm],strict=True)),
                     "Thay hộp")
            qa.check(len(edges-links["duel"])==expected[arm]["added"] and
                     len(links["duel"]-edges)==expected[arm]["removed"],"Lệch danh sách cạnh")
        batch,selected = inventory(key,pred,links,Fraction(v["meta"]["rate"]),old,count)
        if render:
            pages.update(review.strips(v["path"],selected,local,out,count))
        count += len(selected)
        items.extend(batch)
        print(key,len(batch),len(selected),flush=True)
    answers = runtime.write(out/"index.json",items)
    seal = dict(answers=answers,pages=pages,panels=count,total=len(items),parent=review.ORIGINAL,
                driver=runtime.pin(Path(__file__)),reader=runtime.pin(Path(review.__file__)),
                source=runtime.pin(Path(windows.__file__)),policy=runtime.pin(SPEC),seed=22012,release=False)
    print(runtime.write(out/"seal.json",seal))


def score(root,out,stamp,repeat,marks,digest):
    first,second = root/"EXT-D8a",root/"EXT-D8b"
    a,b = runtime.verify(first/"seal.json",stamp),runtime.verify(second/"seal.json",repeat)
    qa.check(a["driver"]==runtime.pin(Path(__file__)) and a["policy"]==runtime.pin(SPEC) and
             a["reader"]==runtime.pin(Path(__file__).with_name("transfer_review.py")) and
             a["source"]==runtime.pin(Path(__file__).with_name("transfer_windows.py")) and
             b==dict(a,pages={}) and a["pages"] and not a["release"],"Lệch hai lượt lập danh sách")
    for name,pin in a["pages"].items():
        qa.check(Path(name).name==name and runtime.pin(first/name)==pin,"Ảnh soát bị thay")
    labels = runtime.verify(marks,digest)
    chars = "".join(labels["pages"].values())
    qa.check(labels["seal"]==stamp and not labels["groundTruth"] and set(chars)<={"S","D","?"}
             and len(chars)==a["panels"] and labels["pages"].keys()==a["pages"].keys(),"Sai số mẫu")
    keys = sorted(labels["pages"],key=lambda name:int(Path(name).stem.split("-")[-1]))
    for j,name in enumerate(keys):
        start = int(Path(name).stem.split("-")[-1])
        qa.check(1<=len(labels["pages"][name])<=6 and start==1+sum(len(labels["pages"][k]) for k in keys[:j]),
                 "Thứ tự dải ảnh không đúng")
    chars = "".join(labels["pages"][k] for k in keys)
    items = runtime.verify(first/"index.json",a["answers"])
    qa.check(items==runtime.verify(second/"index.json",b["answers"]) and len(items)==a["total"]
             and [e["index"] for e in items if "index" in e]==list(range(1,a["panels"]+1)),"Lệch số cạnh")
    review = runtime.verify(root/"EXT-D2a/seal.json",qa.REVIEW)["measurements"]
    result = {}
    for key in (*KEYS,"all"):
        subset = [e for e in items if key=="all" or e["video"]==key]
        table = result[key] = {}
        for arm in ARMS:
            total = votes(subset,chars,arm,False)
            focus = votes(subset,chars,arm,True)
            if key!="all":
                expected = review[key]["stats"][arm]
                qa.check(total["total"]==expected["added"]+expected["removed"] and
                         sum(total["candidate"+t] for t in "SD?")==expected["added"],"Sai chiều cạnh")
            qa.check(focus["total"]+total["sameEndpoints"]==total["total"],"Đếm lặp cạnh")
            table[arm] = dict(disputed=total,opposite=focus)
            print(key,arm,focus["forDuel"],focus["forCandidate"],focus["unknown"],focus["lower"],focus["upper"])
    print(runtime.write(out,dict(first=stamp,repeat=repeat,marks=digest,results=result,release=False,groundTruth=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    sub = p.add_subparsers(dest="mode",required=True)
    sub.add_parser("make").add_argument("--render",action="store_true")
    judge = sub.add_parser("score")
    judge.add_argument("stamp")
    judge.add_argument("repeat")
    judge.add_argument("marks",type=Path)
    judge.add_argument("digest")
    args = vars(p.parse_args())
    (score if args.pop("mode")=="score" else make)(**args)
