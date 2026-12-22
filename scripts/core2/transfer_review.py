"""EXT-D2. Soát các liên kết gán ID bất đồng trên video cửa hàng có sẵn."""
import argparse
from collections import Counter
from fractions import Fraction
from pathlib import Path

from . import runtime, transfer_video as video
from packages.core2 import edits

OBS = "3b2aeadcb42570e8a2de20475509f2a9b534f10fe347ecef3552fe5a84cb0398"
ORIGINAL = "59fdf3bdec585bed519033ff19383b344c5d44e1014cd202d96f76399c90f361"
cv, np = video.capture.cap.cv, video.capture.cap.np


def edges(frames):
    return edits.index([[dict(id=p[0]) for p in row] for row in frames])


def compare(pred, local, hz):
    """So thứ tự trong cùng khung, không so chuỗi tên do đánh số lại."""
    stat = Counter(observed=0, adjacent=0, gap=0, adjacentChanges=0, gapChanges=0)
    previous, length = {}, Counter()
    for t,(frame,ref) in enumerate(zip(pred,local,strict=True)):
        for p,q in zip(frame,ref,strict=True):
            if p[1:] != q[1:]:
                raise ValueError("Hộp bị đổi")
            stat["observed"] += 1
            length[p[0]] += 1
            if q[0] in previous:
                u, old = previous[q[0]]
                kind = "adjacent" if t-u == 1 else "gap"
                stat[kind] += 1
                if old != p[0]:
                    stat[kind+"Changes"] += 1
            previous[q[0]] = t, p[0]
    return dict(stat, issued=len(length), observedUnderSecond=sum(n < hz for n in length.values()))


def selections(key, links, limit=12):
    return sorted(links, key=lambda z:runtime.digest([22012,key,z]))[:limit]


def window(t, u, n):
    if not 0 <= t < u < n:
        raise ValueError("Sai khung")
    if u-t < 4:
        times = [t-5,t-2,t,u,u+2,u+5]
    else:
        times = [t-4,t,round((2*t+u)/3),round((t+2*u)/3),u,u+4]
    return [max(0,min(n-1,v)) for v in times]


def panel(frames, boxes, interval, case, length):
    """Chỉ xem chuyển động với ảnh giảm chi tiết. Che phần đầu của hộp quan sát."""
    (t,i),(u,j) = interval
    a, b = boxes[t][i][1:5], boxes[u][j][1:5]
    x0, y0 = min(a[0],b[0]), min(a[1],b[1])
    x1, y1 = max(a[2],b[2]), max(a[3],b[3])
    side = min(360, max(85, round(max(x1-x0,y1-y0)*1.38)))
    x = max(0,min(640-side,round((x0+x1-side)/2)))
    y = max(0,min(360-side,round((y0+y1-side)/2)))
    if x1-x0 > side:
        x, y, width, height = 0,0,640,360
    else:
        width, height = side, side
    columns = []
    for v in window(t,u,length):
        crop = frames[v][y:y+height,x:x+width]
        size = 181
        img = cv.resize(crop,(size,size))
        if v in (t,u):
            box = a if v == t else b
            corners = [(round((cx-x)*size/width),round((cy-y)*size/height))
                       for cx,cy in (box[:2],box[2:])]
            cv.rectangle(img,*corners,(40,235,250),2)
        cv.rectangle(img,(0,0),(71,17),(20,20,20),-1)
        cv.putText(img,f"{case:02d} {v}",(3,13),cv.FONT_HERSHEY_SIMPLEX,.35,(245,245,245),1,cv.LINE_AA)
        columns.append(cv.copyMakeBorder(img,1,2,1,2,cv.BORDER_CONSTANT,value=(5,5,5)))
    return np.hstack(columns)


