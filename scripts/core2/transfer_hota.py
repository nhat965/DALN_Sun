"""Đối chiếu TrackEval đã kiểm băm mã nguồn với hai phép đo tại máy."""
from functools import lru_cache
from pathlib import Path

from . import runtime, transfer_check as qa

FIXTURE = "27807d6dedf358b79a36fa6e9bb0a193a09a45dc2bf28ee4a8f8d4e2b3b795bc"
SOURCE = "5d1db898f6714d167290bfec156aed22fe7ba4ec6371f54541a1822698c7f78a"
REV = "12c8791b303e0a0b50f753af204249e622d0281a"
DENSE = "098be1dff91c6cb98b4197a2975d4f82232c210b7b4de4c7049c0467583f983e"
EPS = 1e-10


@lru_cache(maxsize=1)
def metrics():
    import numpy as np
    import scipy
    from scripts import mot17_trackeval_compat as compat, dense_hota
    proof = runtime.verify(compat.CACHE/"fixture-v1.json",FIXTURE)
    qa.check(proof["status"]=="PASSED" and proof["runtime"]=={"numpy":np.__version__,"scipy":scipy.__version__}
             and compat.COMMIT==REV and compat.SOURCE_PIN==SOURCE and runtime.pin(Path(dense_hota.__file__))==DENSE
             and proof["compatibilityModuleSha256"]==runtime.pin(Path(compat.__file__)),"Sai môi trường TrackEval")
    package = compat.prepare_modules(namespace="smartstore_research_ext_d6")
    qa.check(package.diffSha256==proof["compatibilityDiffSha256"],"Lệch bản tương thích NumPy")
    options = {"THRESHOLD":.5,"PRINT_CONFIG":False}
    return package.hota(),package.identity(dict(options)),package.clear(dict(options))


def data(frames):
    """Mỗi dòng là một camera và mốc. Duy trì cùng namespace trong phạm vi phép đo."""
    import numpy as np
    out = dict(gt_ids=[],tracker_ids=[],similarity_scores=[],num_timesteps=len(frames))
    ga,pa = {},{}
    def encode(xs,table):
        if len(xs)!=len(set(xs)):
            raise ValueError("Lặp ID trong một ảnh")
        return np.array([table.setdefault(k,len(table)) for k in xs],dtype=int)
    for gt,pred,m in frames:
        if m.shape!=(len(gt),len(pred)) or not np.isfinite(m).all() or (m<0).any() or (m>1).any():
            raise ValueError("Sai ma trận IoU")
        out["gt_ids"].append(encode(gt,ga))
        out["tracker_ids"].append(encode(pred,pa))
        out["similarity_scores"].append(m)
    out.update(num_gt_ids=len(ga),num_tracker_ids=len(pa),num_gt_dets=sum(map(len,out["gt_ids"])),
               num_tracker_dets=sum(map(len,out["tracker_ids"])))
    qa.check(out["num_gt_dets"]>0,"Tập không có tham chiếu hộp")
    return out


def overlap(ref,boxes):
    """Diện tích liên tục theo XYXY, không thêm 1 tại biên."""
    import numpy as np
    ref,boxes = (np.asarray(a,dtype=float).reshape(-1,4) for a in (ref,boxes))
    for a in (ref,boxes):
        if not np.isfinite(a).all() or (a[:,:2] > a[:,2:]).any():
            raise ValueError("Hộp không hợp lệ")
    lo = np.maximum(ref[:,None,:2],boxes[None,:,:2])
    hi = np.minimum(ref[:,None,2:],boxes[None,:,2:])
    hit = np.maximum(0.,hi-lo).prod(axis=2)
    den = (ref[:,2:]-ref[:,:2]).prod(axis=1)[:,None]+(boxes[:,2:]-boxes[:,:2]).prod(axis=1)-hit
    return np.divide(hit,den,out=np.zeros_like(hit),where=den>0.)


def evaluate(frames,prior,*,temporal=True,independent=True):
    """Trả cả kết quả từng alpha để combine_sequences giữ đúng trọng số."""
    import numpy as np
    h,identity,clear = metrics()
    payload = data(frames)
    qa.check((payload["num_gt_dets"],payload["num_tracker_dets"])==
             (prior["reference"],prior.get("active",prior.get("observed"))),"Khác số hộp")
    ids = identity.eval_sequence(payload)
    qa.check(all(ids[k]==prior[k] for k in ("IDTP","IDFP","IDFN")) and
             abs(ids["IDF1"]-prior["IDF1"])<EPS,"TrackEval khác BOX-T về danh tính")
    hota = h.eval_sequence(payload)
    if independent:
        from scripts import dense_hota
        check = dense_hota._metrics(frames)
        for key in ("HOTA","DetA","AssA","HOTA_TP","HOTA_FN","HOTA_FP"):
            verify = [r[key.removeprefix("HOTA_")] for r in check["perAlpha"]]
            qa.check(np.allclose(hota[key],verify,atol=EPS,rtol=0),"TrackEval khác công thức độc lập "+key)
    return hota,ids,(clear.eval_sequence(payload) if temporal else None)


def summary(parts):
    h,i,c = parts
    result = {k:float(h[k].mean()) for k in ("HOTA","DetA","AssA","LocA","DetRe","DetPr","AssRe","AssPr")}
    result.update({k:int(i[k]) for k in ("IDTP","IDFP","IDFN")})
    result.update({k:float(i[k]) for k in ("IDF1","IDP","IDR")})
    if c is not None:
        result.update({k:int(c[k]) for k in ("CLR_TP","CLR_FP","CLR_FN","IDSW","Frag")})
        result.update(MOTA=float(c["MOTA"]))
        qa.check(result["CLR_TP"]+result["CLR_FP"]==result["IDTP"]+result["IDFP"] and
                 result["CLR_TP"]+result["CLR_FN"]==result["IDTP"]+result["IDFN"],"CLEAR đổi mẫu số")
    return result


def combine(parts):
    if not parts or any(v[2] is None for v in parts.values()):
        raise ValueError("Chỉ kết hợp các chuỗi đơn camera hợp lệ")
    return summary(tuple(m.combine_sequences({k:v[j] for k,v in parts.items()}) for j,m in enumerate(metrics())))


def compare_order(frames,parts,width):
    """Đổi thứ tự camera cùng mốc không thể sinh ra bằng chứng đổi ID."""
    import numpy as np
    if len(frames)%width or parts[2] is not None:
        raise ValueError("Thiếu góc ở một mốc hoặc lẫn thứ tự thời gian")
    rev = [p for i in range(0,len(frames),width) for p in reversed(frames[i:i+width])]
    alt = evaluate(rev,dict(summary(parts),reference=parts[1]["IDTP"]+parts[1]["IDFN"],
                            observed=parts[1]["IDTP"]+parts[1]["IDFP"]),temporal=False,independent=False)
    for a,b in zip(parts[:2],alt[:2],strict=True):
        qa.check(all(np.allclose(a[k],b[k],atol=EPS,rtol=0) for k in a),"Đổi kết quả khi đảo thứ tự góc")
