"""P02. Tái chiếu độc lập, khóa phiên, mốc, đoạn, hộp và toàn bộ các phương án."""
import argparse
from collections import Counter
import json
from pathlib import Path
from time import perf_counter

from packages.core2 import linked_projection as link, projection
from . import evidence, legacy, project, runtime, source
from scripts.g04_history_latency import peak_bytes


def config(pin):
    return dict(release=False,oracle=False,trace=source.TRACE,prior=pin,
                upstream=project.settings(),driver=runtime.pin(Path(__file__)),
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in (link,legacy.engine.m,legacy.engine.e.r)})


def alternate(camera,row):
    """Dựng hai đường hình học theo điều kiện ban đầu trước khi gọi mạng."""
    _,l,t,r,b,_ = row
    measured = camera.observe(row)
    if measured is None:
        return "outside",None,None,None
    expected,w = measured
    foot = camera.plane((l+r)/2,b)
    head = camera.plane((l+r)/2,t,1.7)
    np = legacy.np
    floor = project.market_occlusion.f.on_floor
    if b>=358 and t>2 and head is not None:
        flag,point,other = "clipped_head",head,head
    elif (l>2 and t>2 and r<638 and b<358 and head is not None and floor(head)
          and np.linalg.norm(foot-camera.center[:2])-np.linalg.norm(head-camera.center[:2])>.4):
        allowed = bool(floor(foot) and (foot<=camera.extent).all())
        flag = projection.SWAP if allowed else "foot_outside"
        point,other = head,foot if allowed else head
    else:
        flag,point,other = "foot",foot,foot
    if not np.array_equal(point,expected):
        raise ValueError("Tia không tái lập")
    return flag,point,other,float(w)


def adjusted(camera,keys,points,model):
    if not keys:
        return {}
    features = [legacy.engine.e.r.features(camera,k,p) for k,p in zip(keys,points,strict=True)]
    offsets = model(features)
    predictions = {}
    for k,p,delta in zip(keys,points,offsets,strict=True):
        q = p+delta
        if not ((q>=0).all() and (q<=camera.extent).all()):
            q = p
        predictions[k] = tuple(map(float,q))
    return predictions


def key(s):
    return (s.local,*s.box,s.score)


def prepare(frames,rig,model):
    keys = {c:{} for c in rig}
    for frame in frames:
        for o in frame:
            keys[o.sample.camera][key(o.sample)] = None
    table = {}
    for c,items in keys.items():
        camera = rig[c]
        values = {k:alternate(camera,k) for k in items}
        used = [k for k in items if values[k][0]!="outside"]
        base,other = (adjusted(camera,used,[values[k][j] for k in used],model) for j in (1,2))
        table[c] = {k:(v,base.get(k),other.get(k)) for k,v in values.items()}
        del values,base,other
    return table


def bind(observation,table):
    s = observation.sample
    (flag,p,q,w),x,y = table[s.camera][key(s)]
    if s.xy!=x or s.weight!=(w or 0.):
        raise ValueError("Dữ liệu chiếu đầu vào thay đổi")
    cast = lambda a:None if a is None else tuple(map(float,a))
    return link.Linked.build(observation,projection.Hypotheses(
        s.camera,s.local,s.detection,flag,x,cast(p),cast(q),y))


def read(root,key,item,scope,observations):
    path = root/key/"linked.jsonl.gz"
    total = 0
    values = evidence.records(evidence.frozen(path,item["linked"]))
    for i,(frame,(t,fields)) in enumerate(zip(observations,values,strict=True)):
        if t!=scope.first_frame+i or any(o.scope!=scope or o.frame!=t for o in frame):
            raise ValueError("Sai mốc đầu vào")
        matched = tuple(link.Linked.parse(row).verify(o) for o,row in zip(frame,fields,strict=True))
        total += len(frame)
        yield frame,matched
    if total!=item["count"]:
        raise ValueError("Thiếu phương án")


def session(key,source_item,alternative,rig,scope,observations,output,model):
    folder = output/key
    folder.mkdir()
    rows = [a for a,_ in observations()]
    table = prepare(rows,rig,model)
    flags = Counter()
    path = folder/"linked.jsonl.gz"
    with legacy.trace.output_trace(path) as f:
        for i,frame in enumerate(rows):
            batch = [bind(o,table) for o in frame]
            flags.update(q.hypothesis.reason for q in batch)
            data = [scope.first_frame+i,[q.record() for q in batch]]
            f.write(json.dumps(data,allow_nan=False,separators=(",",":"))+"\n")
    del table
    index = dict(meta=source_item["meta"],input=source_item["trace"],prior=alternative["alternatives"],
                 linked=runtime.pin(path),count=flags.total(),flags=flags,
                 extents={c:tuple(map(float,m.extent)) for c,m in rig.items()})
    count = 0
    for (old,prior),(new,current) in zip(observations(),read(output,key,index,scope,rows),strict=True):
        if old!=new or prior!=current:
            raise ValueError("Khác P01")
        count += len(current)
    if count!=index["count"] or count!=alternative["count"]:
        raise ValueError("Mất phương án")
    print(key,count,index["linked"],flags,flush=True)
    return index


def inputs(a01,root,pin):
    before = source.index(a01)
    data = runtime.verify(root/"seal.json",pin)
    if data["config"]!=config(data["config"]["prior"]) or before.keys()!=data["index"].keys():
        raise ValueError("Sai hồ sơ P02")
    for k,v in data["index"].items():
        if (v["input"]!=before[k]["trace"] or v["meta"]!=before[k]["meta"]
                or runtime.pin(root/k/"linked.jsonl.gz")!=v["linked"]):
            raise ValueError("Sai dữ liệu P02")
    return before,data


def run(a01,out,root,pin):
    before,prior = project.checked(a01,root/"P01",pin)
    cfg = config(pin)
    index,timing = {},{}
    out.mkdir(exist_ok=False)
    with legacy.protected():
        stamp,cal,rig,_,_ = legacy.load()
        model = project.predict_residual()
        for k,v in before.items():
            start = perf_counter()
            info = prior["index"][k]
            scope,cams = source.profile(k,v,cal,stamp)
            def observations():
                return project.read(a01,root/"P01",k,info,v,scope,cams)
            index[k] = session(k,v,info,rig,scope,observations,out,model)
            timing[k] = perf_counter()-start
    if project.checked(a01,root/"P01",pin)!=(before,prior) or cfg!=config(pin):
        raise ValueError("Thay nguồn")
    clock = runtime.write(out/"timing.json",dict(peakBytes=peak_bytes(),seconds=timing))
    proof = runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=clock))
    inputs(a01,out,proof)
    print(proof)


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for n in ("a01","out","root"):
        p.add_argument(n,type=Path)
    p.add_argument("pin")
    run(**vars(p.parse_args()))
