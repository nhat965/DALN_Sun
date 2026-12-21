"""T04/T05. Nghiên cứu cấp lại khóa trong cùng một phiên, sau bước gom nhóm.

Mã đầu vào của nhóm, XY, khung và hỗ trợ camera cố định. Chỉ thay khóa nguồn.
Mỗi lô dự đoán chạy độc lập với lô chấm và bị khóa trước khi mở tham chiếu.
"""
import argparse
from dataclasses import asdict
from datetime import datetime, timezone
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import sys
from time import perf_counter
from unittest.mock import patch
import zlib

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT/".tools"/d) for d in ("ss-cu121", "ss-box-test")]

from scripts import g04_duel_preassociation as prior
from scripts.simulation.market_ai_release import require, sha
from packages.identity import source_restart, camera_reset

run = prior.run
MODES = ("off", "pair", "box", "peer", "cascade", "segment")
GROUPS = ("native", "bijective", "single", "double", "all")


def policy():
    return dict(upstream=prior.policy(), model=sha(Path(source_restart.__file__)),
                reset=sha(Path(camera_reset.__file__)), protocol=2,
                driver=sha(Path(__file__)), scorer=sha(ROOT/"scripts/g04_restart_score.py"),
                matched=sha(ROOT/"scripts/core30_train.py"), follow=sha(ROOT/"scripts/yolo_tracker_follow.py"),
                seed=None, modes=list(MODES), release=False, training=False, blind=False,
                reference="reconstructed", physicalSyncVerified=False, input="real", unit="m")


def blob(data):
    return json.dumps(data, separators=(",", ":"), allow_nan=False).encode()


