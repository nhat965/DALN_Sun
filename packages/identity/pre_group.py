"""C01 · Không ghép hai nguồn có bằng chứng cạnh tranh cùng camera."""
from collections import Counter
from itertools import combinations
from math import dist

import numpy as np

MODES=("off","past","bilateral","anchored")


def sources(row):
    return [tuple(map(tuple,g["sources"])) for g in row]


def index(rows):
    result=[]
    for row in rows:
        table={}
        for group in row:
            if not group or len({z[0] for z in group})!=len(group):
                raise ValueError("Không đủ phân biệt camera")
            for z in group:
                if z in table:
                    raise ValueError("Trùng nguồn")
                table[z]=group
        result.append(table)
    return result


def witnesses(a,b,window):
    votes=Counter()
    n=0
    for table in window:
        if a not in table or b not in table:
            continue
        n+=1
        first,second=table[a],table[b]
        if first==second:
            continue
        x,y=dict(first),dict(second)
        for cam in x.keys()&y.keys()-{a[0],b[0]}:
            if x[cam]!=y[cam]:
                votes[(cam,x[cam],y[cam])]+=1
    return {k for k,v in votes.items() if v>=2 and v*3>=n*2}


def blocked(groups,history,t,hz,mode):
    if mode=="off":
        return set()
    if mode not in MODES or type(hz) is not int or hz<=0 or not 0<=t<len(history):
        raise ValueError("Sai trục thời gian hoặc cấu hình")
    result=set()
    for group in groups:
        for a,b in combinations(group,2):
            w=witnesses(a,b,history[max(0,t-hz):t])
            if not w:
                continue
            if mode!="past":
                w &= witnesses(a,b,history[t+1:t+hz+1])
            if mode=="anchored":
                w={pair for pair in w if all((pair[0],key) in history[t] for key in pair[1:])}
            if w:
                result.add(frozenset((a,b)))
    return result


def regroup(points,limits,banned):
    """Liên kết đầy đủ với ràng buộc cấm cả cạnh bắc cầu."""
    data=sorted(points,key=lambda r:r[0])
    xy={k:p for k,p,_ in data}
    if len(xy)!=len(data):
        raise ValueError("Trùng khóa")
    weights={k:w for k,_,w in data}
    parts={k:{k} for k in xy}
    proposals=sorted((dist(xy[a],xy[b]),a,b) for a,b in combinations(xy,2) if a[0]!=b[0])
    for d,a,b in proposals:
        if d>limits:
            break
        x,y=parts[a],parts[b]
        if x is y or any(i[0]==j[0] or frozenset((i,j)) in banned or dist(xy[i],xy[j])>limits
                         for i in x for j in y):
            continue
        x.update(y)
        for z in y:
            parts[z]=x
    output=[]
    for a,s in parts.items():
        if a==min(s):
            keys=tuple(sorted(s))
            output.append((np.average([xy[z] for z in keys],axis=0,weights=[weights[z] for z in keys]),keys))
    return output
