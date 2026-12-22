"""D22. Kiểm định điểm cặp điều kiện trên tập cạnh của đồ thị và nhãn D16 từng phần."""
from collections import Counter, defaultdict
from itertools import groupby
from math import fsum, isfinite, log

from . import gate


def measure(data):
    """q tăng theo cùng phiếu. AUC đo phát hiện khác phiếu với thứ tự đảo q."""
    rows = sorted(data)
    if not rows:
        return dict(n=0,same=0,auc=None,brier=None,logLoss=None,ece=None,binCount=15)
    gate.require(all(isfinite(q) and 0<=q<=1 and y in (0,1) for q,y in rows),"Sai điểm hoặc phiếu")
    bins = [[0,0,0.] for _ in range(15)]
    for q,y in rows:
        b = bins[min(14,int(q*15))]
        b[0] += 1
        b[1] += y
        b[2] += q
    n = len(rows)
    same = sum(y for _,y in rows)
    pairs = same*(n-same)
    wins = ties = skipped = 0
    for _,group in groupby(rows,key=lambda r:r[0]):
        v = Counter(s for _,s in group)
        wins += skipped*v[1]
        ties += v[0]*v[1]
        skipped += v[0]
    gate.require(skipped==n-same and 0<=wins+ties<=pairs,"Sai phân rã thứ hạng")
    return dict(n=n,same=same,auc=(wins+ties/2)/pairs if pairs else None,comparisons=pairs,ties=ties,
                brier=fsum((q-y)**2 for q,y in rows)/n,
                logLoss=-fsum(log(max(1e-15,min(1.-1e-15,q if y else 1.-q))) for q,y in rows)/n,
                ece=fsum(abs(t-p) for _,t,p in bins)/n,binCount=len(bins),bins=bins)


class Calibration:
    def __init__(self):
        self.by = defaultdict(list)
        self.totals = Counter()

    def add(self,quality,owner,votes,names):
        for (a,b),q in quality.items():
            zone = "inside" if owner[a]==owner[b] else "between"
            cams = ["C"+str(s[0]) for s in (a,b)]
            paths = sorted({names[votes[s]] for s in (a,b) if s in votes})
            groups = ["all",zone,*cams,*paths]
            self.totals.update(groups)
            if a in votes and b in votes:
                sample = (q,int(votes[a]==votes[b]))
                for group in groups:
                    self.by[group].append(sample)

    def report(self,prior):
        gate.require(0<prior<1,"Tỷ lệ gốc sai")
        result = {}
        for key,n in sorted(self.totals.items()):
            rows = self.by[key]
            score = measure(rows)
            constant = measure([(prior,y) for _,y in rows])
            result[key] = dict(score,eligible=n,unknown=n-len(rows),prior=prior,
                               constant={k:constant[k] for k in ("brier","logLoss","ece","auc")})
        for field in ("eligible","unknown","n","same"):
            total = result["all"][field]
            gate.require(total==sum(result.get(k,{}).get(field,0) for k in ("inside","between"))
                         and 2*total==sum(v[field] for k,v in result.items() if k.startswith("C")),
                         "Sai tổng tầng hoặc góc")
        all_points = result["all"]
        gate.require(sum(v["n"] for k,v in result.items() if k.startswith("P"))==
                     2*all_points["n"]-all_points["same"],"Sai đếm theo người")
        return result


def types(edges,votes):
    return Counter("unknown" if a not in votes or b not in votes else "tp" if votes[a]==votes[b] else "fp"
                   for a,b in edges)


def effect(before,after,votes):
    old,new = types(before-after,votes),types(after-before,votes)
    fp = old["fp"]-new["fp"]
    tp = new["tp"]-old["tp"]
    complete = not(old["unknown"] or new["unknown"])
    return Counter(operations=1,full=int(complete),netGain=int(fp>0 and tp>=0),
                   proven=int(complete and fp>0 and tp>=0),strict=int(complete and fp>0 and not new["fp"] and tp>=0),
                   worsened=int(fp<0 or tp<0),changedKnown=int(bool(fp or tp)),
                   replacedByUnknown=int(old["fp"]>0 and new["unknown"]>0 and not new["tp"]),
                   lostTP=old["tp"],addedTP=new["tp"],removedFP=old["fp"],addedFP=new["fp"],
                   removedUnknown=old["unknown"],addedUnknown=new["unknown"])
