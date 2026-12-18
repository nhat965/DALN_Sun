"""P0 B1, two frozen Retail4 sessions. No RGB, learning or reference-fed inference."""
from collections import Counter, defaultdict
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.append(str(ROOT/".tools/python-embed/Lib/site-packages"))

from scripts import g04_eval as e, core30_score, core30_train, yolo_tracker_follow
from scripts.retail4_route import publish, digest, require

OUT = ROOT/"reports/generated/iga-p0/floor"
KEYS = ("64am-retail_6", "64pm-retail_5")
POLICY = "e0a79ae10582cd00852b48ddb8bdc415564a655fdc12dcd4f0559de59f66de5d"
read = e.d.p.read


def predict():
    cfg = json.loads(e.CFG.read_bytes())
    policy = read(e.ROOT/"policy.json", POLICY)
    require(tuple(cfg["evaluation"]) == KEYS and cfg == policy["config"]
            and digest(Path(e.model.__file__)) == policy["model"]
            and policy["parent"] == e.g.PIN, "G04 drift")
    q = e.d.p.q
    q.source()
    manifest = read(q.OUT,e.d.p.MANIFEST)
    require(manifest["script"] == digest(Path(q.__file__)), "qualification drift")
    modules = (e,e.g,e.model,e.scoring,e.d.transfer,e.d,e.d.rs,q,core30_score,
               core30_train,yolo_tracker_follow,core30_train.r.ev.e)
    code = {Path(m.__file__).name:digest(Path(m.__file__)) for m in modules}
    code["iga_p0_floor.py"] = digest(Path(__file__))
    _, links = e.gt.tr.load("combined")
    jobs = {}
    for key in KEYS:
        folder = OUT/key
        folder.mkdir(parents=True,exist_ok=True)
        meta, = [m for m in manifest["sessions"] if m["key"] == key]
        world, pins = e.d.rs.sealed(e.d.rs.OUT/key,meta)
        require(pins["seal"] == e.d.TEST[key] and world["start"] == 0
                and world["fps"] == 15 and len(world["arms"]["C"]) == meta["ticks"], "scope")
        base = world["arms"]["C"]
        legacy = json.loads((e.ROOT/key/"seal.json").read_bytes())
        require(legacy["policy"] == POLICY, "baseline receipt")
        predictions = {"C":publish(folder/"C.json",base)}
        for name in ("G04","duel"):
            rows, _ = e.model.replay(base,15,links,name)
            require(e.ev.paired(base,rows)==rows,"position drift")
            predictions[name] = publish(folder/(name+".json"),rows)
            require(predictions[name] == legacy["pins"][name]["pred"], "replay drift")
            print(key,name,predictions[name],flush=True)
        jobs[key] = dict(inputs=pins,frames=meta["ticks"],predictions=predictions,
                         baseline=digest(e.ROOT/key/"seal.json"))
    return publish(OUT/"seal.json",dict(version="iga-p0-floor-1",policy=POLICY,
                   config=digest(e.CFG),code=code,manifest=e.d.p.MANIFEST,topology=e.g.PIN["core50"],
                   jobs=jobs,fps=15,source="real",reference="reconstructed",release=False))


def events(rows, truth, metrics):
    # Absolute zero-based session ticks. Legacy core30_score.audit adds a clip offset.
    owners = defaultdict(Counter)
    last, switches, hits = {}, [], []
    for t,(frame,ref) in enumerate(zip(rows,truth,strict=True)):
        for j, actor in core30_train.matches(frame,ref,t).items():
            token = frame[j]["id"]
            owners[token][actor] += 1
            hits.append((t,j,token,actor))
            if actor in last:
                before, k, old = last[actor]
                if token != old:
                    switches.append(dict(frame=t,index=j,previous=before,previousIndex=k,
                                         before=old,after=token,gap=t-before-1))
            last[actor] = t,j,token
    # Resolve equal counts by first matching appearance. Never persist reference IDs.
    majority = {token:c.most_common(1)[0][0] for token,c in owners.items()}
    contaminated = [dict(frame=t,index=j,token=k) for t,j,k,a in hits if a != majority[k]]
    require(len(hits)==metrics["tp"] and len(contaminated)==metrics["minorityRows"]
            and sum(len(c)>1 for c in owners.values())==metrics["mixedIDs"]
            and sum(s["gap"]==0 for s in switches)==metrics["switches"]
            and sum(s["gap"]>0 for s in switches)==metrics["changesAfterGap"],"audit parity")
    return dict(switches=switches,contaminated=contaminated)


def main():
    e.torch.set_num_threads(1)
    pin = predict()
    seal = read(OUT/"seal.json",pin)
    results = {}
    for key,job in seal["jobs"].items():
        folder = OUT/key
        legacy = json.loads((e.ROOT/key/"metrics.json").read_bytes())
        require(legacy["seal"]==job["baseline"], "reference baseline")
        truth = e.d.p.q.references(key)
        runs, logs = {}, {}
        for name,sha in job["predictions"].items():
            rows = read(folder/(name+".json"),sha)
            m = runs[name] = e.scoring.metrics(rows,truth,15)
            require(m["tp"]==runs["C"]["tp"],"support")
            if name != "C":
                require(m == legacy["runs"][name],"frozen scorer drift")
            logs[name] = publish(folder/(name+".events.json"),events(rows,truth,m))
            print(key,name,*(m[k] for k in ("idf1","switches","changesAfterGap","mixedIDs",
                                          "minorityRows","complete","everOther")),flush=True)
        results[key] = dict(runs=runs,logs=logs,duelPass=e.passes(runs["duel"],runs["G04"]))
    print(pin,publish(OUT/"results.json",dict(seal=pin,sessions=results,release=False)))


if __name__ == "__main__":
    main()
