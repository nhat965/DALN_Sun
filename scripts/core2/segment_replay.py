"""K16R. Chọn giao điểm trên đoạn trước gom nguồn, tách recording, không đọc nhãn."""
import argparse
from pathlib import Path
from time import perf_counter

from packages.core2 import segment, projection, linked_projection
from . import chain, legacy, runtime, source, segment_input as io
from scripts.g04_history_latency import peak_bytes

P01 = "9dd5e3e0f58c83168d1f30d1bef28fd9862f411c64553542a189a8b2f92128c6"
FIT = {"retail0-c":"9784fbaa066e7b6a4aca7b2ef80a851660ada44229bad7bc8ab5cbeb37153654","64am-retail_1":"6a4a5f2268a8204a92e628889f3e48326bc36b40d759fa8b5212e667d0b34075"}
LOCATIONS = {"retail0-c":"K16R-fit-A","64am-retail_1":"K16R-fit-B"}
TRAINER = "7de885f6479f7e4662d1513a26208e9a67af33122bb63f7a3c3cab41ac9ddc82"


def settings(modes):
    cfg = chain.settings(P01,modes)
    return dict(cfg,chain=cfg["driver"],driver=runtime.pin(Path(__file__)),interpolation=io.config(),
                training=FIT,estimator=TRAINER,link=io.P02,
                modes={a:dict(v,upstreamLookahead=False,cachedProjection=True) for a,v in cfg["modes"].items()})


def inputs(a01,root):
    original,prior,checks = chain.inputs(a01,root,P01)
    before,bound = io.read(a01,root)
    if (before!=original or bound["config"]["prior"]!=P01 or
            any(v["prior"]!=prior["index"][k]["alternatives"] for k,v in bound["index"].items())
            or runtime.pin(Path(__file__).with_name("fit_segment.py"))!=TRAINER):
        raise ValueError("Thay thời gian, tập nguồn hoặc quy trình học")
    return before,bound,checks


def load(root,key,index):
    train = io.edge_model.fold(key)
    pin = FIT[train]
    fit = runtime.verify(root/LOCATIONS[train]/"fit.json",pin)
    if fit!=runtime.verify(root/(LOCATIONS[train]+"-repeat")/"fit.json",pin):
        raise ValueError("Hệ số không tái lập")
    return io.verify(fit,key,index,pin,FIT,TRAINER)


class Transform:
    """Dự đoán chỉ đọc mốc hiện tại và lịch sử đã khép. Nhật ký được ghi ngoài thời gian AI."""
    def __init__(self,scope,cams,model,log):
        self.extract = segment.Extract(scope,cams,io.graph.GraphConfig().radius)
        self.model = model
        self.log = log
        self.pending = None
        self.frames,self.applied = 0,0

    def step(self,t,frame,choices,mode):
        if self.pending is not None or t!=self.frames+self.extract.scope.first_frame:
            raise ValueError("Thiếu nhật ký hoặc sai đồng hồ")
        values = self.extract.step(t,frame,choices,mode) if self.model else {}
        batch,weights = segment.apply(frame,choices,mode,values,self.model)
        self.pending = t,weights
        return batch

    def record(self,t,source_frame,updated):
        if self.pending is None or self.pending[0]!=t:
            raise ValueError("Sai thời điểm ghi")
        weights = self.pending[1]
        stamps = []
        for old,new in zip(source_frame,updated,strict=True):
            if (old.observation_id!=new.observation_id or old.tracklet_id!=new.tracklet_id or
                    old.sample.uncertainty!=new.sample.uncertainty or old.sample.weight!=new.sample.weight):
                raise ValueError("Thay khóa hoặc trọng số nguồn")
            key = old.sample.token
            if key in weights:
                stamps.append([linked_projection.origin(old),weights[key],new.sample.xy])
            elif old!=new:
                raise ValueError("Thay nguồn ngoài phương án")
        if len(stamps)!=len(weights):
            raise ValueError("Thiếu nguồn trong nhật ký")
        chain.write_line(self.log,[t,stamps])
        self.applied += len(stamps)
        self.frames += 1
        self.pending = None


def run(a01,out,root,keys,modes):
    if (not keys or not set(keys)<=source.RECORDS.keys() or not modes or modes[0]!="control"
            or not set(modes)<=set(segment.MODES) or any(len(set(x))!=len(x) for x in (keys,modes))):
        raise ValueError("Sai giao thức")
    data = inputs(a01,root)
    records,proof,checks = data
    cfg = settings(modes)
    out.mkdir(exist_ok=False)
    results,timing = {},{}
    with legacy.protected():
        stamp,cal,*engines = legacy.load()
        for key in keys:
            folder = out/key
            folder.mkdir()
            row = records[key]
            bound = proof["index"][key]
            scope,cams = source.profile(key,row,cal,stamp)
            models = load(root,key,records)
            files,times = {},{}
            for mode in modes:
                log = folder/(mode+"_live-position.jsonl.gz")
                start = perf_counter()
                observations = io.stream(a01,root,key,scope,cams,records,proof)
                with legacy.trace.output_trace(log) as writer:
                    transform = Transform(scope,cams,models.get(mode),writer)
                    pair,costs = chain.replay(folder,mode,scope,row,observations,engines,checks,transform=transform)
                if (transform.frames!=row["frames"] or transform.pending is not None or
                        transform.applied!=(0 if mode=="control" else bound["flags"][projection.SWAP])):
                    raise ValueError("Sai số phương án")
                pair[mode+"_live"]["position"] = runtime.pin(log)
                costs[mode+"_offline"]["auditTotal"] = perf_counter()-start
                files.update(pair)
                times.update(costs)
            if models!=load(root,key,records):
                raise ValueError("Đổi hệ số")
            results[key] = dict(meta=row["meta"],input=row["trace"],files=files,
                                linked=bound["linked"],fit=FIT[io.edge_model.fold(key)])
            timing[key] = dict(modes=times)
    if settings(modes)!=cfg or inputs(a01,root)!=data:
        raise ValueError("Đổi điều kiện")
    lock = runtime.write(out/"timing.json",dict(results=timing,peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=results,timing=lock)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","out","root"):
        p.add_argument(k,type=Path)
    p.add_argument("--keys",nargs="+",choices=source.RECORDS,default=list(source.RECORDS))
    p.add_argument("--modes",nargs="+",choices=segment.MODES,default=segment.MODES)
    run(**vars(p.parse_args()))