def cases(kind, block, bins, n, cams):
    require(kind in GROUPS and type(bins) is int and type(block) is int
            and 0 <= block < bins and 0 < bins <= n//2, "Sai phần thời gian")
    require(len(set(cams)) == len(cams) >= 2 and all(type(c) is int and c>0 for c in cams), "Sai danh sách camera")
    if kind in ("native", "bijective"):
        require((block,bins) == (0,1), "Chỉ chạy một mốc kiểm soát")
        return [(0, () if kind == "native" else tuple(cams))]
    t = ((2*block+1)*n)//(2*bins)
    size = {"single":1, "double":2, "all":len(cams)}[kind]
    return [(t, subset) for subset in combinations(sorted(cams), size)]


def reset_prefix(points, local):
    used = {(c,row[0]) for c,seq in local.items() for frame in seq for row in frame}
    for frame in points:
        used.update(tuple(z) for p in frame for z in p["sources"])
    prefix = "~restart/"
    while any(k.startswith(prefix) for _, k in used):
        prefix = "~"+prefix
    return prefix


def perturb(points, local, start, cameras):
    """Tạo khóa riêng thử nghiệm. Không tạo điểm và không đổi raster."""
    require(type(start) is int and 0 <= start < len(points) and set(cameras) <= local.keys()
            and all(type(c) is int for c in cameras) and len(set(cameras))==len(cameras)
            and all(len(v)==len(points) for v in local.values()), "Sai phiên hoặc mốc")
    if not cameras:
        return points, local
    prefix = reset_prefix(points, local)
    def encode(t,c,k):
        return prefix+k if t >= start and c in cameras else k
    rows = [[dict(p,sources=[[c,encode(t,c,k)] for c,k in p["sources"]]) for p in f]
            for t,f in enumerate(points)]
    streams = {c:[[[encode(t,c,b[0]),*b[1:]] for b in frame] for t,frame in enumerate(seq)]
               for c,seq in local.items()}
    return rows, streams


def run_case(session, original, local, links, t, cameras, scope):
    require(type(scope) is type(session) and scope==session, "Sai phạm vi")
    session.check(original)
    scope.check(original)
    require((session.width,session.height)==(640,360), 'Sai raster')
    rows, stream = perturb(original, local, t, cameras)
    found = {}
    cached = {}
    for mode in MODES:
        start = perf_counter()
        module = camera_reset if mode in ("peer","cascade","segment") else source_restart
        coded, events = module.repair(rows, stream, session.fps, mode=mode)
        elapsed = perf_counter()-start
        for old,new in zip(rows,coded,strict=True):
            run.model.check_frame(new)
            for p,q in zip(old,new,strict=True):
                require(dict(q,sources=p["sources"])==p and
                        [z[0] for z in p["sources"]]==[z[0] for z in q["sources"]], "Mất nguồn")
        require(mode != "off" or (coded==rows and not events), "Nhánh tắt đổi dữ liệu")
        stamp = sha256(blob(coded)).digest()
        if stamp in cached:
            ids=cached[stamp]
        else:
            after,_ = prior.prior.g04_main.replay(coded, session.fps, links, mode="duel")
            ids=[]
            for frame,observations in zip(after,coded,strict=True):
                run.model.check_frame(frame)
                require(all(dict(p,id=q["id"])==q for p,q in zip(observations,frame,strict=True)),
                        "Duel thay quan sát")
                ids.append([p["id"] for p in frame])
            cached[stamp]=ids
        found[mode]=dict(ids=ids, events=events, repairSeconds=elapsed)
    return found


def restore(rows, ids):
    return [[dict(p,id=name) for p,name in zip(frame,names,strict=True)]
            for frame,names in zip(rows,ids,strict=True)]


def geometry(points):
    return sha256(blob([[[p["x"],p["y"],p["sources"]] for p in f] for f in points])).hexdigest()


def predict(path, kind, block, bins):
    start = datetime.now(timezone.utc).isoformat()
    pins = policy()
    require(list(prior.KEYS)==run.CFG["development"], "Chỉ dùng tập phát triển")
    path.mkdir(exist_ok=False,parents=True)
    index = {}
    with patch.object(run.source.engine.m.rw,"RetailGroundTruth",side_effect=RuntimeError("Cấm nhãn")):
        _,links=run.source.baseline.gt.tr.load("combined")
        for key in prior.KEYS:
            local, rig, points, meta=run.inputs(key)
            if key in ("retail0-a","retail0-c"):
                points=run.paired([row for _,row in run.source.proposals(local,rig,meta["start"])],points)
            scope=prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                      "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
            require(set(local)==set(rig),"Thiếu camera")
            sequence=cases(kind,block,bins,len(points),tuple(rig))
            (path/key).mkdir()
            files=[]
            for i,(t,cams) in enumerate(sequence):
                data=run_case(scope,points,local,links,t,cams,scope)
                if kind in ("native","bijective"):
                    original=restore(points,data["off"]["ids"])
                    require(sha256(blob(original)).hexdigest()==run.parent_pin(key),"Sai đối chứng Duel")
                data=dict(t=t,cameras=list(cams),results=data)
                dst=path/key/f"{i}.zlib"
                with dst.open("xb") as f:
                    f.write(zlib.compress(blob(data),level=3))
                files.append(sha(dst))
            index[key]=dict(scope=asdict(scope),meta=meta,duel=run.parent_pin(key),files=files,
                            observations=geometry(points),local=sha256(blob(local)).hexdigest())
            print(key,len(files),flush=True)
    require(policy()==pins,"Mã thay đổi khi dự đoán")
    return run.publish(path/"seal.json",dict(policy=pins,kind=kind,block=block,bins=bins,index=index,
                       perturbation="synthetic" if kind!="native" else None,
                       start=start,stop=datetime.now(timezone.utc).isoformat()))


def read_batch(path, digest, parent):
    seal=run.source.read(path/"seal.json",digest)
    require(seal["policy"]==policy() and tuple(seal["index"])==prior.KEYS,"Sai cấu hình lô")
    require(seal["perturbation"]==("synthetic" if seal["kind"]!="native" else None), "Sai loại dữ liệu")
    for key in prior.KEYS:
        info=seal["index"][key]
        require(info["duel"]==run.parent_pin(key),"Sai đối chứng")
        original=run.source.read(parent/key/"duel.json",info["duel"])
        local,rig,_,meta=run.inputs(key)
        scope=prior.prior.Session("MMPTRACK-Retail",meta["session"],meta["calibration"],
                                  "frame-index",meta["start"],meta["stop"],meta["fps"],640,360)
        scope.check(original)
        require(geometry(original)==info["observations"] and sha256(blob(local)).hexdigest()==info["local"],
                "Sai nguồn hoặc thứ tự điểm")
        require(meta==info["meta"] and asdict(scope)==info["scope"],"Sai phiên")
        seq=cases(seal["kind"],seal["block"],seal["bins"],len(original),tuple(rig))
        def read_one(i, pin, t, cams):
            raw=(path/key/f"{i}.zlib").read_bytes()
            require(sha256(raw).hexdigest()==pin,"Thay đổi dự đoán")
            data=json.loads(zlib.decompress(raw))
            require(data["t"]==t and data["cameras"]==list(cams)
                    and tuple(data["results"])==MODES, "Sai kịch bản")
            return data
        batch=[read_one(i,pin,t,cams) for i,(pin,(t,cams)) in
               enumerate(zip(info["files"],seq,strict=True))]
        yield key,meta,original,local,batch


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    actions=parser.add_subparsers(dest="step",required=True)
    p=actions.add_parser("predict")
    p.add_argument("directory",type=Path)
    p.add_argument("kind",choices=GROUPS)
    p.add_argument("--block",type=int,default=0)
    p.add_argument("--bins",type=int,default=1)
    q=actions.add_parser("score")
    q.add_argument("directory",type=Path)
    q.add_argument("digest")
    q.add_argument("parent",type=Path)
    args=parser.parse_args()
    run.source.engine.torch.set_num_threads(1)
    if args.step=="predict":
        print(predict(args.directory,args.kind,args.block,args.bins))
    else:
        from scripts import g04_restart_score as score
        pins=policy()
        results={k:score.evaluate(meta,rows,local,data) for k,meta,rows,local,data in
                 read_batch(args.directory,args.digest,args.parent)}
        require(pins==policy(),"Mã thay đổi khi chấm")
        print(run.publish(args.directory/"metrics.json",dict(seal=args.digest,results=results,
                                                            release=False,status="BLOCKED")))


if __name__=="__main__":
    main()
