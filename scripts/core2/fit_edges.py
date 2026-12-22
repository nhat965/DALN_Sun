"""K03 · Chỉ fit trên một recording phát triển, không lưu cặp, pixel hay ID."""
import argparse
from pathlib import Path
from time import perf_counter

from scripts.core2 import score, source, legacy, runtime, edge_model
from packages.core2 import link
from scipy.optimize import minimize
from scipy.special import expit

np = score.np


def fit(X, y, tier):
    columns = X[:, :len(link.SETS[tier])]
    if (not np.isfinite(columns).all() or not np.isin(y, (0., 1.)).all() or len(np.unique(y)) != 2
            or columns.shape != (len(y), len(link.SETS[tier]))):
        raise ValueError("Thiếu cặp đúng hoặc sai")
    avg = columns.mean(axis=0)
    sd = columns.std(axis=0)
    sd[sd < 1e-6] = 1.
    xx = (columns-avg)/sd
    def cost(coef):
        z = xx @ coef[:-1] + coef[-1]
        loss = (np.logaddexp(0., z) - z*y).sum()+.5*np.dot(coef[:-1], coef[:-1])
        delta = expit(z)-y
        return loss, np.r_[xx.T @ delta + coef[:-1], delta.sum()]
    opt = minimize(cost, np.zeros(xx.shape[1]+1), jac=True, method="L-BFGS-B",
                   options={"maxiter": 250, "ftol": 1e-11})
    if not opt.success:
        raise ValueError(str(opt.message))
    weights = opt.x[:-1]/sd
    bias = float(opt.x[-1]-np.dot(avg, weights))
    model = link.Model(tier, bias, tuple(weights))
    return dict(slopes=list(model.slopes), bias=bias, iterations=int(opt.nit), loss=float(opt.fun))


def run(a01, train, dest):
    start = perf_counter()
    if train not in {edge_model.fold(k) for k in source.RECORDS}:
        raise ValueError("Chỉ dùng tập phát triển")
    settings = edge_model.canonical()
    meta = source.index(a01)[train]
    control = score.settings()
    entry = score.metric.cohort(train)
    if meta["meta"] != entry[0]:
        raise ValueError("Sai phạm vi phiếu")
    labels = entry[-1]
    raster = runtime.verify(a01/"seal.json", source.TRACE)["config"]["raster"]
    data, y, total = [], [], 0
    with legacy.protected():
        _, pins, cal = legacy.engine.m.read_source()
        scope, cams = source.profile(train, meta, cal, pins["calibration"].sha256)
        extract = link.Extract(scope, raster)
        batches = source.stream(a01, train, meta, scope, cams)
        for t, ((observed, _), tags) in enumerate(zip(batches, labels, strict=True), scope.first_frame):
            extract.step(t, observed)
            nodes = link.nodes(observed)
            total += len(extract.features)
            for (i, j), feat in extract.features.items():
                a, b = (tags.get(nodes[k].sample.token) for k in (i, j))
                if a is not None and b is not None:
                    data.append(feat)
                    y.append(int(a == b))
    X = np.asarray(data, dtype=float)
    labels = np.asarray(y, dtype=float)
    before = perf_counter()
    models = {tier: fit(X, labels, tier) for tier in link.SETS}
    elapsed = perf_counter()
    if settings != edge_model.canonical() or source.index(a01)[train] != meta or score.settings() != control:
        raise ValueError("Đổi dữ liệu hoặc điều kiện học")
    dest.mkdir(exist_ok=False, parents=True)
    runtime.write(dest/"timing.json", dict(total=elapsed-start, fit=elapsed-before))
    print(train, total, len(y), sum(y), round(elapsed-before, 3), flush=True)
    print(runtime.write(dest/"fit.json", dict(release=False, train=train, recording=edge_model.recording(train),
          input=meta["trace"], eligible=total, voted=len(y), positive=sum(y), config=settings, models=models,
          trainer=runtime.pin(Path(__file__)), targets=control, l2=1., label="D16-reconstructed")))


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("a01", type=Path)
    p.add_argument("out", type=Path)
    p.add_argument("--train", choices=("retail0-c", "64am-retail_1"), required=True)
    args = p.parse_args()
    run(args.a01, args.train, args.out)
