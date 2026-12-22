"""P01. Tách bước thay điểm chiếu và mạng độ dời. Không nạp nhãn."""
import argparse
from collections import Counter
from math import dist
import json
from pathlib import Path
from time import perf_counter

from . import legacy, source, runtime, evidence
from packages.core2 import projection
from scripts.g04_history_latency import peak_bytes
from scripts.simulation import market_occlusion


def settings():
    ft = legacy.engine.ft
    return dict(trace=source.TRACE,release=False,oracle=False,driver=runtime.pin(Path(__file__)),
                legacy=legacy.config(),weights=runtime.pin(legacy.engine.e.OUT/"best.pt"),
                frozenSupport=True,scoreWeightChanged=False,raster=[640,360],height=1.7,
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (projection,source,runtime,legacy,evidence,ft,ft.r,legacy.engine.e,
                       market_occlusion,market_occlusion.f)})


def predict_residual():
    ft = legacy.engine.ft
    spec = legacy.trace.source.CORE
    fit = legacy.trace.source.read(ft.OUT/"fit.json",spec["fit"])
    if fit["stamp"]!=ft.source() or runtime.pin(Path(legacy.engine.__file__))!=spec["recovery"]:
        raise ValueError("Sai trọng số hoặc nguồn")
    state = ft.load(legacy.engine.e.OUT/"best.pt")
    torch = legacy.engine.torch
    model = ft.r.net(torch,len(state["mu"]))
    model.load_state_dict(state["model"])
    model.eval()

    @torch.no_grad()
    def offsets(features):
        batch = (torch.tensor(features,dtype=torch.float32)-state["mu"])/state["std"]
        return (.65*model(batch).tanh()).numpy()

    return offsets


def variation(camera,row,base):
    if base is None:
        return "outside",None
    pt,w = base
    _,l,t,r,b,_ = row
    foot = camera.plane((l+r)/2,b)
    if foot is None:
        raise ValueError("Nguồn có phép chiếu nhưng thiếu tia đáy")
    if dist(foot,pt)<1e-8:
        return "foot",base
    top = camera.plane((l+r)/2,t,1.70)
    if top is None or dist(top,pt)>=1e-8:
        raise ValueError("Không tái tạo được vị trí trước mạng")
    if b>=358:
        return "clipped_head",base
    if l<=2 or r>=638 or t<=2 or dist(foot,camera.center[:2])-dist(top,camera.center[:2])<=.40-1e-10:
        raise ValueError("Quy tắc thay đáy không khớp")
    if not market_occlusion.f.on_floor(foot) or not (foot<=camera.extent).all():
        return "foot_outside",base
    return projection.SWAP,(foot,w)


class Visible:
    """Giao diện tương thích bộ đọc checkpoint cũ. Không thay phương thức trên đối tượng gốc."""
    def __init__(self,camera):
        self.camera = camera
        self.plane = camera.plane
        self.center = camera.center
        self.extent = camera.extent
        self.data = {}

    def observe(self,row):
        key = tuple(row)
        if key not in self.data:
            base = self.camera.observe(row)
            reason,alt = variation(self.camera,row,base)
            self.data[key] = (base,reason,alt)
        return self.data[key][-1]


def raw(x):
    return None if x is None else tuple(map(float,x[0]))


def variants(frames,rig,predict):
    streams = {c:[] for c in rig}
    for frame in frames:
        for rows in streams.values():
            rows.append([])
        for o in frame:
            s = o.sample
            streams[s.camera][-1].append((s.local,*s.box,s.score))
    tables,models = {},{}
    for c,rows in streams.items():
        tables[c] = Visible(rig[c])
        models[c] = (legacy.engine.e.Adjusted(rig[c],rows,predict),
                     legacy.engine.e.Adjusted(tables[c],rows,predict))
    for frame in frames:
        batch = []
        for o in frame:
            s = o.sample
            row = s.local,*s.box,s.score
            base,flag,visible = tables[s.camera].data[row]
            a,b = (m.observe(row) for m in models[s.camera])
            if (s.xy!=raw(a) or any((r is not None and float(r[1])!=s.weight) for r in (a,b,base,visible))):
                raise ValueError("Tâm hoặc trọng số không khớp dữ liệu niêm phong")
            batch.append(projection.Hypotheses(s.camera,s.local,s.detection,flag,s.xy,raw(base),
                                                raw(visible),raw(b)))
        yield tuple(batch)


