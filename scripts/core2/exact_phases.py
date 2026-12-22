"""Q04. Dựng lại điểm chung từ vị trí khóa trước, độc lập với windows.sweep."""
from dataclasses import dataclass
import hashlib

from . import gate, runtime, pairing_seal


FIELDS = ("unknown", "missing", "unpaired", "other", "same")


def digest_rows(values):
    return runtime.digest([[row[k] for k in FIELDS] for row in values])


@dataclass(frozen=True)
class Proof:
    common: int
    lost: int
    new: int
    intersection: str
    control: str
    candidate: str
    all_points: str
    reference: str


@dataclass
class Bank:
    eligible: object
    counts: object
    horizon: int
    reference: str


def bank(truth, rows, hits, horizon, identity):
    import numpy as np
    persons = {v:i for i,v in enumerate(sorted({q["id"] for f in truth for q in f}))}
    gids = {v:i for i,v in enumerate(sorted({q["id"] for f in rows for q in f}))}
    n = len(rows)
    gate.require(0 < horizon < n and len(truth) == len(hits) == n and persons and identity, "Sai chiều đầu vào")
    present = np.zeros((n,len(persons)), dtype=bool)
    attached = np.full_like(present, -1, dtype=np.int32)
    owner = np.full((n,len(gids)), -1, dtype=np.int32)
    for t, (ref, row, match) in enumerate(zip(truth, rows, hits, strict=True)):
        for p in ref:
            v = persons[p["id"]]
            gate.require(not present[t,v], "Lặp người tham chiếu")
            present[t,v] = True
        for p in row:
            g = gids[p["id"]]
            gate.require(owner[t,g] == -1, "Lặp mã dự đoán")
            owner[t,g] = -2
        for j, target in match.items():
            g, v = gids[row[j]["id"]], persons[target]
            gate.require(present[t,v] and attached[t,v] == -1 and owner[t,g] == -2, "Sai ghép sàn")
            attached[t,v] = g
            owner[t,g] = v
    valid = attached[:-horizon] >= 0
    totals = np.zeros((*valid.shape, len(FIELDS)), dtype=np.int32)
    times, persons_at = np.nonzero(valid)
    lag = np.arange(1,horizon+1)
    for i in range(0,len(times),2048):
        t, who = times[i:i+2048], persons_at[i:i+2048]
        active = attached[t,who]
        after = t[:,None]+lag
        label = present[after,who[:,None]]
        guest = owner[after,active[:,None]]
        states = (~label, label & (guest == -1), label & (guest == -2),
                  label & (guest >= 0) & (guest != who[:,None]), label & (guest == who[:,None]))
        for col, mask in enumerate(states):
            totals[t,who,col] = mask.sum(axis=1)
    gate.require(np.all(totals.sum(axis=2) == valid*horizon), "Tổng cửa sổ không khớp")
    return Bank(valid, totals, horizon, identity)


def aggregate(item, starts):
    import numpy as np
    h = item.horizon
    gate.require(starts.shape == item.eligible.shape and not np.any(starts & ~item.eligible), "Sai điểm đầu")
    counts = (item.counts*starts[:,:,None]).sum(axis=1)
    rows = np.pad(counts, ((0, -len(counts) % h), (0, 0))).reshape(-1, h, len(FIELDS)).sum(axis=0)
    return [dict(zip(FIELDS, row, strict=True)) for row in rows.tolist()]


def mask_sha(reference, mask):
    import numpy as np
    gate.require(mask.ndim == 2 and mask.dtype == np.bool_ and reference, "Mặt nạ không hợp lệ")
    return hashlib.sha256(reference.encode()+str(mask.shape).encode()+np.packbits(mask).tobytes()).hexdigest()


def compare(left, right):
    gate.require(left.reference == right.reference and left.horizon == right.horizon
                 and left.eligible.shape == right.eligible.shape, "Khác phiên cửa sổ")
    a,b = left.eligible,right.eligible
    mask = a & b
    digest = mask_sha(left.reference, mask)
    return Proof(int(mask.sum()),int((a & ~b).sum()),int((b & ~a).sum()),digest,
                 digest_rows(aggregate(left,mask)),digest_rows(aggregate(right,mask)),
                 digest_rows(aggregate(right,b)),digest_rows(aggregate(left,a)))


def validate(proof, row, reference):
    gate.require(isinstance(proof, Proof) and bool(proof.intersection)
                 and proof.intersection == row.get("commonSHA")
                 and (proof.common,proof.lost,proof.new) == (row["common"],row["lostStarts"],row["newStarts"])
                 and proof.control == digest_rows(row["controlCommon"])
                 and proof.candidate == digest_rows(row["candidateCommon"])
                 and proof.all_points == digest_rows(row["allPhases"])
                 and proof.reference == digest_rows(reference["allPhases"]), "Sai chính xác tập điểm đầu")


def swept(key, horizon, control, trial):
    """Dựng lại S02 bằng đúng hai bảng và chính mặt nạ dùng khi quét."""
    from . import windows
    a, b = control[1], trial[1]
    gate.require(a.shape == b.shape and 0 < horizon < len(a), "Sai bảng pha")
    common = (a >= 0) & (b >= 0)
    stamp = mask_sha(key, common[:-horizon])
    checks = tuple(digest_rows(windows.sweep(t, horizon, subset))
                   for t, subset in ((control, common), (trial, common), (trial, None)))
    gate.require(stamp == mask_sha(key, common[:-horizon]), "Mặt nạ thay đổi khi quét")
    return stamp, checks


def bind(row, proof, replay):
    stamp, checks = replay
    gate.require(stamp == proof.intersection and row.get("commonSHA", stamp) == stamp
                 and checks == (proof.control, proof.candidate, proof.all_points)
                 and checks == tuple(digest_rows(row[k]) for k in ("controlCommon", "candidateCommon", "allPhases")),
                 "Khác giao điểm đầu hoặc số liệu khi quét lại")
    return dict(row, commonSHA=stamp), proof


class Audit:
    """Dùng một phiên tại một thời điểm, chỉ lưu dấu băm khi lặp dự đoán giống hệt."""
    def __init__(self, key, inputs, rows, prediction, *, verify_xy=False):
        self.key = key
        self.hz = inputs[0]["fps"]
        self.truth = inputs[1]
        self.verify_xy = verify_xy
        self.mappings = {}
        self.left, self.control = self._bank(rows, prediction)
        self.cache = {prediction:self._proof(self.left, self.control)}

    def _bank(self, rows, prediction):
        from . import score
        pairs = [score.metric.audit.matches(row, ref, t)
                 for t,(row,ref) in enumerate(zip(rows,self.truth,strict=True))]
        self.mappings[prediction] = pairing_seal.pin(self.key, self.truth, rows, pairs, xy=self.verify_xy)
        from . import windows
        return bank(self.truth, rows, pairs, self.hz*10, self.key), windows.tables(rows, self.truth, pairs)

    def _proof(self, other, trial):
        return compare(self.left, other), swept(self.key, self.hz*10, self.control, trial)

    def check(self, rows, prediction, row):
        # prediction đã được kiểm SHA ở runtime.verify trước khi vào sổ.
        if prediction not in self.cache:
            self.cache[prediction] = self._proof(*self._bank(rows, prediction))
        result = bind(row, *self.cache[prediction])
        gate.require(row.get("pairsSHA")==self.mappings[prediction],"Sai cặp ghép dù tổng giống nhau")
        return result
