"""K06. Học điểm cạnh từ duy nhất một recording phát triển. Xuất các tổng và hệ số."""
import argparse
from collections import Counter
from pathlib import Path
from time import perf_counter

from . import rank_input as data, rank_labels as labels, runtime, score, edge_model, source
from packages.core2 import ranking
from scipy.special import expit
from scipy.optimize import minimize

np = score.np


def fit(entries, mode):
    length = len(ranking.features(mode))
    X, y, contrasts = [], [], []
    for candidates, known in entries:
        positions = {}
        for edge, target in known.items():
            positions[edge] = len(y)
            X.append(candidates[edge][:length])
            y.append(target)
        if mode != "binary":
            contrasts.extend((positions[a], positions[b], weight) for a, b, weight in labels.contrasts(known))
    xx, yy = np.asarray(X, dtype=float), np.asarray(y, dtype=float)
    if (xx.shape != (len(y), length) or set(y) != {0, 1} or not np.isfinite(xx).all()
            or mode != "binary" and not contrasts):
        raise ValueError("Thiếu đặc trưng hoặc cặp đối chứng")
    avg, sd = xx.mean(axis=0), xx.std(axis=0)
    sd[sd < 1.e-6] = 1.
    xx = (xx-avg)/sd
    xx = np.c_[xx, np.ones(len(yy))]
    weights = np.ones(len(yy))
    if contrasts:
        positive, negative, scales = zip(*contrasts, strict=True)
        # Lựa chọn không nối có điểm 0. Sai phân giữa hai cạnh triệt tiêu hằng số.
        diff = xx[list(positive)]-xx[list(negative)]
        xx = np.vstack((xx, diff))
        yy = np.r_[yy, np.ones(len(scales))]
        rank = np.array(scales, dtype=float)
        weights = np.r_[weights, rank*(len(weights)/rank.sum())]

    def objective(coef):
        z = xx@coef
        reg = np.r_[coef[:-1], 0.]
        loss = weights@(np.logaddexp(0., z)-yy*z)+.5*np.dot(reg, reg)
        return loss, xx.T@(weights*(expit(z)-yy))+reg

    opt = minimize(objective, np.zeros(length+1), method="L-BFGS-B", jac=True,
                   options={"maxiter": 350, "ftol": 1.e-12})
    if not opt.success:
        raise ArithmeticError(str(opt.message))
    w = opt.x[:-1]/sd
    intercept = float(opt.x[-1]-avg@w)
    record = ranking.Model(mode, intercept, tuple(map(float, w)))
    return dict(weights=list(record.weights), intercept=intercept, iterations=int(opt.nit), loss=float(opt.fun),
                examples=len(y), positive=sum(y), contrasts=len(contrasts))


def config():
    return dict(features=data.config(), targets=score.settings(), trainer=runtime.pin(Path(__file__)),
                labels=runtime.pin(Path(labels.__file__)), objective="logistic-binary-optional-pairwise",
                l2=1., null=0., weighting="equal-total-two-sides", label="pure-floor-and-D16")


def run(a01, parent, out, train):
    start = perf_counter()
    if train not in {edge_model.fold(k) for k in source.RECORDS}:
        raise ValueError("Phiên chưa mở cho fit")
    index = data.check(a01, parent)
    info = index[train]
    rows, whole = data.series(a01, parent, train, info)
    settings = config()
    meta, truth, _, votes = score.metric.cohort(train)
    if info["meta"] != meta:
        raise ValueError("Sai phiên học")
    hits = [score.metric.audit.matches(row, target, t)
            for t, (row, target) in enumerate(zip(rows, truth, strict=True))]
    samples, stats = [], Counter()
    for k in data.SHIFTS:
        parts = ranking.split(whole, meta["fps"], k)
        candidates = ranking.candidates(parts, meta["fps"])
        valid, count = labels.assess(parts, hits, votes)
        stats.update(count)
        stats["candidates"] += len(candidates)
        samples.append((candidates, labels.links(candidates, valid)))
    before = perf_counter()
    models = {name: fit(samples, name) for name in ranking.MODES}
    elapsed = perf_counter()
    if data.check(a01, parent) != index or config() != settings:
        raise ValueError("Đổi điều kiện fit")
    out.mkdir(parents=True, exist_ok=False)
    runtime.write(out/"timing.json", dict(total=elapsed-start, fit=elapsed-before))
    print(train, dict(stats), models["rank"]["examples"], models["rank"]["positive"], models["rank"]["contrasts"],
          round(elapsed-before, 4), flush=True)
    print(runtime.write(out/"fit.json", dict(train=train, recording=edge_model.recording(train), source=info["input"],
          prediction=info["files"][data.ARM]["prediction"], config=settings, stats=stats, models=models,
          oracle=False, release=False)))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("parent", type=Path)
    p.add_argument("--train", required=True, choices=("retail0-c", "64am-retail_1"))
    run(**vars(p.parse_args()))
