"""Ứng viên tái phân nhóm bảo toàn số tâm, nguồn và giới hạn một góc trên mỗi nhóm."""
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from itertools import combinations, product
from math import isfinite


@dataclass(frozen=True, order=True)
class Change:
    left: int
    right: int
    before: tuple
    after: tuple
    rank: int  # 1 hoán đổi cùng góc, 2 chuyển một nguồn, 3 tái phân đôi

    def pairs(self, side):
        if side not in ("before","after"):
            raise ValueError("Cần nêu phía so sánh")
        return {p for group in getattr(self,side) for p in combinations(group,2)}


def canonical(group):
    if (not group or len({z[0] for z in group})!=len(group) or
            any(len(x)!=2 or type(x[0]) is not int or x[0]<1 or type(x[1]) is not str
                or not x[1] for x in group)):
        raise ValueError("Nhóm trống hoặc có khóa sai, lặp camera")
    return tuple(sorted(group))


def orient(before, partitions):
    """Số nguồn rời nhóm cũ ít nhất. Xét cả hai hướng nếu hòa."""
    left = set(before[0])
    def cost(new):
        changed = left.symmetric_difference(new[0])
        size = len(changed)
        level = 1 if size==2 and len({z[0] for z in changed})==1 else 2 if size==1 else 3
        return level,size,new
    rank,_,selected = min(cost(partitions),cost(partitions[::-1]))
    return rank,selected


def enumerate_cuts(i, j, a, b, *, limit=12):
    """Một bit cho một camera, kể cả khi cả hai nhóm có điểm của camera đó."""
    if type(i) is not int or type(j) is not int or not 0<=i<j:
        raise ValueError("Chỉ mục không hợp lệ")
    a,b = canonical(a),canonical(b)
    if set(a)&set(b):
        raise ValueError("Hai nhóm dùng cùng nguồn")
    views = defaultdict(list)
    for z in sorted(a+b):
        views[z[0]].append(z)
    if type(limit) is not int or not 1<=limit<=16 or len(views)>limit:
        raise ValueError("Quá giới hạn liệt kê, không tự xấp xỉ")
    for bits in product((0,1),repeat=len(views)-1):
        parts = ([],[])
        for flag,items in zip((0,*bits),views.values(),strict=True):
            parts[flag].append(items[0])
            if len(items)==2:
                parts[1-flag].append(items[1])
        if not parts[1] or tuple(parts[0]) in (a,b):
            continue
        rank, after = orient((a,b),tuple(map(tuple,parts)))
        yield Change(i,j,(a,b),after,rank)


def apply(groups, changes):
    """Không chấp nhận áp dụng đồng thời hai phép sửa đụng cùng nhóm gốc."""
    result = [canonical(block) for block in groups]
    universe = [z for members in result for z in members]
    if len(universe)!=len(set(universe)):
        raise ValueError("Trùng nguồn ban đầu")
    used = set()
    for op in changes:
        i,j = op.left,op.right
        if (type(i) is not int or type(j) is not int or not 0<=i<j<len(groups)
                or used.intersection((i,j)) or (result[i],result[j])!=op.before):
            raise ValueError("Trùng phép sửa hoặc sai nhóm gốc")
        a,b = map(canonical,op.after)
        if (tuple(sorted(a+b))!=tuple(sorted(result[i]+result[j])) or a in op.before
                or orient(op.before,(a,b))!=(op.rank,op.after)):
            raise ValueError("Thay nguồn, phân hoạch rỗng hoặc sai loại thay đổi")
        result[i],result[j] = a,b
        used.update((i,j))
    return tuple(result)


def select(options, allowed=None):
    """Tối ưu lợi ích cộng trên cặp nhóm rời nhau. Xét lại ràng buộc toàn khung nếu có."""
    vertices = set()
    pairs = defaultdict(list)
    visited = set()
    for change,value in options:
        if (type(value) not in (int,float) or not isfinite(value) or value<=0
                or change in visited or not 0<=change.left<change.right):
            raise ValueError("Ứng viên trùng hoặc lợi ích sai")
        visited.add(change)
        vertices.update((change.left,change.right))
        pairs[change.left,change.right].append((value,change))
    if len(vertices)>22:
        raise ValueError("Quá giới hạn giải chính xác, cần tách thành phần")
    for opts in pairs.values():
        opts.sort(key=lambda p:(-p[0],p[1]))

    @lru_cache(maxsize=None)
    def bound(vs):
        if not vs:
            return 0,()
        i,*rest = vs
        best,plan = bound(tuple(rest))
        for j in rest:
            if (i,j) not in pairs:
                continue
            gain,c = pairs[i,j][0]
            extra,tail = bound(tuple(v for v in rest if v!=j))
            if gain+extra>best:
                best,plan = gain+extra,(c,*tail)
        return best,plan

    supply = tuple(sorted(vertices))
    total,optimal = bound(supply)
    if not optimal or allowed is None or allowed(optimal):
        bound.cache_clear()
        return total,optimal

    # Bộ lọc còn phụ thuộc vào các nhóm lân cận giữ nguyên.
    incumbent,best = 0,()
    def descend(vs,score,assigned):
        nonlocal incumbent,best
        if score+bound(vs)[0]<=incumbent:
            return
        if not vs:
            if assigned!=optimal and allowed(assigned):
                best,incumbent = assigned,score
            return
        i,*rest = vs
        for j in rest:
            tail = tuple(k for k in rest if k!=j)
            for gain,c in pairs.get((i,j),()):
                if score+gain+bound(tail)[0]<=incumbent:
                    break
                descend(tail,score+gain,assigned+(c,))
        descend(tuple(rest),score,assigned)
    descend(supply,0,())
    bound.cache_clear()
    return incumbent,best
