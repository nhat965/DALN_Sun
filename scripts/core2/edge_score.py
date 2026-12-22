"""Đo chất lượng cạnh ngoài recording sau niêm phong, trên cùng mẫu đủ phiếu D16."""
import argparse
from pathlib import Path

from scripts.core2 import approvals, evidence, score, runtime, edge_model
from packages.core2 import link
from scipy.special import expit

np = score.np


def calibration(z, labels):
    if (z.ndim != 1 or len(z) == 0 or labels.shape != z.shape or not np.isfinite(z).all()
            or not np.isin(labels, (0., 1.)).all()):
        raise ValueError("Dữ liệu chấm cạnh sai")
    p = expit(z)
    idx = np.minimum((p*10).astype(int), 9)
    bins = []
    gap = 0.
    for k in range(10):
        selected = idx == k
        if not selected.any():
            continue
        empirical = float(labels[selected].mean())
        prob = float(p[selected].mean())
        n = int(selected.sum())
        bins.append(dict(bin=k, n=n, score=prob, fraction=empirical))
        gap += n*abs(prob-empirical)
    yes, positive = z > 0, labels == 1.
    return dict(logLoss=float(np.mean(np.logaddexp(0, z)-labels*z)), brier=float(np.mean((p-labels)**2)),
                meanCalibrationGap=gap/len(p), bins=bins, n=len(p), tp=int((yes & positive).sum()),
                fp=int((yes & ~positive).sum()), fn=int((~yes & positive).sum()), tn=int((~yes & ~positive).sum()))


def run(a01, folder, pin, out):
    seal, _ = score.validate(a01, folder, pin, "core2")
    spec = dict(pin=pin, code=runtime.pin(Path(__file__)), upstream=score.settings(), proxy="D16")
    spec["checks"] = {m.__name__: runtime.pin(Path(m.__file__)) for m in (approvals, evidence, edge_model)}
    cfg = seal["config"]
    if (not edge_model.valid_config(cfg["upstream"]) or cfg["reference"] != approvals.CONTROL
            or set(cfg["fit"]) != set(approvals.FIT)
            or any(v not in approvals.FIT[k] for k, v in cfg["fit"].items())):
        raise ValueError("Sai quy ước cạnh")
    snapshots = evidence.edges(folder, seal["index"], edge_model.fold)
    results = {}
    for key, item in seal["index"].items():
        meta, _, _, votes = score.metric.cohort(key)
        if meta != item["meta"]:
            raise ValueError("Sai dữ liệu đánh giá")
        total, cases = 0, []
        for row, tags in zip(evidence.records(snapshots[key]), votes, strict=True):
            pairs = set()
            for a, b, *v in row:
                i, j = tuple(a), tuple(b)
                if i[0] == j[0] or i >= j or (i, j) in pairs or len(v) != len(link.SETS):
                    raise ValueError("Cạnh trùng, sai bậc hoặc camera")
                pairs.add((i, j))
                total += 1
                if i in tags and j in tags:
                    cases.append([*v, int(tags[i] == tags[j])])
        values = np.asarray(cases, dtype=float)
        data = {k: calibration(values[:, i], values[:, -1]) for i, k in enumerate(link.SETS)}
        results[key] = dict(trainedOn=item["trainedOn"], eligible=total, voted=len(cases), results=data)
        print(key, len(cases), total, [(k, round(v["logLoss"], 4), round(v["meanCalibrationGap"], 4))
                                       for k, v in data.items()], flush=True)
    if (spec["upstream"] != score.settings() or score.validate(a01, folder, pin, "core2")[0] != seal
            or any(runtime.pin(folder/k/"scores.jsonl.gz") != item["scores"] for k, item in seal["index"].items())):
        raise ValueError("Thay nguồn khi chấm")
    print(runtime.write(out, dict(config=spec, results=results, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("folder", type=Path)
    p.add_argument("pin")
    p.add_argument("out", type=Path)
    args = p.parse_args()
    run(args.a01, args.folder, args.pin, args.out)
