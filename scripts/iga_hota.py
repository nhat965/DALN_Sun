"""TrackEval HOTA metrics on independent CAVIAR clips, no MOTChallenge preprocessing."""
from pathlib import Path
import sys
if __name__=="__main__":
    sys.path[:0] = [str(Path(__file__).resolve().parents[1]/".tools"/x) for x in ("ss-cu121","ss-box-test")]
import numpy as np
from scripts import iga_v1_eval as ev
from scripts.mot17_trackeval_compat import prepare_modules, COMMIT


def prepare(rows, refs):
    gt, pred = {},{}
    data = dict(gt_ids=[], tracker_ids=[], similarity_scores=[],num_timesteps=len(refs))
    for row,ref in zip(rows[:len(refs)],refs,strict=True):
        data["gt_ids"].append(np.array([gt.setdefault(i,len(gt)) for i in ref],int))
        data["tracker_ids"].append(np.array([pred.setdefault(p[0],len(pred)) for p in row],int))
        a = np.asarray(list(ref.values()),float).reshape(-1,1,4)
        b = np.asarray([p[1:5] for p in row],float).reshape(1,-1,4)
        overlap = np.maximum(0,np.minimum(a[...,2:],b[...,2:])-np.maximum(a[...,:2],b[...,:2])).prod(-1)
        union = (a[...,2:]-a[...,:2]).prod(-1)+(b[...,2:]-b[...,:2]).prod(-1)-overlap
        data["similarity_scores"].append(np.divide(overlap,union,out=np.zeros_like(overlap),where=union>0))
    return dict(data,num_gt_ids=len(gt),num_tracker_ids=len(pred),
                num_gt_dets=sum(map(len,data["gt_ids"])),num_tracker_dets=sum(map(len,data["tracker_ids"])))


def main():
    p = ev.p0
    modules = prepare_modules()
    metric = modules.hota()
    packets,_,parent = p.replay()
    base = ev.OUT.parent
    keys = ("local","robust","block-1","block-2","direct")
    docs = {k:p.read(base/k/"seal.json",p.cav.sha(base/k/"seal.json")) for k in keys}
    results = {k:{} for k in ("B0","B2",*keys)}
    for key,_,refs in p.legacy.check.labelled():
        b0,b2 = packets[key][:2]
        arms = dict(B0=b0,B2=b2)
        for name,seal in docs.items():
            pins = seal["predictions"] if name=="direct" else seal["pins"]
            if name=="direct":
                det = p.read(p.BASE/"caviar-dev"/f"caviar-{key}-y.json",seal["inputs"][key]["capture"]["sha"])
                source = [[[str(i),*r] for i,r in enumerate(frame)] for frame in det["frames"]]
            else:
                ev.check(seal["parent"]==parent,"parent")
                source = b0
            arms[name],_ = ev.render(key,source,p.read(base/name/(key+".json"),pins[key]))
        for name,rows in arms.items():
            results[name][key] = metric.eval_sequence(prepare(rows,refs))
    def summary(result):
        return {k:float(np.mean(result[k])) for k in ("HOTA","DetA","AssA","AssPr","AssRe","LocA")}
    report = {}
    for name,clips in results.items():
        agg = summary(metric.combine_sequences(clips))
        report[name] = dict(overall=agg,clips={k:summary(v) for k,v in clips.items()})
        print(name,*[round(v*100,2) for v in agg.values()])
    ev.OUT = base
    print(ev.save("hota",dict(commit=COMMIT,compat=modules.diffSha256,source=p.cav.sha(Path(__file__)),
                 seals={k:p.cav.sha(base/k/"seal.json") for k in keys}, parent=parent,release=False,results=report)))


if __name__=="__main__":
    main()
