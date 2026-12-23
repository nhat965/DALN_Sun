"""EXT-D7. Hai đầu khớp cùng người và camera, cố định trước khi mở mã dự đoán."""
from collections import Counter, defaultdict
from dataclasses import dataclass

from . import transfer_check as qa


@dataclass(frozen=True,slots=True)
class Pair:
    actor: str
    start: int
    stop: int
    left: tuple
    right: tuple
    rule: str
    support: str
    bridge: bool
    present: bool

    @property
    def kind(self):
        return "adjacent" if self.stop==self.start+1 else "gap"

    @property
    def local(self):
        return "kept" if self.left==self.right else "changed"


def pairs(hits,refs):
    """Lọc trên cặp gốc. Không tạo cặp mới khi hai đầu không qua kiểm độ nhạy."""
    others = [{},{}]
    for t,frame in enumerate(hits):
        for c,actors in frame.items():
            for actor,(token,strong) in actors.items():
                qa.check(actor in refs[t][c] and token[0]==c,"Ghép sai camera hoặc người")
                others[0].setdefault((t,actor),set()).add(c)
                if strong:
                    others[1].setdefault((t,actor),set()).add(c)
    previous = {}
    for t,frame in enumerate(hits):
        for c,actors in frame.items():
            for actor,(key,ok) in actors.items():
                before = previous.get((c,actor))
                previous[c,actor] = t,key,ok
                if not before:
                    continue
                u,old,was_ok = before
                for i,rule in enumerate(("full","stable")):
                    if i and not (ok and was_ok):
                        continue
                    cams = [others[i].get((k,actor),set())-{c} for k in range(u,t+1)]
                    shared = bool(set.intersection(*cams))
                    middle = cams[1:-1]
                    observed = ("adjacent" if not middle else "all" if all(middle)
                                else "some" if any(middle) else "none")
                    present = all(actor in refs[k][c] for k in range(u+1,t))
                    yield Pair(actor,u,t,old,key,rule,observed,shared,present)


def groups(items):
    """Tách riêng các lát cắt có giao nhau và phân hoạch không giao nhau."""
    index = defaultdict(list)
    for z in items:
        key = z.rule,z.kind
        index[key+("total","all")].append(z)
        index[key+("camera",str(z.left[0]))].append(z)
        index[key+("local",z.local)].append(z)
        index[key+("bridge",str(int(z.bridge)))].append(z)
        if z.kind=="gap":
            index[key+("support",z.support)].append(z)
            index[key+("present",str(int(z.present)))].append(z)
            index[key+("joint",z.local+"_"+z.support+"_"+str(int(z.bridge)))].append(z)
    return index


def diff(links,base,other):
    # Không dùng tên ID để ghép giữa hai nhánh.
    by_actor = Counter()
    both = new = fixed = unchanged = 0
    for z in links:
        old = base[z.start][z.left]!=base[z.stop][z.right]
        now = other[z.start][z.left]!=other[z.stop][z.right]
        both += int(old and now)
        new += int(now and not old)
        fixed += int(old and not now)
        unchanged += int(not old and not now)
        by_actor[z.actor] += int(now)-int(old)
    qa.check(both+new+fixed+unchanged==len(links) and by_actor.total()==new-fixed,"Lệch bảng ghép đôi")
    return dict(opportunities=len(links),before=both+fixed,after=both+new,both=both,appeared=new,
                stopped=fixed,neither=unchanged,people=len(by_actor),
                worse=sum(v>0 for v in by_actor.values()),improved=sum(v<0 for v in by_actor.values()),
                unchanged=sum(v==0 for v in by_actor.values()))


def comparison(index,base,other,views,detail):
    rows = []
    for (rule,kind,axis,value),items in sorted(index.items()):
        if not detail and axis!="total":
            continue
        rows.append(dict(rule=rule,kind=kind,axis=axis,value=value,**diff(items,base,other)))
        if detail and axis=="total":
            for c in views:
                subset = [z for z in items if z.left[0]!=c]
                rows.append(dict(rule=rule,kind=kind,axis="omit",value=str(c),**diff(subset,base,other)))
    return rows
