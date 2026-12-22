"""Chia khối có truy nguyên trên quỹ đạo đã gán. Không đọc nhãn hoặc metadata của người."""
from . import intervals, lifted

CUTS = ("whole","handover","witness","clock")


def split(part,cut,hz):
    """Có thể giao mã dù hai khung liên tiếp còn chung chứng cứ theo một góc."""
    if cut not in CUTS or type(hz) is not int or hz<2 or not part.points:
        raise ValueError("Sai quy tắc tách")
    blocks,active,last,common = [],[],None,frozenset()
    for p in part.points:
        if (not p.tracks or last is not None and p.tick<=last.tick):
            raise ValueError("Thiếu nguồn hoặc ngược thời gian")
        if active:
            boundary = ((cut=="handover" and not last.tracks & p.tracks)
                        or (cut=="witness" and not common & p.tracks)
                        or (cut=="clock" and last.tick//hz!=p.tick//hz))
            if boundary:
                blocks.append(intervals.Interval(part.parent,tuple(active)))
                active = []
        common = common & p.tracks if active else p.tracks
        active.append(p)
        last = p
    blocks.append(intervals.Interval(part.parent,tuple(active)))
    return tuple(blocks)


def parts(rows,starts,hz,cut):
    if cut not in CUTS:
        raise ValueError("Kiểu tách lạ")
    original = intervals.collect(rows,starts,hz,whole=True)
    blocks = [b for item in original for b in split(item,cut,hz)]
    blocks.sort(key=lambda b:(b.first,b.last,b.parent))
    if sum(len(b.points) for b in blocks)!=sum(map(len,rows)):
        raise ValueError("Lỗi bảo toàn đỉnh")
    return blocks


def old_edges(blocks):
    previous,prior = {},set()
    for i,b in enumerate(blocks):
        if b.parent in previous:
            j = previous[b.parent]
            if blocks[j].last>=b.first:
                raise ValueError("Trùng mã qua hai đoạn")
            prior.add((j,i))
        previous[b.parent] = i
    return prior


def candidates(blocks,hz,config=lifted.Config()):
    """Giữ nguyên các cạnh gốc. Mọi cạnh mới phải thỏa cổng thời gian, dịch chuyển."""
    if hz<=0 or any(a.first>b.first for a,b in zip(blocks,blocks[1:])):
        raise ValueError("Sai thứ tự hoặc tần số")
    old = old_edges(blocks)
    arcs = old.copy()
    for i,a in enumerate(blocks):
        for j in range(i+1,len(blocks)):
            b = blocks[j]
            if b.first-a.last>hz*config.horizon:
                break
            if a.last<b.first and lifted.feasible(a.points[-1],b.points[0],hz,config):
                arcs.add((i,j))
    return sorted(arcs)
