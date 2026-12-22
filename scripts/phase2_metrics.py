"""Chẩn đoán sau niêm phong. Không ghi định danh tham chiếu."""
from collections import Counter, defaultdict
from math import dist
from statistics import mean

from scripts import g04_duel_continuity_score as continuity, g04_source_alignment as alignment
from scripts.core30_oracle import identity
from scripts.simulation.market_ai_release import require
from scripts import phase2_trace as trace, core30_oracle, core30_train
from scripts.simulation.market_ai_release import sha
from pathlib import Path

audit=continuity.audit
run=trace.run
DISPLAY=("switches","changesAfterGap","idtp","idf1","tp","fp","fn","fragments","other",
         "missing","same","complete","unpaired","trials","started","mixedIDs","duplicateTicks",
         "conflictingGroups","mae","p95","minorityRows","issued")


def dependencies():
    modules=(continuity,alignment,audit,core30_oracle,core30_train,run.source.baseline.scoring,
             run.source.engine.e,audit.q)
    return {p.__name__:sha(Path(p.__file__)) for p in modules}


def eligible_windows(follow,refs):
    """Thống kê bổ sung. Ngoài vùng hay thiếu nhãn đều chưa thể phân loại."""
    buckets=defaultdict(Counter)
    for (t,actor),states in follow.items():
        counts=buckets[actor]
        for k,state in enumerate(states,t+1):
            if actor in refs[k]:
                counts["known"]+=1
                counts["known_"+state]+=1
            else:
                counts["unknown"]+=1
    return buckets


def cohort(key):
    local,_,_,meta=run.inputs(key)
    truth,boxes=audit.references(key)
    tags=audit.votes(local,boxes)
    strict=alignment.reciprocal(local,boxes,tags)
    return meta,truth,tags,strict


def metric(rows,meta,truth,tags,strict):
    for row in rows:
        run.model.check_frame(row)
    pairs=[audit.matches(frame,actual,t) for t,(frame,actual) in enumerate(zip(rows,truth,strict=True))]
    by_person=[{z:frame[i]["id"] for i,z in hits.items()} for frame,hits in zip(rows,pairs,strict=True)]
    live=identity(by_person,sum(map(len,rows))+sum(map(len,truth)))
    m=run.source.baseline.scoring.metrics(rows,truth,meta["fps"])
    require(all(live[k]==m[k] for k in ("switches","changesAfterGap"))
            and abs(live["idf1"]-m["idf1"])<1e-10 and m["tp"]==sum(map(len,pairs)),"Sai bộ chấm")
    m.update(audit.diagnostics(rows,truth,tags))
    spatial=run.source.engine.e.metrics(truth,rows)["matching"]["0.5"]
    m.update({k:spatial[k] for k in ("mae","p95","fp","fn")})
    m["idtp"]=live["idtp"]
    events=continuity.changes(rows,pairs)
    observed=defaultdict(Counter)
    follow={}
    ticks=10*meta["fps"]
    matched=[{p["id"]:hits.get(i) for i,p in enumerate(frame)}
             for frame,hits in zip(rows,pairs,strict=True)]
    errors=defaultdict(list)
    owners=defaultdict(set)
    refs=defaultdict(set)
    mixed=0
    seen=0
    for t,(frame,gt,hits,votes) in enumerate(zip(rows,truth,pairs,strict,strict=True)):
        positions={p["id"]:(p["x"],p["y"]) for p in gt}
        for a in positions:
            observed[a]["referenceTicks"]+=1
        for p in frame:
            box_votes={votes.get(tuple(z)) for z in p["sources"]}-{None}
            if len(box_votes)>=2:
                mixed+=1
            seen+=len({tuple(z) for z in p["sources"]}&votes.keys())>=2
        for i,actor in hits.items():
            p=frame[i]
            owners[p["id"]].add(actor)
            refs[actor].add(p["id"])
            observed[actor]["matches"]+=1
            errors[actor].append(dist((p["x"],p["y"]),positions[actor]))
            if t%ticks or t+ticks>=len(rows):
                continue
            observed[actor]["starts"]+=1
            status=[]
            for k in range(t+1,t+ticks+1):
                other=matched[k]
                field=("missing" if p["id"] not in other else "unpaired" if other[p["id"]] is None
                       else "same" if other[p["id"]]==actor else "other")
                status.append(field)
                observed[actor][field]+=1
            observed[actor]["complete"]+=int(status.count("same")==ticks)
            follow[t,actor]=status
    for t,actor,kind in events:
        observed[actor]["switches" if kind=="adjacent" else "changesAfterGap"]+=1
    for k in ("same","other","unpaired","missing","complete","switches","changesAfterGap"):
        require(m[k]==sum(v[k] for v in observed.values()),"Sai tổng từng quỹ đạo "+k)
    m["strictMixed"]=mixed
    m["twoVotes"]=seen
    m["ownerMulti"]=sum(len(v)>1 for v in owners.values())
    m["unmatchedOnly"]=len({p["id"] for row in rows for p in row}-owners.keys())
    m["strictFlips"]=continuity.by_source(rows,strict)["supportedFlips"]
    details=[]
    for i,(actor,counts) in enumerate(sorted(observed.items()),1):
        details.append(dict(trajectory=f"P{i:02d}",ids=len(refs[actor]),
                            mae=mean(errors[actor]) if errors[actor] else None,**dict(counts)))
    windows=eligible_windows(follow,[{p["id"] for p in frame} for frame in truth])
    names=("known","unknown","known_same","known_other","known_missing","known_unpaired")
    for actor,detail in zip(sorted(observed),details,strict=True):
        detail.update({k:windows[actor][k] for k in names})
    m.update({k:sum(d[k] for d in details) for k in names})
    require(m["known"]+m["unknown"]==ticks*m["started"]
            and sum(m[k] for k in names[2:])==m["known"],"Sai mẫu số")
    fields=(*DISPLAY,*names,"strictMixed","twoVotes","ownerMulti","unmatchedOnly","strictFlips")
    return dict(metrics={k:m[k] for k in fields},trajectories=details),pairs,events,follow


