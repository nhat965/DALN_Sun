"""T27 · Bước xử lý gia tăng giữa các khối ID5 gap đã tính sẵn."""
from . import independent_fusion, interval_consensus, interval_geometry


def _global(event, offset):
    moves=[]
    for m in event["moves"]:
        moves.append(dict(m,left=m["left"]+offset,right=m["right"]+offset,
                          supportTicks=[k+offset for k in m["supportTicks"]]))
    return dict(event,t=event["t"]+offset,moves=moves)


def apply(rows, feet, hz):
    samples={(t,c,z):(xy,None) for t,frame in enumerate(feet) for (c,z),xy in frame.items()}
    _,a=interval_geometry.refine(rows,hz,samples,mode="foot")
    _,b=interval_consensus.refine(rows,hz,mode="dominant")
    return independent_fusion.combine(rows,a,b,enabled=True)


def chunks(n,hz,past,lookahead,phase):
    if (any(type(x) is not int for x in (n,hz,past,lookahead,phase))
            or hz<=0 or n<0 or min(past,lookahead)<0 or not 0<=phase<hz):
        raise ValueError("Sai nhịp hoặc phạm vi")
    first=0
    while first<n:
        end=min(n,phase if phase and first==0 else first+hz)
        yield max(0,first-past*hz),first,end,min(n,end+lookahead*hz)
        first=end


def refine(rows,feet,hz,*,enabled=False,past=3,lookahead=1,phase=0):
    if not enabled:
        return rows,[]
    if len(rows)!=len(feet):
        raise ValueError("Lệch luồng nguồn")
    out,log=[],[]
    for begin,left,right,end in chunks(len(rows),hz,past,lookahead,phase):
        revised,actions=apply(rows[begin:end],feet[begin:end],hz)
        out.extend(revised[left-begin:right-begin])
        log.extend(_global(e,begin) for e in actions if left<=begin+e["t"]<right)
    return out,log
