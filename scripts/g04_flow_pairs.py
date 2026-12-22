"""T37 · Phát lại các ảnh cùng luồng cục bộ đã khóa. Không xuất pixel."""
import argparse
from collections import deque
import json
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
if __name__=="__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121","ss-box-test")]

from packages.identity import flow_pairs as model, namespace_handoff, source_restart
from scripts import g04_duel_video as video, g04_duel_preassociation as trial
from scripts.simulation.market_ai_release import sha, require

LAGS = (1,3,6)
BRANCHES = ("local","raw","flow","both")
cv,np = model.cv,model.np


def policy():
    return dict(study="T37",training=False,release=False,physicalSyncVerified=False,source="real",
        script=sha(Path(__file__)),module=sha(Path(model.__file__)),images=sha(Path(video.__file__)),
        matcher=sha(Path(namespace_handoff.__file__)),iou=sha(Path(source_restart.__file__)),
        cv=cv.__version__,lag=list(LAGS),modes=list(BRANCHES),keys=list(trial.KEYS),threads=1)


def process(archive,idx,camera,meta,stream,path):
    frames = deque(maxlen=max(LAGS)+1)
    count = 0
    with path.open("x",encoding="utf-8",newline="\n") as handle:
        for t,boxes in enumerate(stream):
            raw = archive.read(idx[t+meta["start"],camera])
            image = cv.imdecode(np.frombuffer(raw,np.uint8),cv.IMREAD_GRAYSCALE)
            require(image is not None and image.shape==(360,640),"Kích thước ảnh khác camera đã ghim")
            frames.append(image)
            for lag in LAGS:
                if t>=lag and t%lag==0:
                    data = model.predict(frames[-1-lag],image,stream[t-lag],boxes,enabled=True)
                    handle.write(json.dumps(dict(t=t,lag=lag,**data),separators=(",",":"))+"\n")
                    count += 1
    require(count==sum((len(stream)-1)//d for d in LAGS),"Thiếu cặp ảnh")
    return sha(path)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("out",type=Path)
    args = p.parse_args()
    args.out.mkdir(parents=True,exist_ok=False)
    cv.setNumThreads(1)
    cv.setRNGSeed(7)
    cv.ocl.setUseOpenCL(False)
    run = trial.run
    run.source.engine.torch.set_num_threads(1)
    spec = policy()
    require(tuple(run.CFG["development"])==trial.KEYS and not set(trial.KEYS)&set(run.CFG["evaluation"]),
            "Sai tập phát triển")
    records = {}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        for key in trial.KEYS:
            local,_,_,meta = run.inputs(key)
            name,n,asset = video.source(key)
            require(meta["start"]>=0 and meta["stop"]<=n and meta["fps"]==15 and
                    not meta["physicalSyncVerified"] and sorted(local)==list(video.q.CAMS),
                    "Sai phiên hoặc camera")
            folder = args.out/key
            folder.mkdir()
            files = {}
            with video.q.indexed(video.q.ROOT,asset,name,"rgb") as (archive,idx):
                require(video.q.grid(idx,video.q.CAMS)==(video.q.CAMS,n),"Lệch nhịp")
                for camera,stream in sorted(local.items()):
                    start = perf_counter()
                    require(len(stream)==meta["stop"]-meta["start"],"Sai số khung")
                    path = folder/f"C{camera}.jsonl"
                    files[str(camera)] = process(archive,idx,camera,meta,stream,path)
                    print(key,camera,len(stream),round(perf_counter()-start,2),flush=True)
            records[key] = dict(meta=meta,images=asset.pin.sha256,files=files)
    require(spec==policy(),"Mã thay đổi trong khi chạy")
    print(run.publish(args.out/"seal.json",dict(policy=spec,index=records)))


if __name__=="__main__":
    main()
