"""D13S. Tách lỗi của đầu cụ thể khỏi việc tham gia cặp có một đầu chuyển sai."""
import argparse
from collections import Counter,defaultdict
from pathlib import Path

from . import vote_audit as prior, diagnostics, adjustment_audit as d, pair_index, ray_audit, runtime, score
from . import pair_proof as check, retail_geometry


def flags(labels):
    if len(labels)!=2 or any(len(s)!=3 or set(s)-set("01=") for s in labels):
        raise ValueError("Thiếu hai đầu")
    relation = d.compose(*labels)
    if relation[0]!="1" or relation[2]!="0":
        return None
    return tuple(s[2]=="0" for s in labels)


def details(events,frames,truth,tags,cams,rig):
    it = iter(events)
    row = next(it,None)
    stats = defaultdict(d.Stats)
    totals,individual = defaultdict(Counter),defaultdict(Counter)
    for t,(frame,refs,votes) in enumerate(zip(frames,truth,tags,strict=True)):
        points = {p["id"]:(p["x"],p["y"]) for p in refs}
        obs = {(o["camera"],o["local"]):o for o in frame["observations"]}
        cache,seen = {},set()
        while row and row[0]==t:
            _,pair,kind,_,_,split = row
            row = next(it,None)
            if kind!="different":
                continue
            level = "separated" if split else "together"
            endpoints = [k[:2] for k in pair]
            states = []
            for a,b in zip(endpoints,endpoints[::-1],strict=True):
                if a not in cache:
                    cache[a] = d.coordinates(obs[a],frame,cams,rig)
                values,reason = cache[a]
                codes = "".join(d.classification(p,points[votes[a]],points[votes[b]]) for p in values)
                individual[level+"/"+reason][codes] += 1
                states.append(codes)
            lost = flags(states)
            if lost is None:
                continue
            total = totals[level]
            total["pairs"] += 1
            total["two" if all(lost) else "one"] += 1
            total["incorrectEnds"] += sum(lost)
            for z,bad,label in zip(endpoints,lost,states,strict=True):
                values,reason = cache[z]
                total["partnerTied"] += int(label[-1]=="=")
                if bad:
                    total[reason] += 1
                prior.add_unique(stats,seen,level+"/pair",z,values,reason,cams[z[0]],points[votes[z]])
                if bad:
                    prior.add_unique(stats,seen,level+"/lost",z,values,reason,cams[z[0]],points[votes[z]])
    if row is not None:
        raise ValueError("Mốc ngoài đồng hồ")
    return dict(summary={k:v.result() for k,v in stats.items()},pairs=totals,individual=individual)


def run(a01,root,out):
    old = runtime.verify(root/"D13R-report.json",check.VOTES)
    first = runtime.verify(root/"D13-report.json",prior.D13)
    previous = runtime.verify(root/"D11R-report.json",ray_audit.INDEX)
    parent = old["parent"]
    spec = score.settings()
    index = score.validate(a01,root/"K13",parent,"core2")[0]
    if (any(z["score"]!=spec for z in (old,first,previous))
            or old["driver"]!=runtime.pin(Path(prior.__file__))):
        raise ValueError("Đổi nguồn")
    _,stamps,cal = diagnostics.engine.m.read_source()
    cams = retail_geometry.cameras(cal)
    results = {}
    for k,entry in index["index"].items():
        rows = runtime.verify(root/"K13"/k/"stable.json",entry["files"]["stable"]["prediction"])
        local,rig,_,meta = score.metric.run.inputs(k)
        if meta!=entry["meta"] or meta["calibration"]!=stamps["calibration"].sha256:
            raise ValueError("Sai phiên")
        _,truth,_,votes = score.metric.cohort(k)
        _,boxes = score.metric.audit.references(k)
        quality,_ = pair_index.d11.robustness(local,boxes,votes)
        tags,states = pair_index.verify_votes(local,boxes,votes,quality)
        path = a01/k/"source.jsonl.gz"
        times = pair_index.independent_starts(score.read_before(path))
        splits,_ = pair_index.periods(rows,times)
        events = pair_index.event_table(rows,times,tags,states,splits)
        if (pair_index.digest(events)!=previous["results"][k]["allSHA"] or
                prior.reconcile(k,times,truth,votes,tags,quality,states)!=old["results"][k]["votesSHA"]):
            raise ValueError("Thay phiếu hoặc cặp")
        rec = details(events,score.read_before(path),truth,votes,cams,rig)
        for name,t in rec["pairs"].items():
            expected = sum(v for s,v in old["results"][k]["pairs"][name].items() if s[0]=="1" and s[-1]=="0")
            if (t["pairs"]!=expected or t["incorrectEnds"]!=t["one"]+2*t["two"] or t["pairs"]!=t["one"]+t["two"]
                    or rec["summary"][name+"/pair"]!=old["results"][k]["unique"][name+"/loss"]):
                raise ValueError("Sai tập cặp mất khả năng phân biệt")
        for level,codes in rec["individual"].items():
            f = first["results"][k]["summary"][level]["count"]
            if any(f[s]!=v for s,v in codes.items()) or sum(codes.values())!=f["n"]:
                raise ValueError("Thiếu lượt nguồn")
        results[k] = rec
        print(k,rec["pairs"]["together"],rec["summary"]["together/lost"]["count"],flush=True)
    if spec!=score.settings() or index!=score.validate(a01,root/"K13",parent,"core2")[0]:
        raise ValueError("Thay nguồn")
    print(runtime.write(out,dict(driver=runtime.pin(Path(__file__)),score=spec,prior=check.VOTES,
                                 results=results,release=False)))


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for key in ("a01","root","out"):
        p.add_argument(key,type=Path)
    run(**vars(p.parse_args()))
