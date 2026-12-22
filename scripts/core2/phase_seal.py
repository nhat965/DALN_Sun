"""R21. Niêm phong mặt nạ ngay khi quét lại, không sửa bộ tính điểm S02 lịch sử."""
from . import exact_phases, gate, windows, pairing_seal


def compare(key, rows, inputs, control):
    """Băm mọi cặp từ Phase 2 trước khi quét. Kiểm riêng từ tọa độ trong Audit."""
    meta, truth, _, tags = inputs
    summary, matches, _, _ = windows.score.metric.metric(rows, *inputs)
    mapped = pairing_seal.pin(key,truth,rows,matches)
    table = windows.tables(rows, truth, matches)
    h = 10*meta["fps"]
    a, b = control[1] >= 0, table[1] >= 0
    gate.require(a.shape == b.shape and h < len(b), "Lệch chiều mốc")
    meet = a & b
    meet.setflags(write=False)
    starts = meet[:-h]
    stamp = exact_phases.mask_sha(key, starts)
    left = windows.sweep(control, h, meet)
    right = windows.sweep(table, h, meet)
    after = windows.sweep(table, h)
    gate.require(stamp == exact_phases.mask_sha(key, starts), "Đổi mặt nạ giữa hai lần quét")
    row = dict(commonSHA=stamp, pairsSHA=mapped, allPhases=after, controlCommon=left, candidateCommon=right,
               recovery=windows.gaps(rows, matches, tags),
               assessed=windows.prior.assessment(left, right),
               anyWorse=sum(x["missing"] < y["missing"] or x["other"] < y["other"]
                            for x, y in zip(left, right, strict=True)),
               common=int(starts.sum()), lostStarts=int((a & ~b)[:-h].sum()), newStarts=int((b & ~a)[:-h].sum()))
    gate.require(all(after[0][k] == summary["metrics"]["known_"+k] for k in windows.FIELDS[1:]),
                 "Sai pha chính khi quét")
    return row


def same_payload(fresh, prior):
    stamps = ("commonSHA","pairsSHA")
    gate.require(all(fresh.get(k) for k in stamps) and
                 fresh == {**{k:fresh[k] for k in stamps}, **prior},"Lệch kết quả quét so với S02")


class Certified:
    """Bản quét lại và bản ma trận phải khớp cả SHA và tổng, chưa chứng thực mặt nạ của dữ liệu cũ."""
    def __init__(self, key, inputs, rows, prediction, *, verify_xy=False):
        self.key = key
        self.inputs = inputs
        self.audit = exact_phases.Audit(key, inputs, rows, prediction, verify_xy=verify_xy)
        _, matches, _, _ = windows.score.metric.metric(rows, *inputs)
        gate.require(self.audit.mappings[prediction]==pairing_seal.pin(key,inputs[1],rows,matches),
                     "Lệch cặp ghép ở đối chứng")
        self.control = windows.tables(rows, inputs[1], matches)
        self.cache = {}

    def check(self, rows, prediction, prior):
        if prediction not in self.cache:
            current = compare(self.key, rows, self.inputs, self.control)
            gate.require(current.get("commonSHA"), "Chưa ghi dấu mốc mới")
            self.cache[prediction] = self.audit.check(rows, prediction, current)
        current, proof = self.cache[prediction]
        same_payload(current, prior)
        return current, proof
