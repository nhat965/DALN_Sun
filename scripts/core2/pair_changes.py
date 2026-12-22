"""D14. Thay đổi từng cặp có phiếu trước và sau support so với cùng một nhóm đối chứng."""
import argparse
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

from . import gate, intervals, pair_index, ray_audit, runtime, score


def unpack(raw):
    pending = {}
    for i,g in enumerate(raw):
        seen = set()
        if not g[2]:
            raise ValueError("Nhóm trống")
        for value in g[2]:
            z = tuple(value)
            if z in pending or z[0] in seen:
                raise ValueError("Nguồn hoặc camera trùng")
            seen.add(z[0])
            pending[z] = (i,g[3]>=0)
    return pending


def state(table,left,right):
    i,a = table[left]
    j,b = table[right]
    if i==j:
        return "linked" if a else "blocked"
    return "apart" if a and b else ("drop1" if a or b else "drop2")


def link(s):
    return s in ("linked","blocked")


class Difference:
    def __init__(self):
        self.count = defaultdict(Counter)
        self.by_cam = defaultdict(Counter)
        self.by_person = defaultdict(Counter)
        self.by_pair = defaultdict(Counter)
        self.transition = defaultdict(Counter)

    def step(self,old,new,votes,never):
        if old.keys()!=new.keys():
            raise ValueError("Đổi tập trước support")
        t = self.count["sources"]
        t["projected"] += len(old)
        keys = sorted(old.keys() & votes.keys())
        for z in keys:
            before,after = old[z][1],new[z][1]
            value = dict(voted=1,keptVoted=int(after),wasKept=int(before),
                         lost=int(before and not after),restored=int(after and not before))
            t.update(value)
            self.by_cam[z[0]].update(value)
            self.by_person[votes[z]].update(value)
        for a,b in combinations(keys,2):
            original,now = state(old,a,b),state(new,a,b)
            same = votes[a]==votes[b]
            if not same and not (link(original) or link(now)):
                continue
            if a[0]==b[0]:
                raise ValueError("Hai phiếu cùng người trong một góc")
            kind = "correct" if same else "wrong"
            self.transition[kind][original+"-"+now] += 1
            if not same and original=="linked" and (a,b) in never:
                self.transition["persistent"][now] += 1
            before,after = link(now),now=="linked"
            for name,active in (("before",before),("after",after)):
                if active or same:
                    self.count[name][("tp" if same else "fp") if active else "fn"] += 1
            field = "tp" if same and after else ("fn" if same else ("fp" if after else None))
            tags = []
            if field:
                tags.append(field)
            if original!="linked" and after:
                tags.append("newTP" if same else "newFP")
            elif original=="linked" and not after:
                tags.append("lostTP" if same else "removedFP")
                if now=="apart":
                    tags.append("splitTP" if same else "splitFP")
            if tags:
                for camera in (a[0],b[0]):
                    self.by_cam[camera].update(tags)
                for name in {votes[a],votes[b]}:
                    self.by_person[name].update(tags)
                self.by_pair["-".join(map(str,(a[0],b[0])))].update(tags)

    def result(self,old,new,n,sessions):
        before,after = self.count["before"],self.count["after"]
        sources = self.count["sources"]
        for level,c in (("before",before),("after",after)):
            prior,current = old[level],new[level]
            if (any(current[k]!=c[k] for k in ("tp","fp","fn"))
                    or current["sourceTotal"]!=sources["projected"] or current["knownTotal"]!=sources["voted"]
                    or current["tp"]+current["fn"] != prior["tp"]+prior["fn"]):
                raise ValueError("Sai mẫu số, tổng hoặc tầng cặp")
        if self.transition["persistent"].total()!=n:
            raise ValueError("Đổi mẫu chưa tách")
        for key,d in new["after"]["cameras"].items():
            if any(d[k]!=self.by_cam[int(key)][k] for k in ("voted","keptVoted")):
                raise ValueError("Sai tập nguồn từng góc")
        if (sources["wasKept"]!=old["after"]["knownKept"] or sources["keptVoted"]!=new["after"]["knownKept"]
                or sources["wasKept"]+sources["restored"]-sources["lost"]!=sources["keptVoted"]):
            raise ValueError("Mất cân bằng mức giữ phiếu")
        x = self.transition["correct"]
        y = self.transition["wrong"]
        for col,d in (("tp",x),("fp",y)):
            original = old["after"][col]
            if (original!=sum(v for k,v in d.items() if k.startswith("linked-"))
                    or after[col]!=sum(v for k,v in d.items() if k.endswith("-linked"))):
                raise ValueError("Lệch bảng chuyển tiếp")
        for k in ("tp","fp","fn"):
            if (sum(z[k] for z in self.by_cam.values())!=2*after[k]
                    or sum(z[k] for z in self.by_pair.values())!=after[k]
                    or sum(z[k] for z in self.by_person.values())!=(2 if k=="fp" else 1)*after[k]):
                raise ValueError("Lệch tổng theo góc hoặc đường")
        if self.by_person.keys()-sessions.keys():
            raise ValueError("Phiếu không có quỹ đạo")
        return dict(count=self.count,cameras=self.by_cam,edges=self.by_pair,transitions=self.transition,
                    trajectories={v:self.by_person[k] for k,v in sessions.items()})


