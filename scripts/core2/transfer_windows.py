"""EXT-D4. Chọn cửa sổ trước khi xem ID. Các điểm đánh dấu chỉ lưu trong cache nội bộ."""
import argparse
from collections import Counter
from fractions import Fraction
from itertools import permutations
from pathlib import Path

from . import runtime,transfer_review as review

SPEC = runtime.ROOT/"reports/research/core2_20261222/EXTERNAL_VIDEO_PROTOCOL.md"
KEYS = tuple("retail-"+c for c in "1234")
ARMS = ("prior","duel","K01R","K14R","K19")
SHIFTS = ((0,0),(-3,0),(3,0),(0,-3),(0,3))
cv,np = review.cv,review.np


def select(key,n,hz):
    size = round(3*hz)
    sections = {}
    for i in range(6):
        start,stop = n*i//6,n*(i+1)//6
        if size < 8 or stop-start <= size:
            raise ValueError("Không đủ mốc cho ba giây")
        t = start + int(runtime.digest([22012,key,i]),16) % (stop-start-size)
        times = [t+round(j*size/8) for j in range(9)]
        if times[-1] >= stop or len(set(times)) != 9:
            raise ValueError("Đoạn vượt biên")
        sections[key+"-"+str(i+1)] = times
    return sections


def frame_panel(frame,boxes,t):
    low = cv.resize(frame,(256,144),interpolation=cv.INTER_AREA)
    image = cv.resize(cv.GaussianBlur(low,(3,3),.7),(640,360))
    for l,y,r,b,*_ in boxes:
        left,top = max(0,int(l)),max(0,int(y))
        right,bottom = min(640,round(r)),min(360,round(y+.28*(b-y)))
        if left < right and top < bottom:
            region = image[top:bottom,left:right]
            region[:] = cv.resize(cv.resize(region,(2,2),interpolation=cv.INTER_AREA),(right-left,bottom-top))
    # Trên thước ghi tọa độ khung 640 x 360 dù thu hình để xem.
    mask = image.copy()
    for x in range(0,640,40):
        cv.line(mask,(x,0),(x,359),(185,238,244) if x%80 else (0,242,255),1)
    for y in range(0,360,40):
        cv.line(mask,(0,y),(639,y),(185,238,244) if y%80 else (0,242,255),1)
    image = cv.addWeighted(image,.67,mask,.33,0)
    def stamp(text,x,y):
        for col,width in (((0,0,0),3),((245,255,230),1)):
            cv.putText(image,str(text),(x,y),cv.FONT_HERSHEY_SIMPLEX,.50,col,width,cv.LINE_AA)
    stamp(t,6,16)
    for x in range(80,640,80):
        stamp(x,x-12,16)
    for y in range(80,360,80):
        stamp(y,2,y+5)
    return cv.copyMakeBorder(cv.resize(image,(512,288)),1,2,1,2,cv.BORDER_CONSTANT,value=(12,16,22))


def inventory(root):
    index = runtime.verify(root/"X00a/seal.json",review.OBS)["entries"]
    result = {}
    for key in KEYS:
        path = review.video.capture.retail.folder/index[key]["file"]
        if runtime.pin(path) != index[key]["input"]:
            raise ValueError("Sai video")
        frames = review.video.detections(root/"X00a",{key:path},index,key)
        clips = select(key,len(frames),Fraction(index[key]["rate"]))
        result[key] = dict(path=path,frames=frames,meta=index[key],clips=clips)
    return result


def draw(root,out):
    cv.setNumThreads(1)
    out.mkdir(parents=True,exist_ok=False)
    inputs = inventory(root)
    pages,intervals = {},{}
    for key,item in inputs.items():
        intervals.update(item["clips"])
        need = {t for times in item["clips"].values() for t in times}
        panels = {}
        n = 0
        for t,frame in enumerate(review.video.capture.cap.video(item["path"])):
            n += 1
            if t in need:
                panels[t] = frame_panel(frame,item["frames"][t],t)
        if n != len(item["frames"]) or need != panels.keys():
            raise ValueError("Không đủ mốc")
        for name,times in item["clips"].items():
            page = np.vstack([np.hstack([panels[t] for t in times[i:i+3]]) for i in range(0,9,3)])
            ok,buf = cv.imencode(".png",page)
            if not ok:
                raise ValueError("Không ghi được ảnh")
            dest = out/(name+".png")
            with dest.open("xb") as f:
                f.write(buf.tobytes())
            pages[name] = runtime.pin(dest)
        print(key,len(need),flush=True)
    print(runtime.write(out/"seal.json",dict(policy=runtime.pin(SPEC),driver=runtime.pin(Path(__file__)),
                                            source=review.OBS,pages=pages,intervals=intervals,release=False)))


def checked(points):
    if (not isinstance(points,list) or len(points)>3 or
            any(len(p)!=3 or any(type(z) is not int for pair in p for z in pair)
                or any(not (0<x<640 and 0<y<360) for x,y in p) for p in points)):
        raise ValueError("Sai điểm đối chiếu")
    return points


