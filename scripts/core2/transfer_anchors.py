"""EXT-D17. Chọn thời gian và xem hộp ẩn ID trước khi đối chiếu dự đoán."""
import argparse
from fractions import Fraction
from pathlib import Path
from string import ascii_uppercase as LETTERS
from time import perf_counter
from . import runtime, transfer_check as qa, transfer_factors as factors

POLICY = qa.REPORT/"EXTERNAL_WINDOW_PROTOCOL.md"
SEED = 22012
X01 = "59fdf3bdec585bed519033ff19383b344c5d44e1014cd202d96f76399c90f361"


def nearest(value):
    return int(Fraction(value)+Fraction(1,2))


def anchors(key, length, rate):
    n = 16 if key.startswith("retail-") else 2
    total,step = length-4, nearest(3*Fraction(rate))
    qa.check(7 <= step < total//n,"Đoạn quá ngắn")
    for i in range(n):
        begin,stop = total*i//n,total*(i+1)//n
        pos = begin+int(runtime.digest([SEED,key,i]),16)%(stop-begin-step)
        yield pos,pos+step


def ticks(t,u):
    qa.check(0 <= t and t+7 <= u,"Khoảng quan sát quá ngắn")
    return [t+nearest(Fraction(j*(u-t),7)) for j in range(8)]


def blank(key, frames, hz, duration):
    qa.check(duration in (Fraction(1,2),Fraction(1,1)),"Sai độ dài thử mất nguồn")
    n = nearest(Fraction(hz)*duration)
    disabled = set()
    for t,u in anchors(key,len(frames),hz):
        start = (t+u-n+1)//2
        qa.check(t < start and start+n <= u and n>0,"Đụng hai đầu")
        disabled.update(range(start,start+n))
    return [[] if j in disabled else r for j,r in enumerate(frames)],len(disabled)


def order(key,t,n):
    qa.check(0 <= n <= len(LETTERS),"Quá nhiều hộp")
    return sorted(range(n),key=lambda i:runtime.digest([SEED,"box",key,t,i]))


def parse(text,n,m):
    qa.check(type(text) is str and len(text)==n and 0<=n<=26 and 0<=m<=26, "Sai số nhận xét")
    known = [a for a in text if a not in "?-"]
    qa.check(len(set(known))==len(known) and set(known) <= set(LETTERS[:m]),
             "Lặp đích hoặc ký hiệu ngoài miền")
    return [LETTERS.index(k) if k not in "?-" else k for k in text]


def blur(cv,image,det):
    h,w = image.shape[:2]
    small = cv.resize(image,(256,round(256*h/w)),interpolation=cv.INTER_AREA)
    reduced = cv.resize(cv.GaussianBlur(small,(3,3),.65),(w,h))
    for x,y,r,b,_ in det:
        l,top,right,bot = max(0,int(x)),max(0,int(y)),min(w,round(r)),min(h,round(y+(b-y)*.28))
        if l < right and top < bot:
            part = reduced[top:bot,l:right]
            part[:] = cv.resize(cv.resize(part,(2,2),interpolation=cv.INTER_AREA),(right-l,bot-top))
    return reduced


def endpoint(cv,img,seq,perm,color,size):
    w,h = size
    panel = cv.resize(img,size)
    labels = []
    for a,j in enumerate(perm):
        _,x,y,r,b,_ = seq[j]
        l,t,p,q = [round(v*ratio) for v,ratio in zip((x,y,r,b),(w/img.shape[1],h/img.shape[0])*2)]
        cv.rectangle(panel,(l,t),(p,q),color,1,cv.LINE_AA)
        cx,cy = max(10,min(w-12,(l+p)//2)),max(10,min(h-12,round(t+.40*(q-t))))
        # Dời ký hiệu nếu chồng, giữ đường dẫn về vị trí ban đầu.
        for shift in (0,21,-21,42,-42,63,-63):
            yy = max(11,min(h-12,cy+shift))
            if all((cx-x0)**2+(yy-y0)**2>=400 for x0,y0,_ in labels):
                break
        if yy!=cy:
            cv.line(panel,(cx,cy),(cx,yy),color,2,cv.LINE_AA)
        labels.append((cx,yy,LETTERS[a]))
    for x,y,k in labels:
        cv.circle(panel,(x,y),10,(8,8,8),-1,cv.LINE_AA)
        cv.circle(panel,(x,y),9,color,-1,cv.LINE_AA)
        cv.putText(panel,k,(x-6,y+6),cv.FONT_HERSHEY_SIMPLEX,.50,(0,0,0),2,cv.LINE_AA)
    return panel


def strip(cap,case,raw,seq):
    cv,np = cap.cv,cap.np
    key,t,u = (case[k] for k in ("session","t","u"))
    h = 270 if key.startswith("retail-") else 360
    lo,hi = (30,230,250),(240,250,80)
    left = endpoint(cv,raw[t],seq[t],order(key,t,len(seq[t])),lo,(480,h))
    right = endpoint(cv,raw[u],seq[u],order(key,u,len(seq[u])),hi,(480,h))
    cells = []
    for i,tick in enumerate(ticks(t,u)[1:-1],1):
        im = cv.resize(raw[tick],(240,h//2),interpolation=cv.INTER_AREA)
        cv.rectangle(im,(0,0),(19,19),(9,9,9),-1)
        cv.putText(im,str(i),(4,15),cv.FONT_HERSHEY_SIMPLEX,.48,(240,240,240),1,cv.LINE_AA)
        cells.append(im)
    middle = np.vstack([np.hstack(cells[:3]),np.hstack(cells[3:])])
    header = np.full((30,1680,3),22,dtype=np.uint8)
    for x,msg,col in [(8,f"#{case['case']:02d}   f{t}   "+LETTERS[:case["left"]],lo),
                      (550,"1 > 2 > 3      4 > 5 > 6      |      3s",(215,215,215)),
                      (1208,f"f{u}   "+LETTERS[:case["right"]],hi)]:
        cv.putText(header,msg,(x,21),cv.FONT_HERSHEY_SIMPLEX,.57,col,1,cv.LINE_AA)
    return np.vstack([header,np.hstack([left,middle,right])])


def run(root,out):
    qa.check(out.resolve().is_relative_to(root.resolve()) and
             root.resolve().is_relative_to((runtime.ROOT/".cache").resolve()),"Chỉ lưu tại máy")
    engine,trace = factors.start(False)
    from . import transfer_video as video
    from scripts.g04_history_latency import peak_bytes
    cap = video.capture.cap
    start = perf_counter()
    out.mkdir(exist_ok=False,parents=True)
    def config():
        libs = (qa,trace,factors,video,video.capture,video.real,video.DEV)
        return dict(pipeline=trace.scoring.config(Path(__file__),"window",libs),policy=runtime.pin(POLICY),
                    seed=SEED,source=factors.VIDEO,release=False)
    cfg = config()
    stamp = runtime.write(out/"config.json",cfg)
    index,files = video.checked(root/"X00a",factors.VIDEO)
    cases,pages,localPins = [],{},{}
    buffer = []
    def emit():
        target = out/f"sheet-{len(pages)+1:02d}.png"
        ok,encoded = cap.cv.imencode(".png",cap.np.vstack(buffer))
        qa.check(ok,"Không tạo được hình")
        with target.open("xb") as handle:
            handle.write(encoded)
        pages[target.name] = runtime.pin(target)
        buffer.clear()
    sessions = sorted((k for k in files if k not in video.HALL.cams),key=lambda k:(not k.startswith("retail-"),k))
    for key in sessions:
        path,rate = files[key],Fraction(index[key]["rate"])
        boxes = video.detections(root/"X00a",files,index,key)
        seq,links = engine.local_tracks(boxes,rate,False)
        localPins[key] = runtime.digest([seq,links])
        pairs = list(anchors(key,len(seq),rate))
        wanted = {v for t,u in pairs for v in ticks(t,u)}
        frames = video.DEV.frames(path) if path.suffix==".mpg" else cap.video(path)
        images = {}
        n = 0
        for i,frame in enumerate(frames):
            n += 1
            if i in wanted:
                images[i] = blur(cap.cv,frame,boxes[i])
        qa.check(n==len(seq) and set(images)==wanted and runtime.pin(path)==index[key]["input"],
                 "Lệch khung chọn hoặc đổi video")
        for t,u in pairs:
            case = dict(case=len(cases)+1,session=key,t=t,u=u,left=len(seq[t]),right=len(seq[u]))
            cases.append(case)
            buffer.append(strip(cap,case,images,seq))
            if len(buffer)==4:
                emit()
        print("Đã đọc",key,n,flush=True)
    if buffer:
        emit()
    qa.check(len(cases)==86 and len(pages)==22 and config()==cfg,"Thiếu cửa sổ hoặc thay đổi cấu hình")
    digest = runtime.write(out/"seal.json",dict(policy=stamp,pages=pages,cases=cases,local=localPins,release=False))
    runtime.write(out/"timing.json",dict(peakProcessBytes=peak_bytes(),seconds=perf_counter()-start))
    print("Khóa lịch và hình",digest)


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root",type=Path)
    parser.add_argument("out",type=Path)
    run(**vars(parser.parse_args()))