def replay(a01,key,entry,calibration,rig,predict,out):
    out.mkdir()
    t = perf_counter()
    scope,cams = source.profile(key,entry,*calibration)
    frames = [x for x,_ in source.stream(a01,key,entry,scope,cams)]
    before = perf_counter()
    flags = {c:Counter() for c in cams}
    n = 0
    with legacy.trace.output_trace(out/"alternatives.jsonl.gz") as f:
        for i,(frame,choices) in enumerate(zip(frames,variants(frames,rig,predict),strict=True)):
            if projection.apply_frame(frame,choices,"control") != frame:
                raise ValueError("Đổi đầu vào")
            n += len(choices)
            for x in choices:
                flags[x.camera][x.reason] += 1
            row = [scope.first_frame+i,[p.record() for p in choices]]
            f.write(json.dumps(row,allow_nan=False,separators=(",",":"))+"\n")
    if sum(c.total() for c in flags.values())!=n:
        raise ValueError("Mất nguồn")
    print(key,n,{k:v[projection.SWAP] for k,v in flags.items()},flush=True)
    return (dict(meta=entry["meta"],input=entry["trace"],count=n,reasons=flags,
                 alternatives=runtime.pin(out/"alternatives.jsonl.gz")),
            dict(read=before-t,compare=perf_counter()-before))


def checked(a01,root,pin):
    base = source.index(a01)
    data = runtime.verify(root/"seal.json",pin)
    if data["config"]!=settings() or data["index"].keys()!=base.keys():
        raise ValueError("Thay mã hoặc thiếu phiên")
    for k,v in data["index"].items():
        if (base[k]["trace"]!=v["input"] or base[k]["meta"]!=v["meta"] or
                runtime.pin(root/k/"alternatives.jsonl.gz")!=v["alternatives"]):
            raise ValueError("Ghép nhầm dữ liệu")
    return base,data


def read(a01,root,key,item,entry,scope,cams):
    log = evidence.frozen(root/key/"alternatives.jsonl.gz",item["alternatives"])
    events = evidence.records(log)
    source_frames = source.stream(a01,key,entry,scope,cams)
    total,counts = 0,{str(c):Counter() for c in cams}
    for i,((frame,_),(t,fields)) in enumerate(zip(source_frames,events,strict=True)):
        if t!=scope.first_frame+i:
            raise ValueError("Lệch thời gian")
        choices = tuple(projection.Hypotheses.from_record(row) for row in fields)
        if projection.apply_frame(frame,choices,"control") != frame:
            raise ValueError("Đổi quan sát trước can thiệp")
        for q in choices:
            counts[str(q.camera)][q.reason] += 1
        total += len(frame)
        yield frame,choices
    if total!=item["count"] or counts!=item["reasons"]:
        raise ValueError("Đổi số lượng hoặc lý do thay điểm")


def run(a01,out):
    before = source.index(a01)
    cfg = settings()
    out.mkdir(exist_ok=False)
    items,times = {},{}
    with legacy.protected():
        stamp,cal,rig,_,_ = legacy.load()
        predict = predict_residual()
        for key,v in before.items():
            items[key],times[key] = replay(a01,key,v,(cal,stamp),rig,predict,out/key)
    if source.index(a01)!=before or cfg!=settings():
        raise ValueError("Thay đầu vào")
    clock = runtime.write(out/"timing.json",dict(results=times,peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=items,timing=clock)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01",type=Path)
    p.add_argument("out",type=Path)
    run(**vars(p.parse_args()))
