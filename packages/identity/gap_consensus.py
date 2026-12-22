"""C05 · Gán lại đoạn giữa hai mốc, cùng phiên. Không sinh điểm khi vắng."""
from collections import Counter

MODES=("off","one","two","closed")


def recover(rows,hz,mode="off"):
    if mode not in MODES or type(hz) is not int or hz<1:
        raise ValueError("Sai chế độ hoặc nhịp")
    if mode=="off":
        return rows,[]
    views=[{p["id"]:set(map(tuple,p["sources"])) for p in row} for row in rows]
    last={}
    proposals=[]
    touches=Counter()
    for t,view in enumerate(views):
        if len(view)!=len(rows[t]):
            raise ValueError("Trùng mã")
        for target,right in view.items():
            start=last.get(target)
            last[target]=t
            if start is None or not 2<=t-start<=hz+1:
                continue
            block=views[start+1:t]
            left=views[start][target]
            common=left&right
            if not common:
                continue
            candidates=[]
            for donor in block[0]:
                if donor in views[start] or donor in view or any(donor not in r for r in block):
                    continue
                chain=[r[donor] for r in block]
                support=common.intersection(*chain)
                if not support:
                    continue
                candidates.append((donor,chain,support))
            if len(candidates)!=1:
                continue
            donor,chain,support=candidates[0]
            if mode!="one" and len(support)<2:
                continue
            if mode=="closed" and not set().union(*chain)<=left|right:
                continue
            # Cả điểm neo và ô trống đều được bảo vệ khỏi sử dụng chéo.
            cells={(i,g) for i in range(start,t+1) for g in (target,donor)}
            proposals.append((start,t,target,donor,support,cells))
            touches.update(cells)
    changes={}
    events=[]
    for start,end,target,donor,support,cells in proposals:
        if any(touches[k]!=1 for k in cells):
            continue
        events.append(dict(left=start,right=end,target=target,donor=donor,sources=sorted(support)))
        for tick in range(start+1,end):
            changes[tick,donor]=target
    return [[dict(p,id=changes.get((i,p["id"]),p["id"])) for p in r]
            for i,r in enumerate(rows)],events
