"""S05. Phát lại K14R sau bước nhiễu S04 trên các đoạn nguồn có đồng hồ riêng."""
import argparse
import gzip
import json
from pathlib import Path
from time import perf_counter

from . import chain, intervals, legacy, offline_stress as previous, runtime, source
from packages.core2 import guarded, edits, lifted

S04 = "aefcfe8b64f2031d584d6a1d4b4d1690551c2c9de3d08d802921a62ce249030e"


def settings():
    return dict(algorithm="core2",release=False,oracle=False,provenance="synthetic_stress",previous=S04,
                solver=chain.k14.config(),trace=source.TRACE,baseline=chain.CONTROLS["offline"][1],
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in
                      (chain,intervals,legacy,previous,guarded,source,edits,lifted,runtime)},
                driver=runtime.pin(Path(__file__)),physicalSyncVerified=False)


def clocks(frames,source_map,rule):
    """Tách khi có khung trống hoặc local được tái kích hoạt ở đồng hồ gốc."""
    prior,starts = {},[]
    for tick,(raw,_) in enumerate(zip(frames,source_map,strict=True)):
        now = {}
        for t,c,z,index in raw:
            s = (c,z)
            if (t!=rule.origin(tick,c) or not 0<=t<len(source_map) or c in rule.off or s in now
                    or s not in source_map[t] or source_map[t][s][0]!=index):
                raise ValueError("Nguồn thiếu, trùng, sai phép dịch hoặc sai detection")
            now[s] = tick if source_map[t][s][1] else prior.get(s,tick)
        starts.append(now)
        prior = now
    return starts


def records(path):
    with gzip.open(path,"rt",encoding="utf8") as file:
        for row in file:
            yield json.loads(row)


def mapping(a01,key):
    return [{(int(c),z):d for c,p in f["detector"].items() for z,d in source.links(p).items()}
            for f in records(a01/key/"source.jsonl.gz")]


def anchors(a01,root):
    baseline,seal,arm = chain.CONTROLS["offline"]
    old = runtime.verify(root/"S04/seal.json",S04)
    ref = runtime.verify(root/baseline/"seal.json",seal)
    items,suite,_ = previous.checked(a01,root)
    if (ref["config"]!=chain.k14.config() or ref["index"].keys()!=items.keys()
            or old["config"]!=previous.config() or old["index"].keys()!=items.keys()
            or old["cases"]!=list(previous.stress.SCENARIOS) or old["release"] is not False
            or any(set(v)!=set(old["cases"]) for v in old["index"].values())):
        raise ValueError("Khác giao thức")
    for k,item in items.items():
        anchor = ref["index"][k]
        if anchor["meta"]!=item["meta"] or anchor["input"]!=item["trace"]:
            raise ValueError("Đổi nguồn K14R")
    return items,suite,old,{k:v["files"][arm] for k,v in ref["index"].items()}


def base_case(root,k,name,state):
    items,suite,old,_ = state
    prior,ctrl = previous.case_record(root,suite,k,name)
    folder = root/"S04"/k/name
    pin = old["index"][k][name]
    files = previous.validate_case(folder,runtime.digest(old["config"]),items[k]["trace"],prior,k,name,pin)
    if any(files[s]!=ctrl[s] for s in ("sources","control","counts")):
        raise ValueError("Khác S03")
    return folder,files,pin


def rebuild(rows,actions,starts,hz):
    cfg = lifted.Config()
    plans = guarded.make_plans(rows,actions,"stable",starts,source.Noise().floor)
    result,segments = guarded.apply(rows,plans,hz,cfg)
    intervals.immutable(rows,result)
    transitions = guarded.transitions(rows,result,hz,cfg)
    proof = edits.delta(rows,result,hz,cfg)
    if any(len(transitions[k])!=len(proof[k]) for k in proof):
        raise ValueError("Đổi biên")
    return result,segments,transitions


def apply_case(root,folder,k,name,state,source_map):
    origin,files,pin = base_case(root,k,name,state)
    folder.mkdir()
    meta = state[0][k]["meta"]
    rule = previous.stress.SCENARIOS[name]
    starts = clocks(records(origin/"sources.jsonl.gz"),source_map,rule)
    rows = runtime.verify(origin/"peer_duel.json",files["peer_duel"])
    proof = runtime.verify(origin/"decisions.json",files["decisions"])
    if len(rows)!=len(starts) or any(tuple(z) not in start for row,start in zip(rows,starts,strict=True)
                                     for p in row for z in p["sources"]):
        raise ValueError("Sai hồ sơ đoạn")
    then = perf_counter()
    output,segments,transitions = rebuild(rows,proof["proofs"],starts,meta["fps"])
    elapsed = perf_counter()-then
    row = dict(prediction=runtime.write(folder/"stable.json",output),previous=pin,
               evidence=files["evidence"],segments=runtime.write(folder/"segments.json",segments),
               transitions=runtime.write(folder/"transitions.json",transitions))
    if name=="clean" and any(state[3][k][s]!=row[s] for s in ("prediction","evidence","segments","transitions")):
        raise ValueError("Chạy sạch khác K14R")
    if (origin,files,pin)!=base_case(root,k,name,state):
        raise ValueError("Đổi nguồn")
    return row,elapsed


def run(a01,out,root):
    cfg = settings()
    state = anchors(a01,root)
    index,times = {},{}
    out.mkdir(exist_ok=False)
    with legacy.protected():
        for k in state[0]:
            folder = out/k
            folder.mkdir()
            source_map = mapping(a01,k)
            if clocks(records(root/"S04"/k/"clean"/"sources.jsonl.gz"),source_map,
                      previous.stress.SCENARIOS["clean"])!=intervals.history(a01/k/"source.jsonl.gz",state[0][k]["meta"]):
                raise ValueError("Sai phân đoạn sạch")
            sessions,clock = {},{}
            for name in state[2]["cases"]:
                sessions[name],clock[name] = apply_case(root,folder/name,k,name,state,source_map)
                print(k,name,sessions[name]["prediction"][:12],flush=True)
            index[k],times[k] = sessions,clock
    if cfg!=settings() or state!=anchors(a01,root):
        raise ValueError("Thay chương trình hoặc dữ liệu")
    timing = runtime.write(out/"timing.json",times)
    print(runtime.write(out/"seal.json",dict(config=cfg,index=index,timing=timing,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for key in ("a01","out","root"):
        p.add_argument(key,type=Path)
    run(**vars(p.parse_args()))
