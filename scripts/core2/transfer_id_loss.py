"""D26. Phân tích tổng IDTP tại ghép gốc, gồm các nghiệm tối ưu đồng hạng."""
from collections import Counter
from math import isclose

from . import transfer_check as qa

POLICY = qa.REPORT/"EXTERNAL_ID_LOSS_PROTOCOL.md"
ARMS = ("duel","K01R","K14R","K19","duel_K19")
CONTRASTS = (("duel","K01R"),("duel","K14R"),("duel","K19"),("duel","duel_K19"),("K14R","K19"))


def bounds(support):
    """Gán tối đa tổng rồi tối ưu riêng từng hàng mà không làm thay đổi tổng."""
    import numpy as np
    from scipy.optimize import linear_sum_assignment
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import min_weight_full_bipartite_matching
    a = np.asarray(support)
    qa.check(a.ndim==2 and a.shape[0]>0 and a.dtype.kind in "iu" and np.all(a>=0),
             "Ma trận hỗ trợ sai miền")
    a = a.astype(np.int64)
    n,m = a.shape
    best = int(a[linear_sum_assignment(a,maximize=True)].sum())
    r,c = np.nonzero(a)
    v = a[r,c]
    # Thêm cột riêng cho mỗi hàng không gán, mọi nghiệm có cùng số cạnh và cùng hằng cộng.
    base = int(v.max(initial=0))+1
    qa.check(n*base*(base+1)<2**52,"Trọng số quá lớn")
    row = np.concatenate((r,np.arange(n)))
    col = np.concatenate((c,m+np.arange(n)))

    def solve(values):
        cost = np.concatenate((values+1,np.ones(n,dtype=np.int64)))
        matrix = csr_matrix((cost,(row,col)),shape=(n,m+n))
        rr,cc = min_weight_full_bipartite_matching(matrix,maximize=True)
        qa.check(len(rr)==n,"Gán không đủ hàng")
        keep = cc<m
        assignment = np.zeros(n,dtype=np.int64)
        assignment[rr[keep]] = a[rr[keep],cc[keep]]
        return assignment

    lo,hi,dropped = [],[],[]
    for k in range(n):
        row_v = v*(r==k)
        if not row_v.any():
            lo.append(0)
            hi.append(0)
            dropped.append(best)
            continue
        left,right = solve(base*v-row_v),solve(base*v+row_v)
        qa.check(int(left.sum())==int(right.sum())==best and left[k]<=right[k],"Đổi nghiệm tối ưu")
        lo.append(int(left[k]))
        hi.append(int(right[k]))
        # Bỏ hỗ trợ của hàng k, chỉ cộng điểm từ các hàng được giữ lại.
        solution = solve(v-row_v)
        without = int(solution.sum()-solution[k])
        qa.check(best-lo[-1]<=without<=best,"Sai chiều khi bỏ một hàng")
        dropped.append(without)
    return best,lo,hi,dropped


