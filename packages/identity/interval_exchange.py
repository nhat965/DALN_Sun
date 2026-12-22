"""C04 · Kiểm tra hai biên để đổi một đoạn giữa hai mã, ngoại tuyến."""
from collections import Counter,defaultdict
from itertools import combinations
from math import dist

MODES=("off","motion","votes","continuous")


def edge(a,b,c,d,hz,mode):
    """Xét hai đường a→c và b→d, đòi cả hai khớp chéo tốt hơn."""
    def better(x,y,alt):
        gap=dist(x[0],alt[0])
        if gap>=dist(x[0],y[0]) or gap>.55+2/hz:
            return False
        return mode=="motion" or len(x[1]&alt[1])>len(x[1]&y[1])
    return better(a,c,d) and better(b,d,c) and better(c,a,b) and better(d,b,a)


def interval(rows,hz,mode):
    if type(hz) is not int or hz<=0 or mode not in MODES:
        raise ValueError("Sai chế độ hoặc đồng hồ")
    if mode=="off":
        return rows,[]
    views=[{p["id"]:((p["x"],p["y"]),set(map(tuple,p["sources"]))) for p in row} for row in rows]
    if any(len(v)!=len(row) for v,row in zip(views,rows,strict=True)):
        raise ValueError("Trùng ID")
    boundaries=defaultdict(list)
    for t,(old,now) in enumerate(zip(views,views[1:]),1):
        for a,b in combinations(sorted(old.keys()&now.keys()),2):
            if edge(old[a],old[b],now[a],now[b],hz,mode):
                boundaries[a,b].append(t)
    proposals=[]
    used=Counter()
    for (a,b),cuts in boundaries.items():
        for start,end in zip(cuts,cuts[1:]):
            if end-start>hz or any(a not in v or b not in v for v in views[start:end]):
                continue
            if mode=="continuous" and not all(
                set.intersection(views[start-1][i][1],views[end][i][1],
                                 *(v[j][1] for v in views[start:end]))
                for i,j in ((a,b),(b,a))):
                continue
            cells=[(t,k) for t in range(start-1,end+1) for k in (a,b)]
            proposals.append((start,end,a,b,cells))
            used.update(cells)
    swaps={}
    edits=[]
    for start,end,a,b,cells in proposals:
        if any(used[key]!=1 for key in cells):
            continue
        for t in range(start,end):
            swaps[t,a]=b
            swaps[t,b]=a
        edits.append(dict(first=start,stop=end,pair=[a,b]))
    return [[dict(p,id=swaps.get((t,p["id"]),p["id"])) for p in frame]
            for t,frame in enumerate(rows)],edits