def contrast(base,trial):
    a,old,left,before=base
    b,new,right,after=trial
    transitions=Counter()
    for key in before.keys()&after.keys():
        transitions.update(u+">"+v for u,v in zip(before[key],after[key],strict=True) if u!=v)
    loss=sum(len(set(p.values())-set(q.values())) for p,q in zip(old,new,strict=True))
    gain=sum(len(set(q.values())-set(p.values())) for p,q in zip(old,new,strict=True))
    change=[p["switches"]-q["switches"] for p,q in
            zip([Counter(z) for z in a["trajectories"]],[Counter(z) for z in b["trajectories"]],strict=True)]
    return dict(commonStarts=len(before.keys()&after.keys()),lostStarts=len(before.keys()-after.keys()),
                gainedStarts=len(after.keys()-before.keys()),states=dict(sorted(transitions.items())),
                introduced=continuity.delta(left,right),lostMatches=loss,gainedMatches=gain,
                trajectoriesUp=sum(x>0 for x in change),trajectoriesDown=sum(x<0 for x in change),
                excludingLargest=sum(change)-max([0,*change]))


def diagnosis(root,key,entry,truth,strict,duel,control):
    _,pairs,changes,_=control
    cameras=defaultdict(Counter)
    locations=defaultdict(list)
    last={}
    group_stats=Counter()
    group_state=[]
    examples=[]
    for d in trace.stream(root,key,entry):
        t=d["t"]
        accepted=duel[t]
        tags=strict[t]
        ref={p["id"]:(p["x"],p["y"]) for p in truth[t]}
        for c,packet in d["detector"].items():
            counter=cameras[int(c)]
            counter["detections"]+=packet["count"]
            for lid,j,state,status,reactivated in packet["tracks"]:
                counter[state]+=1
                counter["recovered"]+=int(reactivated and state=="ACTIVE")
                if status=="PREDICTED":
                    require(j is None,"Hộp giả được tính")
        votes=Counter()
        flips=set()
        for obs in d["observations"]:
            z=obs["camera"],obs["local"]
            c=cameras[z[0]]
            c["local"]+=1
            group=obs["group"]
            if group is None:
                c["noProjection"]+=1
            elif d["groups"][group]["logit"]<0:
                c["negativeSupport"]+=1
            else:
                c["toDuel"]+=1
            if z not in tags:
                continue
            c["voted"]+=1
            actor=tags[z]
            if z in last and last[z][0]==t-1:
                c["comparable"]+=1
                if actor!=last[z][1]:
                    flips.add(z)
                    c["localFlip"]+=1
            last[z]=t,actor
            if obs["projected"] is not None and actor in ref:
                locations[z[0]].append(dist(obs["projected"][:2],ref[actor]))
        states=[]
        for k,g in enumerate(d["groups"]):
            tokens=list(map(tuple,g["sources"]))
            actors={tags[z] for z in tokens if z in tags}
            mixed=len(actors)>1
            kept=g["logit"]>=0
            if mixed:
                group_stats["mixedBeforeSupport"]+=1
                group_stats["mixedRetained" if kept else "mixedDropped"]+=1
                group_stats["mixedSameLocalFlip"]+=int(not flips.isdisjoint(tokens))
                for cam,lid in tokens:
                    cameras[cam]["inMixed"]+=1
                if len(examples)<3:
                    examples.append(dict(t=t,group=k,cameras=[z[0] for z in tokens],accepted=kept))
            if kept:
                require(accepted[len(states)]["sources"]==g["sources"],"Nguồn đã đổi sau gom")
                states.append((mixed,not flips.isdisjoint(tokens)))
        require(len(states)==len(accepted),"Khác số nhóm")
        group_state.append({actor:states[i] for i,actor in pairs[t].items()})
    for t,actor,kind in changes:
        if kind!="adjacent":
            continue
        mixed,flip=map(any,zip(group_state[t][actor],group_state[t-1][actor]))
        group_stats["switchMixed" if mixed else "switchNoMixedEvidence"]+=1
        group_stats["switchFlip"]+=int(flip)
        group_stats["switchBoth"]+=int(mixed and flip)
    require(group_stats["mixedRetained"]==control[0]["metrics"]["strictMixed"],"Sai nguồn nhóm lẫn")
    return dict(stages=group_stats,examples=examples,cameras={
        c:dict(v,projectionN=len(locations[c]),projectionMAE=mean(locations[c]) if locations[c] else None)
        for c,v in cameras.items()})
