"""Chấm sau khi khóa dự đoán T06. Giữ riêng cặp cố định và phép ghép sàn."""
from collections import Counter
from scripts import g04_duel_continuity_score as s
from scripts.core30_oracle import identity
from scripts.simulation.market_ai_release import require


def evidence(duel, rows, labels, matches):
    counts = Counter(added=0,moved=0,agree=0,conflict=0,uncertain=0)
    for old,new,tags,pairs in zip(duel,rows,labels,matches,strict=True):
        before = {tuple(z):i for i,p in enumerate(old) for z in p["sources"]}
        for i,p in enumerate(new):
            for z in map(tuple,p["sources"]):
                if before.get(z)==i:
                    continue
                counts["moved" if z in before else "added"] += 1
                counts["uncertain" if z not in tags or i not in pairs else
                       "agree" if tags[z]==pairs[i] else "conflict"] += 1
    return dict(counts)


def evaluate(meta, local, arms, logs):
    run = s.scoring.run
    truth,boxes = s.audit.references(meta["session"])
    tags = s.audit.votes(local,boxes)
    base = arms["duel"]
    denom = sum(map(len,base))+sum(map(len,truth))
    def pairs(rows):
        return [s.audit.matches(f,r,t) for t,(f,r) in enumerate(zip(rows,truth,strict=True))]
    frozen = pairs(base)
    original = s.changes(base,frozen)
    result = {}
    for name,rows in arms.items():
        for f in rows:
            s.audit.tokens(f)
        matches = pairs(rows)
        def measured(pairs):
            return identity([{ref:f[i]["id"] for i,ref in p.items()}
                            for f,p in zip(rows,pairs,strict=True)],denom)
        fixed = measured(frozen)
        live = measured(matches)
        m = run.source.baseline.scoring.metrics(rows,truth,meta["fps"])
        require(live["switches"]==m["switches"] and live["changesAfterGap"]==m["changesAfterGap"]
                and abs(live["idf1"]-m["idf1"])<1e-10 and m["tp"]==sum(map(len,matches)),
                "Bộ chấm không nhất quán")
        m.update(s.audit.diagnostics(rows,truth,tags))
        m.update(s.pair_changes(frozen,matches))
        spatial = run.source.engine.e.metrics(truth,rows)["matching"]["0.5"]
        m.update({k:spatial[k] for k in ("mae","median","p95","fp","fn")})
        m.update(idtp=live["idtp"],fixed=fixed,source=s.by_source(rows,tags),
                 evidence=evidence(base,rows,tags,matches),
                 switchDelta=s.delta(original,s.changes(rows,matches)),
                 fixedDelta=s.delta(original,s.changes(rows,frozen)))
        if name!="duel":
            parent = result["duel"]
            failed = set(s.scoring.failures(m,parent))
            if m["switches"]>=parent["switches"] or fixed["switches"]>=parent["switches"]:
                failed.add("switches")
            if fixed["idtp"]<parent["idtp"] or m["idtp"]<parent["idtp"]:
                failed.add("idtp")
            if any(v["introduced"] for d in (m["switchDelta"],m["fixedDelta"]) for v in d.values()):
                failed.add("introduced")
            for k in ("missing","other","unpaired","unresolvedGroups"):
                if m[k]>parent[k]:
                    failed.add(k)
            for k in ("conflict","uncertain"):
                if m["evidence"][k]:
                    failed.add(k)
            if m["pairLoss"]:
                failed.add("pairLoss")
            m["issues"]=sorted(failed)
        result[name]=m
        print(meta["variant"],name,m["switches"],fixed["switches"],m["idtp"],m["fragments"],
              m["missing"],m["conflictingGroups"],m["evidence"],flush=True)
    return result
