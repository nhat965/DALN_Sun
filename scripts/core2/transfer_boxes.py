"""EXT-D5. Kiểm định đa góc bằng hộp. Không phụ thuộc ghép sàn của bộ chấm."""
from collections import Counter
from itertools import combinations

from . import transfer_trace as trace, transfer_check as qa
from scripts import box_tracking as box

np = box.np


def ratio(a,b):
    return a/b if b else None


def assignment(support,gt,pred,control=False):
    """Hai cách tính IDTP, một nghiệm trên toàn camera × thời gian cùng phiên."""
    aa,bb = ({k:i for i,k in enumerate(bank)} for bank in (gt,pred))
    m = np.zeros((len(gt),len(pred)),np.int64)
    for (actor,gid),value in support.items():
        if value <= 0 or value > min(gt[actor],pred[gid]):
            raise ValueError("Cặp hỗ trợ không khớp độ dài")
        m[aa[actor],bb[gid]] = value
    score = int(m[box.linear_sum_assignment(m,maximize=True)].sum())
    n,p = gt.total(),pred.total()
    if control:
        # Cột giả riêng cho người không ghép. Mặc định phạt toàn bộ dự đoán.
        # Cạnh thật trả lại chi phí dự đoán của cột và hai lần số khớp.
        from scipy.sparse import csr_matrix
        from scipy.sparse.csgraph import min_weight_full_bipartite_matching
        # Trừ hằng số theo hàng không đổi nghiệm. Dùng chi phí dương cho cạnh giả.
        r,c,w = [],[],[]
        for i,length in enumerate(gt.values()):
            r.append(i)
            c.append(len(pred)+i)
            w.append(2*length+1)
        for (actor,gid),value in support.items():
            r.append(aa[actor])
            c.append(bb[gid])
            w.append(2*(gt[actor]-value)+1)
        if gt:
            sparse = csr_matrix((w,(r,c)),shape=(len(gt),len(gt)+len(pred)))
            rr,cc = min_weight_full_bipartite_matching(sparse)
            error = int(sparse[rr,cc].sum())-len(gt)-n+p
        else:
            error = p
        qa.check(error == n+p-2*score, "Sai tổng chi phí ghép danh tính")
    return dict(reference=n,observed=p,IDTP=score,IDFP=p-score,IDFN=n-score,
                IDF1=ratio(2*score,n+p),IDP=ratio(score,p),IDR=ratio(score,n))


def tally(gt,boxes):
    """Mọi cặp đủ IoU có thể hỗ trợ ID. Chỉ dùng ghép từng khung khi đếm đổi mã."""
    if not len(gt) or not len(boxes):
        return []
    mins = np.maximum(gt[:,None,:2],boxes[None,:,:2])
    maxs = np.minimum(gt[:,None,2:],boxes[None,:,2:])
    inter = np.maximum(maxs-mins,0.).prod(axis=2)
    area = lambda a: (a[:,2:]-a[:,:2]).prod(axis=1)
    union = area(gt)[:,None]+area(boxes)[None,:]-inter
    return [(int(i),int(j)) for i,j in zip(*np.where((union>0) & (inter >= union*.5)),strict=True)]


def keys(pred,projected):
    """Tra mã theo nguồn camera/local đã khóa. Thiếu hộp do phép chiếu là một quyết định riêng."""
    result = []
    for frame,allowed in zip(pred,projected,strict=True):
        owners = {}
        for p in frame:
            for c,k in p["sources"]:
                if (c,k) in owners:
                    raise ValueError("Lặp quan sát")
                owners[c,k] = p["id"]
        if owners.keys()!=allowed or len({(c,g) for (c,k),g in owners.items()}) != len(owners):
            raise ValueError("Khác tập quan sát hoặc mã không đơn trị trong góc")
        result.append(owners)
    return result


def xyxy(row):
    return np.clip(np.array(row,dtype=float).reshape(-1,4),0,[640,360,640,360])


def prepare(c,local,refs,projected):
    packed = []
    for frame,ann,allowed in zip(local,refs,projected,strict=True):
        names = list(ann[c])
        ref = xyxy(list(ann[c].values()))
        series = [z for z in frame if allowed is None or (c,z[0]) in allowed]
        tokens = [(c,p[0]) for p in series]
        boxes = xyxy([p[1:5] for p in series])
        if len(set(tokens))!=len(tokens) or not np.isfinite(boxes).all():
            raise ValueError("Sai hộp")
        frame_hits = box.fit.tr.match(ref,boxes)
        packed.append((names,ref,tokens,boxes,tally(ref,boxes),frame_hits))
    return packed


