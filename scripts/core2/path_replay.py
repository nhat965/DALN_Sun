"""K19. Phát lại từng phiên từ K14R stable và lưu đồ thị thay mã, không chấm trong bước này."""
import argparse
import json
from collections import Counter
from dataclasses import asdict
from pathlib import Path
from time import perf_counter

from . import runtime, chain, legacy, source, intervals
from packages.core2 import path_consensus as model, lifted, handover, edits, trajectory, offline
from scripts.g04_history_latency import peak_bytes

PARENT,PIN,VARIANT = chain.CONTROLS["offline"]


def config():
    modules = (runtime,chain,legacy,source,intervals,intervals.intervals,model,lifted,handover,
               edits,trajectory,offline)
    return dict(algorithm="core2",trace=source.TRACE,oracle=False,release=False,pilot=False,
                driver=runtime.pin(Path(__file__)),sourceRun=PARENT,sourcePin=PIN,variant=VARIANT,
                primary="control",pathCover="K19",solver=asdict(lifted.Config()),motion=asdict(trajectory.Config()),
                code={m.__name__:runtime.pin(Path(m.__file__)) for m in modules},
                modes={m:dict(online=False,wholeSession=True,mode=m) for m in model.MODES})


def inputs(a01,root):
    original = source.index(a01)
    parent = runtime.verify(root/PARENT/"seal.json",PIN)
    if parent["config"]!=chain.k14.config() or original.keys()!=parent["index"].keys():
        raise ValueError("Sai gốc K14R")
    for k,item in original.items():
        prior = parent["index"][k]
        if item["meta"]!=prior["meta"] or item["trace"]!=prior["input"]:
            raise ValueError("Sai phiên hoặc đầu vào")
    return parent["index"]


def counts(before,after,trace,base):
    edited = sum(x["id"]!=y["id"] for a,b in zip(before,after,strict=True) for x,y in zip(a,b,strict=True))
    return dict(kept=base["counts"]["kept"],changed=edited,edges=len(trace["links"]),
                plans=len(trace["plans"]),blocks=len(trace["blocks"]),chains=len(trace["blocks"])-len(trace["final"]),
                added=len(set(map(tuple,trace["final"]))-set(map(tuple,trace["old"]))),
                removed=len(set(map(tuple,trace["old"]))-set(map(tuple,trace["final"]))),
                refused=Counter(p["rejected"] for p in trace["plans"] if p["rejected"]))


def fixed(base,mode,actual,transitions,trace):
    if (actual["evidence"]!=base["evidence"] or
            mode=="control" and actual["prediction"]!=base["prediction"]):
        raise ValueError("Sai đối chứng hoặc bằng chứng")
    totals = actual["counts"]
    if any(len(transitions[k])!=totals[k] for k in ("added","removed")) or trace["mode"]!=mode:
        raise ValueError("Sai số lần chuyển tiếp")
    return actual


def process(folder,prior,info,starts,*,verify=None):
    base = info["files"][VARIANT]
    original = runtime.verify(prior/(VARIANT+".json"),base["prediction"])
    hz = info["meta"]["fps"]
    results,times = {},{}
    for m in model.MODES:
        start = perf_counter()
        revised,delta,trace = model.refine(original,starts,hz,m)
        times[m] = perf_counter()-start
        intervals.immutable(original,revised)
        before = prior/(VARIANT+".jsonl.gz")
        evidence = folder/(m+".jsonl.gz")
        if verify is None:
            intervals.evidence_copy(before,evidence,base["evidence"])
        elif runtime.pin(before)!=base["evidence"]:
            raise ValueError("Đổi nhóm gốc")
        data = dict(evidence=runtime.pin(evidence),counts=counts(original,revised,trace,base))
        for key,suf,values in [("prediction","",revised),("transitions","-transitions",delta),("paths","-paths",trace)]:
            p = folder/(m+suf+".json")
            if verify is None:
                data[key] = runtime.write(p,values)
            else:
                data[key] = verify[m][key]
                # So cả thứ tự và kiểu nguyên, thực, logic của nhật ký.
                canonical = json.dumps(values,allow_nan=False,sort_keys=True,separators=(",",":"),ensure_ascii=False)
                if runtime.pin(p)!=data[key] or p.read_bytes()!=canonical.encode("utf8"):
                    raise ValueError("Sai phát lại "+key)
        results[m] = fixed(base,m,data,delta,trace)
        if verify is not None and results[m]!=verify[m]:
            raise ValueError("Sai thống kê đường")
        print(folder.name,m,data["counts"],flush=True)
    return dict(meta=info["meta"],input=info["input"],files=results),dict(elapsed=times)


def run(a01,out,root,*,check=None):
    cfg = config()
    before = inputs(a01,root)
    if check is None:
        out.mkdir(exist_ok=False)
    else:
        locked = runtime.verify(out/"seal.json",check)
        if (locked["config"]!=cfg or locked["index"].keys()!=before.keys()
                or runtime.pin(out/"timing.json")!=locked["timing"]):
            raise ValueError("Sai phương án, phiên hoặc thời gian")
    result,timing = {},{}
    with legacy.protected():
        for key,item in before.items():
            folder = out/key
            if check is None:
                folder.mkdir()
            starts = intervals.history(a01/key/"source.jsonl.gz",item["meta"])
            expected = None if check is None else locked["index"][key]["files"]
            result[key],timing[key] = process(folder,root/PARENT/key,item,starts,verify=expected)
    if before!=inputs(a01,root) or cfg!=config():
        raise ValueError("Đã thay phiên hoặc cấu hình")
    if check is not None:
        if locked["index"]!=result:
            raise ValueError("Lệch chỉ mục sau kiểm")
        print(check)
        return
    elapsed = runtime.write(out/"timing.json",dict(results=timing,peakBytes=peak_bytes()))
    print(runtime.write(out/"seal.json",dict(config=cfg,index=result,timing=elapsed)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for param in ("a01","out","root"):
        p.add_argument(param,type=Path)
    p.add_argument("--check")
    run(**vars(p.parse_args()))
