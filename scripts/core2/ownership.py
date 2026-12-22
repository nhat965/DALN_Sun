"""K13. Phát lại các đoạn hai chủ đã niêm phong. Không dùng nhãn."""
import argparse
from dataclasses import asdict
from pathlib import Path
from time import perf_counter
from . import runtime, intervals, evidence, source
from packages.core2 import ownership, geometry, edits, lifted, crossing, rescue
from scripts.g04_history_latency import peak_bytes

PARENT = "338079d0b071baf46eb0b7bba92f13e0391e95da7b34e562e70ae25de17da840"


def config():
    return dict(algorithm="core2", release=False, oracle=False, trace=source.TRACE, primary="control",
                sourcePin=PARENT, sourceRun="K12", driver=runtime.pin(Path(__file__)),
                solver=asdict(lifted.Config()), sigma=source.Noise().floor,
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (runtime,source,intervals,evidence,ownership,geometry,edits,lifted,crossing,rescue)},
                modes={m:dict(online=False,wholeSession=True,mode=m) for m in ownership.MODES})


def inputs(a01,parent):
    seal=runtime.verify(parent/"seal.json",PARENT)
    entries=source.index(a01)
    base=seal["config"]
    if (base.get("oracle") or base["trace"]!=source.TRACE or base["release"] is not False
            or seal["index"].keys()!=entries.keys()):
        raise ValueError("Sai nguồn")
    for k,item in seal["index"].items():
        if entries[k]["meta"]!=item["meta"] or entries[k]["trace"]!=item["input"]:
            raise ValueError("Sai phiên")
    return seal["index"]


def replay(parent,folder,item,cfg):
    folder.mkdir()
    start=perf_counter()
    files=item["files"]
    old=runtime.verify(parent/"control.json",files["control"]["prediction"])
    owner=runtime.verify(parent/"owner.json",files["owner"]["prediction"])
    decisions=runtime.verify(parent/"owner-crossing.json",files["owner"]["crossing"])
    prior=files["control"]
    if prior["evidence"]!=files["owner"]["evidence"]:
        raise ValueError("Phân hoạch đã đổi")
    times=dict(load=perf_counter()-start,elapsed={})
    hz=item["meta"]["fps"]
    solver=lifted.Config(**cfg["solver"])
    output={}
    for mode in ownership.MODES:
        t=perf_counter()
        if mode in ("control","owner"):
            rows=old if mode=="control" else owner
            actions=[]
        else:
            rows,actions=ownership.run(old,decisions,mode,hz,solver,cfg["sigma"])
        times["elapsed"][mode]=perf_counter()-t
        intervals.immutable(old,rows)
        delta=edits.delta(old,rows,hz,solver)
        pin=runtime.write(folder/(mode+".json"),rows)
        if mode in ("control","owner") and pin!=files[mode]["prediction"]:
            raise ValueError("Đối chứng khác byte")
        intervals.evidence_copy(parent/"control.jsonl.gz",folder/(mode+".jsonl.gz"),prior["evidence"])
        changed=sum(x["id"]!=y["id"] for a,b in zip(old,rows,strict=True) for x,y in zip(a,b,strict=True))
        if mode not in ("control","owner") and sum(len(x["applied"]) for x in actions)!=changed:
            raise ValueError("Sai số quyết định")
        counts=dict(kept=prior["counts"]["kept"],edits=changed,added=len(delta["added"]),removed=len(delta["removed"]))
        output[mode]=dict(prediction=pin,evidence=prior["evidence"],counts=counts,
                          transitions=runtime.write(folder/(mode+"-transitions.json"),delta),
                          segments=runtime.write(folder/(mode+"-segments.json"),actions))
        print(folder.name,mode,changed,counts["added"],counts["removed"],flush=True)
    return dict(files=output,input=item["input"],meta=item["meta"]),times


def run(a01,out,parent):
    data,cfg=inputs(a01,parent),config()
    out.mkdir(exist_ok=False)
    index,times={},{}
    for key,item in data.items():
        index[key],times[key]=replay(parent/key,out/key,item,cfg)
    if inputs(a01,parent)!=data or config()!=cfg:
        raise ValueError("Thay đầu vào hoặc mã")
    duration=runtime.write(out/"timing.json",dict(peakBytes=peak_bytes(),results=times))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=duration)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","out","parent"):
        p.add_argument(arg,type=Path)
    run(**vars(p.parse_args()))