def analyze(samples,expected):
    """Các cặp đầu vào theo đúng giao thức sàn hoặc hộp, cho phép nhiều đối tượng đủ IoU."""
    import numpy as np
    lengths,seen,links = Counter(),Counter(),Counter()
    columns = {}
    predicted = 0
    for labels,outputs,edges in samples:
        qa.check(len(labels)==len(set(labels)) and len(outputs)==len(set(outputs)),"Lặp mã ở một mốc")
        lengths.update(labels)
        for k in outputs:
            columns.setdefault(k,len(columns))
        predicted += len(outputs)
        pairs = list(edges)
        qa.check(len(pairs)==len(set(pairs)) and all(0<=i<len(labels) and 0<=j<len(outputs)
                 for i,j in pairs),"Cạnh lặp hoặc ngoài miền")
        seen.update({labels[i] for i,_ in pairs})
        links.update((labels[i],outputs[j]) for i,j in pairs)
    actors = {k:i for i,k in enumerate(lengths)}
    a = np.zeros((len(actors),len(columns)),dtype=np.int64)
    for (p,k),count in links.items():
        a[actors[p],columns[k]] = count
    score,lo,hi,drop = bounds(a)
    n,h = lengths.total(),seen.total()
    single = a.max(axis=1,initial=0)
    m = int(single.sum())
    idf1 = 2*score/(n+predicted)
    qa.check((n,predicted)==expected[:2] and isclose(idf1,expected[2],abs_tol=1e-12) and
             (expected[3] is None or score==expected[3]),"Không tái lập điểm danh tính")
    qa.check(score<=m<=h<=n and all(hi[i]<=single[i]<=seen[k]<=lengths[k] for k,i in actors.items()),
             "Phân rã không hợp lệ")
    summary = dict(reference=n,predicted=predicted,people=len(actors),issued=len(columns),
                   supported=h,independent=m,IDTP=score,IDF1=idf1,unsupported=n-h,scattered=h-m,
                   competing=m-score,ambiguous=sum(x!=y for x,y in zip(lo,hi,strict=True)),
                   none=len(actors)-len(seen),noCredit=sum(y==0 for y in hi))
    # Bảng tra chỉ tồn tại trong RAM.
    private = {k:(lengths[k],lo[i],hi[i],drop[i]) for k,i in actors.items()}
    return summary,private


def compare(before,after):
    old,x = before
    new,y = after
    qa.check(x.keys()==y.keys() and x,"Sai tập người")
    result = Counter(improved=0,worse=0,tied=0,uncertain=0)
    omit = []
    for k,(length,l,h,d) in x.items():
        size,u,v,f = y[k]
        qa.check(length==size,"Thay quỹ đạo")
        result["improved" if u>h else "worse" if v<l else "tied" if l==h==u==v else "uncertain"] += 1
        omit.append(f-d)
    delta = new["IDTP"]-old["IDTP"]
    effects = {k:old[k]-new[k] for k in ("unsupported","scattered","competing")}
    qa.check(sum(effects.values())==delta,"Sai tổng chênh IDTP")
    return dict(result,deltaIDTP=delta,deltaIDF1=new["IDF1"]-old["IDF1"],
                minOmit=min(omit),maxOmit=max(omit),**{"saved_"+k:v for k,v in effects.items()})


def session(by_arm):
    qa.check(set(by_arm)==set(ARMS),"Thiếu nhánh phân bổ")
    return dict(arms={k:d[0] for k,d in by_arm.items()},contrasts=[
        dict(parent=a,arm=b,**compare(by_arm[a],by_arm[b])) for a,b in CONTRASTS])


def floor(scoring,seq,truth,inside,official):
    def samples(data):
        for t,(gt,frame) in enumerate(zip(truth,data,strict=True)):
            rows = [v for v in frame if inside(v)]
            actors = [v["id"] for v in gt]
            edges = [(actors.index(p),j) for j,p in scoring.core30_train.matches(rows,gt,t).items()]
            yield actors,[v["id"] for v in rows],edges
    bank = {}
    for a in ARMS:
        old = official[a]
        item = analyze(samples(seq[a]),(old["reference"],old["predicted"],old["idf1"],old["idtp"]))
        qa.check(item[0]["supported"]==old["tp"],"Khác số khớp sàn")
        bank[a] = item
    return session(bank)


def box(frames,old):
    import numpy as np
    def samples():
        for ids,keys,scores in frames:
            qa.check(scores.shape==(len(ids),len(keys)) and np.isfinite(scores).all(),"Sai ma trận IoU")
            yield list(ids),list(keys),zip(*np.nonzero(scores>=.5),strict=True)
    if "IDTP" in old:
        expected = old["reference"],old["retained"],old["IDF1"],old["IDTP"]
    else:
        expected = old["referenceObservations"],old["retainedPredictedObservations"],old["IDF1"],None
    return analyze(samples(),expected)