def old_index(path,control,starts,votes):
    rows = runtime.verify(path,control["prediction"])
    never,_ = pair_index.periods(rows,starts)
    result = []
    for t,(row,labels) in enumerate(zip(rows,votes,strict=True)):
        pairs = set()
        for group in row:
            known = sorted(k for k in map(tuple,group["sources"]) if k in labels)
            for a,b in combinations(known,2):
                z = ((*a,starts[t][a]),(*b,starts[t][b]))
                if labels[a]!=labels[b] and not never[z]:
                    pairs.add((a,b))
        result.append(pairs)
    return rows,result


def compare(start,trial):
    base,alt = (item["association"]["after"] for item in (start,trial))
    a,b = start["metrics"],trial["metrics"]
    return dict(fp=10*alt["fp"]<=9*base["fp"],retain=100*alt["knownKept"]>=98*base["knownKept"],
                recall=alt["recall"]>=base["recall"]-.02,idf1=b["idf1"]>=a["idf1"]-.01,
                other=b["known_other"]<=a["known_other"],missing=b["known_missing"]<=a["known_missing"])


def session(a01,base,key,item,scores,expected):
    files = item["files"]
    control = "control_live"
    origin = files[control]
    meta,truth,_,tags = score.metric.cohort(key)
    if meta!=item["meta"]:
        raise ValueError("Phiên khác")
    ids = sorted({p["id"] for row in truth for p in row})
    sessions = dict(zip(ids,[x["trajectory"] for x in scores[control]["trajectories"]],strict=True))
    starts = pair_index.independent_starts(score.read_before(a01/key/"source.jsonl.gz"))
    ref,never = old_index(base/(control+".json"),origin,starts,tags)
    raw = [unpack(row) for row in score.read_before(base/(control+".jsonl.gz"))]
    out = {}
    for name,f in files.items():
        if not name.endswith("_live"):
            continue
        mode = name.removesuffix("_live")
        target = mode+"_offline"
        if files[target]["evidence"]!=f["evidence"] or scores[name]["association"]!=scores[target]["association"]:
            raise ValueError("Thay cặp trong đường sau phiên")
        intervals.immutable(runtime.verify(base/(name+".json"),f["prediction"]),
                            runtime.verify(base/(target+".json"),files[target]["prediction"]))
        d = Difference()
        for p,q,v,s in zip(raw,score.read_before(base/(name+".jsonl.gz")),tags,never,strict=True):
            d.step(p,unpack(q),v,s)
        results = d.result(scores[control]["association"],scores[name]["association"],expected,sessions)
        for suffix in ("live","offline"):
            results[suffix] = compare(scores["control_"+suffix],scores[mode+"_"+suffix])
        out[mode] = results
        print(key,mode,dict(results["count"]["after"]),dict(results["transitions"]["persistent"]),flush=True)
    if len(files)!=2*len(out) or len(ref)!=len(raw):
        raise ValueError("Thiếu ô hoặc khung")
    return out


def run(a01,root,out,trial,pin,metric):
    if not trial.isalnum():
        raise ValueError("Tên thử nghiệm")
    folder = root/trial
    prior = runtime.verify(root/"D11R-report.json",ray_audit.INDEX)
    data = score.validate(a01,folder,pin,"core2")[0]
    spec = score.settings()
    scores = runtime.verify(root/(trial+"-score-metrics.json"),metric)
    if (scores["seal"]!=pin or scores["config"]!=spec or prior["score"]!=spec
            or scores["release"] is not False or scores["results"].keys()!=data["index"].keys()):
        raise ValueError("Nguồn hoặc bộ chấm khác")
    results = {}
    for key,item in data["index"].items():
        table = scores["results"][key]
        if (item["files"]["control_live"]["prediction"]!=
                runtime.verify(root/"K01R/seal.json",CONTROL)["index"][key]["files"]["control"]["prediction"]):
            raise ValueError("Sai gốc K01R")
        for report in table.values():
            gate.consistent(report)
        results[key] = session(a01,folder/key,key,item,table,prior["results"][key]["neverSeparate"])
    if (data!=score.validate(a01,folder,pin,"core2")[0] or spec!=score.settings()
            or runtime.pin(root/(trial+"-score-metrics.json"))!=metric):
        raise ValueError("Đổi lần chạy")
    print(runtime.write(out,dict(driver=runtime.pin(Path(__file__)),seal=pin,metric=metric,
                  code={m.__name__:runtime.pin(Path(m.__file__)) for m in (gate,pair_index,intervals,ray_audit)},
                  score=spec,results=results,control=CONTROL,d11r=ray_audit.INDEX,release=False)))


CONTROL = "f77c33b75e706f9523d67aefe45be15a5d50d5a9d22935bbe66e9c2100c4932f"


if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    for k in ("a01","root","out"):
        p.add_argument(k,type=Path)
    for k in ("trial","pin","metric"):
        p.add_argument(k)
    run(**vars(p.parse_args()))