def camera(packed,owners):
    gt,pred,support,counts = Counter(),Counter(),Counter(),Counter()
    old,records = {},[]
    for t,((names,ref,tokens,boxes,all_pairs,hits),keys_at_t) in enumerate(zip(packed,owners,strict=True)):
        ids = [keys_at_t[z] if keys_at_t is not None else z for z in tokens]
        if len(set(ids)) != len(ids):
            raise ValueError("Mã lặp trong ảnh")
        gt.update(names)
        pred.update(ids)
        support.update((names[i],ids[j]) for i,j in all_pairs)
        records.append((names,ref,np.empty((0,4)),dict(zip(ids,boxes,strict=True))))
        for i,j in hits:
            actor,gid = names[i],ids[j]
            if actor in old:
                u,prev = old[actor]
                key = "adjacent" if u==t-1 else "gap"
                counts[key] += 1
                counts[key+"Changes"] += int(prev != gid)
            old[actor] = t,gid
    s = assignment(support,gt,pred)
    official = box._metrics(records)
    qa.check(all(s[k] == official[k] for k in ("IDTP","IDFP","IDFN","IDF1","reference"))
             and official["IDSW"] == counts["adjacentChanges"]+counts["gapChanges"]
             and official["active"] == s["observed"] and not official["ignored"],"Khác kết quả BOX-T")
    extras = {k:official[k] for k in ("tp","fp","fn","IDSW","Frag","MOTA")}
    extras.update({k:counts[k] for k in ("adjacent","adjacentChanges","gap","gapChanges")})
    return dict(s,**extras),(support,gt,pred)


def combine(parts,control=False):
    banks = (Counter(),Counter(),Counter())
    for triple in parts:
        for bank,partial in zip(banks,triple,strict=True):
            bank.update(partial)
    return assignment(*banks,control=control)


def measure(rows,streams,refs,projected):
    """Hộp trước chiếu, sau chiếu và toàn cục. ByteTrack giữ namespace từng góc."""
    cameras = tuple(streams)
    packs = {c:prepare(c,streams[c][0],refs,projected) for c in cameras}
    before = {c:prepare(c,streams[c][0],refs,[None]*len(refs)) for c in cameras}
    results = {}
    for arm in ("local_all","local_projected",*rows):
        owners = [None]*len(refs) if arm not in rows else keys(rows[arm],projected)
        table = before if arm=="local_all" else packs
        detail = {c:camera(table[c],owners) for c in cameras}
        overall = combine([p[1] for p in detail.values()],True)
        single = sum(m[0]["IDTP"] for m in detail.values())
        qa.check(overall["IDTP"]<=single,"Ghép chung tốt hơn cận ghép riêng")
        omitted = {c:combine([p[1] for i,p in detail.items() if c!=i]) for c in cameras}
        metrics = {k:sum(p[0][k] for p in detail.values()) for k in
                   ("tp","fp","fn","IDSW","Frag","adjacent","adjacentChanges","gap","gapChanges")}
        results[arm] = dict(**overall,**metrics,viewIDTP=single,
                            viewIDF1=ratio(2*single,overall["observed"]+overall["reference"]),
                            cameras={k:p[0] for k,p in detail.items()},excludeInScoring=omitted)
        print(arm,overall["IDTP"],overall["IDF1"],metrics["IDSW"],flush=True)
    base = results["local_projected"]
    for arm in rows:
        for k in ("tp","fp","fn","observed","reference","adjacent","gap"):
            qa.check(results[arm][k]==base[k],"Không giữ nguyên hộp hoặc cơ hội")
    return results


def cross_check(rows,streams,refs,data):
    """Kiểm độc lập D16 bằng ghép trên từng cặp nguồn. Không dựa vào mã để suy ra nhãn."""
    result = {k:{key:Counter() for key in ("duel","K01R","R0_live","R1_live")}
              for k in ("mutual","stable")}
    for t,frame in enumerate(refs):
        tags,stable = {},{}
        for c,ref in frame.items():
            by_id,states = trace.pair_index.ballot_table(streams[c][0][t],ref)
            for key,actor in by_id.items():
                if data[t][c,key].sample.xy is None:
                    continue
                tags[c,key] = actor
                if states[key]=="stable":
                    stable[c,key] = actor
        for rule,bank in (("mutual",tags),("stable",stable)):
            for arm,counts in result[rule].items():
                owners = {tuple(z):p["id"] for p in rows[arm][t] for z in p["sources"]}
                counts["knownKept"] += len(bank)
                for a,b in combinations(bank,2):
                    same = bank[a]==bank[b]
                    merged = owners[a]==owners[b]
                    if same or merged:
                        counts["tp" if same and merged else "fp" if merged else "fn"] += 1
    return result
