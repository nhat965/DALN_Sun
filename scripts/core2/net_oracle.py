"""O11B. Oracle D16 trên cặp đã biểu quyết. Không xuất phương án theo người."""
import argparse
from collections import Counter
from itertools import combinations
from pathlib import Path

from packages.core2 import exchange, graph, reassign
from . import exchange_oracle as ref, legacy, runtime, score, source

PIN = "fc9fd3ae1d9035224d4c36a11d28b3b2f18ea17e450870f17eb9d175b1c76465"
CASES = ("strict","net","relaxed")


def space(groups, live, edges, votes):
    """Lợi ích ròng dương. Dùng đúng lân cận và tập cạnh của mô hình."""
    cases = {m:[] for m in CASES}
    disputed = {i for i in live if ref.audit_groups([groups[i]],votes)[1]}
    for i,j in combinations(live,2):
        if not disputed.intersection((i,j)):
            continue
        tp,fp = ref.audit_groups([groups[i],groups[j]],votes)
        for change in reassign.local(i,j,groups[i],groups[j]):
            new = change.pairs("after")
            if not new<=edges:
                continue
            a,b = ref.label_pairs(new,votes)
            delta = len(fp)-len(b)
            if delta<=0:
                continue
            cases["relaxed"].append((change,delta))
            if len(a)>=len(tp):
                cases["net"].append((change,delta))
                if b<fp:
                    cases["strict"].append((change,delta))
    return cases


def audit(blocks, live, edges, changes, votes, saving):
    outcome = exchange.apply(blocks,changes)
    if (any(z.left not in live or z.right not in live or z.rank>2 or
            not z.pairs("after")<=edges for z in changes)):
        raise ValueError("Ngoài miền cho phép")
    def pairs(rows):
        return {e for i in live for e in combinations(rows[i],2)}
    old,new = pairs(blocks),pairs(outcome)
    t,f = ref.label_pairs(old,votes)
    a,b = ref.label_pairs(new,votes)
    if len(f)-len(b)!=saving:
        raise ValueError("Sai tiết kiệm ròng")
    return Counter(saved=saving,edits=len(changes),frames=int(bool(changes)),gainedTP=len(a-t),
                   lostTP=len(t-a),deltaTP=len(a)-len(t),removedFP=len(f-b),newFP=len(b-f),
                   unknownAdded=len((new-old)-a-b),unknownRemoved=len((old-new)-t-f))


def examine(a01,root,key,item,anchor,old,models,labels):
    stamp,cal,rig,network = models
    scope,cams = source.profile(key,item,cal,stamp)
    src = source.stream(a01,key,item,scope,cams)
    meta,_,_,ballots = labels
    path = root/"K01R"/key/"control.jsonl.gz"
    sha = anchor["files"]["control"]["evidence"]
    if (meta!=item["meta"] or anchor["meta"]!=meta or item["trace"]!=anchor["input"]
            or runtime.pin(path)!=sha):
        raise ValueError("Sai dữ liệu tham chiếu")
    solver = graph.Graph(scope)
    results = {m:Counter() for m in CASES}
    totals = Counter()
    for tick,((data,_),log,votes) in enumerate(zip(src,score.read_before(path),ballots,strict=True),
                                             scope.first_frame):
        groups,edges,_ = solver.step(tick,data)
        tokens = sorted(o.sample.token for o in data if o.sample.xy is not None)
        legal = {(tokens[e.i],tokens[e.j]) for e in edges if e.allowed}
        blocks = tuple(g.sources for g in groups)
        if (blocks!=tuple(tuple(map(tuple,x[2])) for x in log)
                or any(list(g.xy)!=r[:2] or not set(combinations(g.sources,2))<=legal
                       for g,r in zip(groups,log,strict=True))):
            raise ValueError("Đổi phân hoạch")
        live = tuple(i for i,x in enumerate(log) if x[3]>=0)
        tp,fp = ref.audit_groups((blocks[j] for j in live),votes)
        totals.update(frames=1,tp=len(tp),fp=len(fp),affected=int(bool(fp)))
        if not fp:
            continue
        options = space(blocks,live,legal,votes)
        if not options["relaxed"]:
            continue
        support = ref.Support(data,blocks,rig,network,[x[3] for x in log])
        def allowed(plan):
            return support.accepts(exchange.apply(blocks,plan))
        prev = 0
        for kind in CASES:
            accept = None if kind=="relaxed" else allowed
            saving,plan = exchange.select(options[kind],accept)
            if saving<prev or (accept and not accept(plan)):
                raise ValueError("Sai thứ tự cận hoặc dấu support")
            counts = audit(blocks,live,legal,plan,votes,saving)
            if (kind=="strict" and counts["newFP"]) or (kind!="relaxed" and counts["deltaTP"]<0):
                raise ValueError("Vi phạm điều kiện oracle")
            results[kind].update(counts)
            prev = saving
    if (runtime.pin(path)!=sha or any(totals[k]!=old["counts"][k] for k in totals) or
            any(results["strict"][k]!=n for k,n in old["results"]["move_support"].items())):
        raise ValueError("Khác O11")
    print(key,totals["fp"],*(r["saved"] for r in results.values()),flush=True)
    return dict(totals=totals,cases=results)


def run(a01,root,out):
    locked = ref.locks(a01,root)
    records,inputs,_,settings,config = locked
    modules = {m.__name__:runtime.pin(Path(m.__file__)) for m in (ref,reassign)}
    old = runtime.verify(root/"O11-report.json",PIN)
    if old["config"]!=config or old["settings"]!=settings or not old["oracle"] or old["release"]:
        raise ValueError("Khác phương pháp đã khóa")
    driver = runtime.pin(Path(__file__))
    with legacy.protected():
        models = legacy.load()[:4]
    result = {}
    for k,v in records.items():
        labels = score.metric.cohort(k)
        with legacy.protected():
            result[k] = examine(a01,root,k,v,inputs[k],old["results"][k],models,labels)
    if (locked!=ref.locks(a01,root) or runtime.pin(Path(__file__))!=driver or
            modules!={m.__name__:runtime.pin(Path(m.__file__)) for m in (ref,reassign)}):
        raise ValueError("Đổi nguồn khi chạy")
    print(runtime.write(out,dict(oracle=True,release=False,parent=PIN,driver=driver,modules=modules,
                                 results=result)))


if __name__=="__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in ("a01","root","out"):
        cli.add_argument(arg,type=Path)
    run(**vars(cli.parse_args()))
