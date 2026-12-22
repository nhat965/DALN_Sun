"""D31. So từng nguồn với A01, kiểm cạnh điều kiện khi đảo thứ tự xử lý các nhánh."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path

from . import runtime, context_replay as driver, legacy, stream, source, intervals
from packages.core2 import affinity, conditional, observations, reassign


def records(path):
    with gzip.open(path,"rt",encoding="utf8") as stream:
        for line in stream:
            yield json.loads(line)


def signature(data):
    values = {o.sample.token:(o.frame,o.sample.detection,o.sample.box,o.sample.score,o.sample.xy,
                             o.sample.weight,o.sample.reactivated,o.start) for o in data}
    if len(values)!=len(data):
        raise ValueError("Lặp nguồn")
    return values


def raw_values(raw,starts):
    """Tính trực tiếp từ dòng gốc, không dùng kết quả Fusion."""
    tracks = {(int(c),z):entry for c,p in raw["detector"].items() for z,entry in source.links(p).items()}
    result = {}
    for value in raw["observations"]:
        k = value["camera"],value["local"]
        if k not in tracks or k not in starts:
            raise ValueError("Lệch khóa hộp")
        index,reactivated = tracks.pop(k)
        p = value["projected"]
        result[k] = (raw["frame"],index,tuple(value["box"]),value["score"],tuple(p[:2]) if p else None,
                     p[2] if p else 0.,reactivated,starts[k]+raw["frame"]-raw["t"])
    if tracks or result.keys()!=starts.keys():
        raise ValueError("Mất nguồn so với gốc")
    return result


def same_observations(reference,frame,output):
    """Thành viên của mọi nhóm kể cả rớt support. Tách riêng điểm chưa chiếu."""
    if reference!=signature(frame):
        raise ValueError("Khác phát hiện, điểm nguồn hoặc mốc mở")
    projected = tuple(o for group in output.groups for o in group.members)
    outside = tuple(o for o,why in output.deferred if why=="outside")
    if (any(o.sample.xy is None for o in projected) or any(o.sample.xy is not None for o in outside)
            or signature(projected+outside)!=reference):
        raise ValueError("Mất hoặc đổi một thành viên nguồn")
    kept = [g.members for g,v in zip(output.groups,output.scores,strict=True) if v>=0]
    observations.partition(frame,kept,output.deferred)
    if [d.group.members for d in output.decisions]!=kept:
        raise ValueError("Không khớp thành viên sau gán ID")
    return len(reference)


def logs(folder,mode):
    return zip(*(records(folder/(mode+"_live"+end+".jsonl.gz"))
                 for end in ("","-exchange","-decisions")),strict=True)


def examine(a01,root,key,item,source_info,geometry,fit,models):
    stamp,cal,rig,network = models
    scope,cams = source.profile(key,source_info,cal,stamp)
    support = stream.retail_support(rig,network)
    extract = affinity.Features(scope,cams,**geometry)
    folder = root/"K20"/key
    order = tuple(reversed(conditional.MODES))
    cases = {m:reassign.Policy(scope,"control" if m=="control" else "past",fit.get(m)) for m in order}
    path = a01/key/"source.jsonl.gz"
    starts = intervals.history(path,item["meta"])
    inputs = source.stream(a01,key,source_info,scope,cams)
    journals = [logs(folder,m) for m in order]
    evidence,stats = hashlib.sha256(),Counter()
    predictions = {m:hashlib.sha256(b"[") for m in order}
    for offset,(raw,opened,(data,_),*details) in enumerate(zip(records(path),starts,inputs,*journals,strict=True)):
        frame = scope.first_frame+offset
        expected = raw_values(raw,opened)
        if raw["frame"]!=frame or raw["t"]!=offset or expected!=signature(data):
            raise ValueError("Sai khung đầu vào")
        initial = extract.step(frame,data,support)
        choices = tuple(reassign.proposals(initial))
        context = conditional.enrich(initial)
        stats.update(frames=1,observations=len(expected),projected=sum(o.sample.xy is not None for o in data))
        evidence.update(bytes.fromhex(runtime.digest(sorted(expected.items()))))
        for mode,(groups,record,decisions) in zip(order,details,strict=True):
            plan = () if mode=="control" else choices
            origin = context if mode in conditional.INTERACTIONS else initial
            output,received = cases[mode].step(origin,plan,support)
            stats["verified"] += same_observations(expected,data,output)
            if (runtime.digest(record)!=runtime.digest(received) or
                    runtime.digest(decisions)!=runtime.digest(stream.event(output)) or
                    runtime.digest(groups)!=runtime.digest(output.evidence())):
                raise ValueError("Kết quả phụ thuộc thứ tự nhánh "+mode)
            if offset:
                predictions[mode].update(b",")
            encoded = json.dumps(output.points(),sort_keys=True,ensure_ascii=False,allow_nan=False,separators=(",",":"))
            predictions[mode].update(encoded.encode("utf8"))
    if stats["frames"]!=source_info["frames"] or stats["verified"]!=len(order)*stats["observations"]:
        raise ValueError("Lệch số khung hoặc số so sánh")
    for m,h in predictions.items():
        h.update(b"]")
        if (h.hexdigest()!=item["files"][m+"_live"]["prediction"] or
                item["files"][m+"_live"]["counts"]["observations"]!=stats["observations"]):
            raise ValueError("Khác dự đoán đảo thứ tự")
    print(key,stats,evidence.hexdigest(),flush=True)
    return dict(counts=stats,sourceSHA=evidence.hexdigest(),order=order)


def run(a01,root,pin,out):
    def lock():
        trial = runtime.verify(root/"K20/seal.json",pin)
        driver.check(a01,root,root/"K20",trial)
        return trial
    cfg = dict(driver=runtime.pin(Path(__file__)),pin=pin,config=driver.config(),a01=source.TRACE)
    trial = lock()
    entries,geometry,_,_,fits = driver.inputs(a01,root)
    with legacy.protected():
        stamp,cal,rig,network,_ = legacy.load()
        results = {k:examine(a01,root,k,item,entries[k],geometry,fits[k],(stamp,cal,rig,network))
                   for k,item in trial["index"].items()}
    if lock()!=trial or runtime.pin(Path(__file__))!=cfg["driver"]:
        raise ValueError("Nguồn bị thay")
    print(runtime.write(out,dict(config=cfg,results=results,release=False)))


if __name__=="__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","pin","out"):
        p.add_argument(k,type=str if k=="pin" else Path)
    run(**vars(p.parse_args()))