def indices(rows,points):
    groups = [[i for i,box in enumerate(rows) if box[1]<x<box[3] and box[2]<y<box[4]] for x,y in points]
    taken = Counter(i for ids in groups for i in ids)
    out = []
    for ids in groups:
        if not ids:
            out.append("none")
        elif len(ids)>1:
            out.append("multiple")
        elif taken[ids[0]]>1:
            out.append("shared")
        else:
            out.append(ids[0])
    return out


def visible(rows,points):
    """Đẩy từng điểm riêng lẻ để kiểm tra cả tác động lên hộp lân cận."""
    base = indices(rows,points)
    robust = list(base)
    for j,(x,y) in enumerate(points):
        for u,v in SHIFTS[1:]:
            changed = points.copy()
            changed[j] = x+u,y+v
            check = indices(rows,changed)
            for i,(a,b) in enumerate(zip(base,check,strict=True)):
                if type(a) is int and a!=b:
                    robust[i] = "unstable"
    return base,robust


def examine(series,times,items):
    points = checked(items)
    times = times[::4]
    if len(times) != 3:
        raise ValueError("Cần ba mốc")
    mapped = [visible(series["duel"][t],[p[k] for p in points]) for k,t in enumerate(times)]
    results = {}
    for mode,ids in zip(("unique","stable"),zip(*mapped,strict=True),strict=True):
        detail = Counter("covered" if type(v) is int else v for frame in ids for v in frame)
        good = [j for j in range(len(points)) if all(type(frame[j]) is int for frame in ids)]
        score = {}
        held = {}
        for key in ARMS:
            paths = [tuple(series[key][t][frame[j]][0] for t,frame in zip(times,ids,strict=True)) for j in good]
            ok = held[key] = [a == b == c for a,b,c in paths]
            score[key] = dict(same=sum(ok),different=len(ok)-sum(ok),
                              rebound=sum(a == c != b for a,b,c in paths),
                              falseEnd=sum(a[0] == b[2] for a,b in permutations(paths,2)))
        for key in ARMS:
            paired = list(zip(held["duel"],held[key],strict=True))
            score[key].update(improved=sum(not a and b for a,b in paired),
                              worse=sum(a and not b for a,b in paired))
        results[mode] = dict(points=detail, marked=len(items), eligible=len(good),
                             orderedPairs=len(good)*(len(good)-1),arms=score)
    return results


def validate(seal,marks):
    if (seal["policy"] != runtime.pin(SPEC) or seal["driver"] != runtime.pin(Path(__file__))
            or seal["source"] != review.OBS or seal["release"] is not False
            or marks["scope"] != "EXT-D4" or marks["groundTruth"] is not False
            or set(marks["points"]) != set(seal["intervals"]) or len(marks["points"])!=24):
        raise ValueError("Thay giao thức hoặc mẫu")
    for sample in marks["points"].values():
        checked(sample)


def score(root,out,folder,stamp,path,digest):
    cv.setNumThreads(1)
    review.video.capture.cap.torch.set_num_threads(1)
    seal = runtime.verify(folder/"seal.json",stamp)
    marks = runtime.verify(path,digest)
    validate(seal,marks)
    if marks["panels"] != stamp or any(runtime.pin(folder/(k+".png"))!=v for k,v in seal["pages"].items()):
        raise ValueError("Khác mẫu đánh dấu")
    original = runtime.verify(root/"X01a/seal.json",review.ORIGINAL)
    inputs = inventory(root)
    result = {}
    for key,item in inputs.items():
        pred,_,_ = review.video.single(key,item["frames"],item["meta"])
        review.video.scoring.verify(pred,original["predictions"][key])
        for arm in ARMS:
            for a,b in zip(pred[arm],pred["duel"],strict=True):
                if [p[1:] for p in a]!=[p[1:] for p in b]:
                    raise ValueError("Hộp thay đổi")
        for name,times in item["clips"].items():
            if times != seal["intervals"][name]:
                raise ValueError("Đổi thời điểm")
            result[name] = examine(pred,times,marks["points"][name])
        print(key,flush=True)
    if runtime.pin(path)!=digest or runtime.pin(folder/"seal.json")!=stamp or result.keys()!=marks["points"].keys():
        raise ValueError("Thay mẫu giữa hai lần kiểm")
    print(runtime.write(out,dict(panels=stamp,marks=digest,samples=result,groundTruth=False,release=False)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    sub = parser.add_subparsers(dest="mode",required=True)
    sub.add_parser("draw")
    judge = sub.add_parser("score")
    judge.add_argument("folder",type=Path)
    judge.add_argument("stamp")
    judge.add_argument("path",type=Path)
    judge.add_argument("digest")
    args = vars(parser.parse_args())
    if args.pop("mode")=="draw":
        draw(**args)
    else:
        score(**args)
