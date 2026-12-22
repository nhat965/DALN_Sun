"""QA-R23. Dựng lại phép ghép sàn từ các tọa độ, không lưu ID tham chiếu."""
from math import isfinite, sqrt

from . import runtime, gate


def coords(rows):
    bank = {}
    for i, r in enumerate(rows):
        key = r["id"]
        point = r["x"],r["y"]
        gate.require(isinstance(key,str) and key and key not in bank and
                     all(type(z) in (float,int) and isfinite(z) for z in point),
                     "Mã trùng hoặc tọa độ không hợp lệ")
        bank[key] = (i,point)
    return [(label,*bank[label]) for label in sorted(bank)]


def spatial(row, refs):
    """So ma trận tự dựng với giao thức 0,5. Dùng cùng solver để giữ quy tắc hòa."""
    from scipy.optimize import linear_sum_assignment
    left,right = coords(refs),coords(row)
    if not left or not right:
        return {}
    penalty = .5*(1+min(len(left),len(right)))
    weights = []
    for _,_,(x,y) in left:
        cost = []
        for _,_,(a,b) in right:
            dx,dy = a-x,b-y
            d = sqrt(dx*dx+dy*dy)
            gate.require(isfinite(d),"Khoảng cách ngoài miền")
            cost.append(d if d<=.5 else penalty)
        weights.append(cost)
    selected,cols = linear_sum_assignment(weights)
    return {right[j][1]:left[i][0] for i,j in zip(selected,cols,strict=True) if weights[i][j]<=.5}


def pin(key, truth, rows, matched, *, xy=False):
    """Một dấu băm trên toàn phiên, chỉ số -1 cho vị trí không ghép."""
    actors = {p:i for i,p in enumerate(sorted({a["id"] for r in truth for a in r}))}
    table = []
    for t,(refs,row,hits) in enumerate(zip(truth,rows,matched,strict=True)):
        known = {r["id"] for r in refs}
        gate.require(len(known)==len(refs) and len(set(hits.values()))==len(hits) and
                     all(type(j) is int and 0<=j<len(row) and a in known for j,a in hits.items()),
                     "Sai khóa ghép một đối một")
        if xy and hits!=spatial(row,refs):
            raise ValueError(f"Bất đồng ghép trên sàn tại mốc {t}")
        table.append(([actors[a] for a in sorted(known)],
                      [actors[hits[j]] if j in hits else -1 for j in range(len(row))]))
    return runtime.digest([key,len(actors),table])