def strips(path, selected, raw, out, offset):
    n = len(raw)
    wanted = {v for (t,_),(u,_) in selected for v in window(t,u,n)}
    frames = {}
    count = 0
    for tick, full in enumerate(video.capture.cap.video(path)):
        count += 1
        if tick not in wanted:
            continue
        low = cv.resize(full,(224,126),interpolation=cv.INTER_AREA)
        image = cv.resize(cv.GaussianBlur(low,(5,5),.9),(640,360))
        for _,x,y,r,b,*_ in raw[tick]:
            l,top = max(0,int(x)),max(0,int(y))
            right,bottom = min(640,round(r)),min(360,round(y+(b-y)*.27))
            if l < right and top < bottom:
                cut = image[top:bottom,l:right]
                cut[:] = cv.resize(cv.resize(cut,(2,2),interpolation=cv.INTER_AREA), (right-l,bottom-top))
        frames[tick] = image
    if count != n or set(frames) != wanted:
        raise ValueError("Mất hình trong phiên xem lại")
    pages = {}
    for start in range(0,len(selected),6):
        img = np.vstack([panel(frames,raw,item,offset+1+k,n)
                         for k,item in enumerate(selected[start:start+6],start)])
        ok, encoded = cv.imencode(".png",img)
        if not ok:
            raise ValueError("Không tạo được dải ảnh")
        file = out / f"review-{offset+start+1:02d}.png"
        with file.open("xb") as f:
            f.write(encoded.tobytes())
        pages[file.name] = runtime.pin(file)
    return pages


def run(root,out,render):
    out.mkdir(exist_ok=False,parents=True)
    cv.setNumThreads(1)
    video.capture.cap.torch.set_num_threads(1)
    origin = runtime.verify(root/"X01a/seal.json",ORIGINAL)
    index = runtime.verify(root/"X00a/seal.json",OBS)["entries"]
    if origin["source"] != OBS:
        raise ValueError("Sai nguồn của X01a")
    evidence, blind, papers = {}, {}, {}
    for k in "1234":
        key = "retail-"+k
        meta = index[key]
        path = video.capture.retail.folder / f"retail {k}.mp4"
        if runtime.pin(path) != meta["input"] or meta["clock"] != video.capture.retail.probe(path):
            raise ValueError("Đổi tệp hoặc FPS")
        boxes = video.detections(root/"X00a", {key:path}, index, key)
        pred, _, _ = video.single(key, boxes, meta)
        video.scoring.verify(pred,origin["predictions"][key])
        hz = Fraction(meta["rate"])
        local = pred["prior"]
        old = edges(pred["duel"])
        links = {m:edges(s) for m,s in pred.items()}
        stats = {m:dict(compare(p,local,hz), removed=len(old-links[m]), added=len(links[m]-old))
                 for m,p in pred.items()}
        if k == "2":
            idx = [next(j for j,p in enumerate(row) if p[0] == "5") for row in [local[t] for t in (320,325,329)]]
            for m,p in pred.items():
                ids = [p[t][j][0] for t,j in zip((320,325,329),idx,strict=True)]
                stats[m]["sameAt320_325_329"] = [ids[0]==ids[1],ids[1]==ids[2],ids[0]==ids[2]]
        diff = old ^ links["K14R"]
        selected = selections(key,diff)
        offset = len(blind)
        for i, z in enumerate(selected,offset+1):
            blind[f"{i:02d}"] = dict(video=key,edge=z,linkedBy="duel" if z in old else "K14R")
        if render:
            papers.update(strips(path,selected,local,out,offset))
        evidence[key] = dict(stats=stats,disagreements=len(diff),reviewed=len(selected))
        print(key,"khác",len(diff),"mẫu",len(selected),flush=True)
    pin = runtime.write(out/"directions.json",blind)
    print(runtime.write(out/"seal.json",dict(policy=runtime.pin(runtime.ROOT/
          "reports/research/core2_20261222/EXTERNAL_DIAGNOSTICS.md"), driver=runtime.pin(Path(__file__)),
          measurements=evidence, answers=pin, pages=papers, parent=ORIGINAL, seed=22012, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("root",type=Path)
    p.add_argument("out",type=Path)
    p.add_argument("--render",action="store_true")
    run(**vars(p.parse_args()))
