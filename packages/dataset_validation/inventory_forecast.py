"""Rolling-origin observed sales and availability experiments. Outcomes never enter replay tables."""
from __future__ import annotations

from contextlib import closing
import gc
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time

import lightgbm as lgb
import numpy as np
import psutil
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, mean_pinball_loss

from packages.dataset_manifest.freshretail import REPO, digest, require, sha
from packages.dataset_manifest.inventory import reserve, study_root, guard
from packages.dataset_validation.inventory_index import install_database, publish
from packages.retail_dashboard import inventory_features as features
from packages.retail_dashboard.inventory_features import design, held, load_history, future, lag
from packages.retail_dashboard.retail_metrics import calibration, choose_threshold, confusion

PROTOCOL = REPO / "configs/research/inventory-forecast-v1.json"
PLAN = json.loads(PROTOCOL.read_bytes())
STOCK = {"positiveStock", "onHand", "cover", "stockDelta", "zeroAge", "unavailableRun", "zeroRate", "availabilityCoverage"}
PEERS = {"storeMean", "articleMean", "categoryMean"}
Q = (0.1, 0.5, 0.9)


def signature():
    return dict(protocol=sha(PROTOCOL), features=sha(Path(features.__file__)), code=sha(Path(__file__)),
                engine=lgb.__version__, numpy=np.__version__, seed=PLAN["seed"])


def metrics(y, pred, scale):
    if not len(y):
        return {"n": 0}
    residual = pred.astype("f8") - y
    error = np.abs(residual)
    return {"n": len(y), "mae": float(error.mean()), "rmse": float(np.mean(error**2)**.5),
            "wape": float(error.sum()/y.sum()) if y.sum() else None,
            "masePooled": float(error.mean()/scale) if scale else None, "meanBias": float((pred-y).mean()),
            "belowObservedShare": float(np.mean(residual < 0)), "belowObservedUnits": float(-np.minimum(residual, 0).sum()),
            "aboveObservedUnits": float(np.maximum(residual, 0).sum()),
            "totalObserved": round(float(y.sum(dtype="f8")), 4), "totalPredicted": float(pred.sum(dtype="f8")),
            "zeroPredictionShare": float(np.mean(pred < 1e-6))}


def risk_scores(y, probabilities, threshold):
    if not len(y):
        return {"n": 0}
    out = confusion(y, probabilities >= threshold)
    out.update(prAuc=float(average_precision_score(y, probabilities)) if 0 < y.sum() < len(y) else None,
               brier=float(np.mean((probabilities-y)**2)), ece=calibration(y, probabilities), threshold=float(threshold))
    out["reliability"] = []
    for lo, hi in zip((0, .001, .005, .01, .05, .1, .25, .5), (.001, .005, .01, .05, .1, .25, .5, 1.00001)):
        subset = (probabilities >= lo) & (probabilities < hi)
        if subset.any():
            out["reliability"].append(dict(low=lo, high=min(hi, 1.), n=int(subset.sum()),
                                           predicted=float(probabilities[subset].mean()),
                                           observed=float(y[subset].mean())))
    return out


def lgb_model(x, y, objective, alpha=None):
    params = dict(objective=objective, seed=PLAN["seed"], verbosity=-1, num_threads=3, num_leaves=23,
                  min_data_in_leaf=150, learning_rate=.085, lambda_l2=3., max_bin=63, force_col_wise=True,
                  deterministic=True, feature_pre_filter=False)
    if alpha:
        params["alpha"] = alpha
    training = lgb.Dataset(x, label=y, free_raw_data=True)
    return lgb.train(params, training, num_boost_round=64)


def serialized(model, folder, names, objective, end, dataset, horizon):
    text = model.model_to_string().encode("utf8")
    sig = hashlib.sha256(text).hexdigest()
    path = folder / (sig + ".lgb.txt")
    if not path.exists():
        with tempfile.NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as tmp:
            tmp.write(text)
        os.link(tmp.name, path)
        Path(tmp.name).unlink()
    require(not path.is_symlink() and sha(path) == sig, "Changed trained model")
    return dict(dataset=dataset, horizon=horizon, objective=objective, cutoff=end, sha256=sig,
                features=names, bytes=len(text))


def options(history, cols, h):
    names = list(cols)
    if history.dataset == "set-a":
        names = [k for k in names if k not in ("onHand", "stockDelta", "cover", "promotionShare", "weekdayMean")]
    elif history.dataset == "test-shop":
        names = [k for k in names if k not in ("promotionShare", "weekdayMean", "articleMean", "categoryMean")]
    elif h == 7:
        names += ["priorWeekSum"]
        counts, sums = features.roll(history.sales, 7)
        cols["priorWeekSum"] = np.where(counts == 7, sums, np.nan)
    return names


def censoring_audit(history, i, t):
    """A conditional sales scenario at the current close, separate from the actual forecast."""
    prior = features.prior_available_sales(history, i, t)
    sold, flag = history.sales[i, t], history.available[i, t]
    observed = np.isfinite(sold)
    flagged = (flag == 0) & observed
    count, matched, proxy = features.demand_sensitivity(prior, sold)
    selected = flagged & np.isfinite(proxy)
    records = [None] * len(i)
    for j in np.flatnonzero(flagged):
        records[j] = json.dumps(dict(observed=float(sold[j]), priorCount=int(count[j]), matched=int(matched[j]),
                                     scenario=float(proxy[j]) if selected[j] else None), allow_nan=False,
                                separators=(",", ":"))
    tests = {}
    for cap in (0, 1):
        # These are simulated caps. Evaluate only periods affected by the cap or exactly at it.
        eligible = (flag == 1) & (sold >= cap)
        floor = np.full_like(sold, cap)
        _, _, estimate = features.demand_sensitivity(prior, floor)
        compare = eligible & np.isfinite(estimate)
        naive = np.maximum(floor, features.divide(np.nansum(prior, axis=1), count))
        alternatives = {"floorOnly": floor, "priorMean": naive, "conditional": estimate}
        tests[str(cap)] = dict(eligible=int(eligible.sum()), withSupport=int(compare.sum()),
                               actuallyReduced=int((compare & (sold > cap)).sum()),
                               onCommon={k: metrics(sold[compare], p[compare], None) for k, p in alternatives.items()})
    return records, dict(status="EXPLORATORY", label="OBSERVED_SALES_ONLY", flagged=int((flag == 0).sum()),
                         withSalesField=int(flagged.sum()), withSupport=int(selected.sum()),
                         noReference=int((flagged & ~selected).sum()), simulatedCaps=tests)


def predictions(history, columns, stress, spec, h, start, folder, db, stats, context):
    guard()
    columns, stress = dict(columns), dict(stress)
    end = start+spec["length"]
    info = lambda t: str(history.days[t])
    target = future(history.sales, h)
    dates = np.arange(len(history.days))[None, :]
    store_hold = np.array([held(history.dataset, p[0], "store") for p in history.pairs])
    sku_hold = np.array([held(history.dataset, p[1], "product") for p in history.pairs])
    available = history.present
    trainable = (~store_hold & ~sku_hold)[:, None]
    fit = available & trainable & (dates+h <= start) & np.isfinite(target)
    # Score every observed origin first. Evaluation filters absent outcomes only after inference.
    test = available & (dates >= start) & (dates < end)
    ti, td = np.nonzero(fit)
    i, t = np.nonzero(test)
    require(len(i) and len(ti) and td.max()+h <= t.min() and td.max() < start, "Invalid fold")
    y = target[i, t]
    observed = np.isfinite(y)
    names = options(history, columns, h)
    if h == 7:
        counts, sums = features.roll(stress["now"], 7)
        stress["priorWeekSum"] = np.where(counts == 7, sums, np.nan)
    X = design(columns, i, t, names)
    Xtrain = design(columns, ti, td, names)
    ytrain = target[ti, td]
    Xstress = design(stress, i, t, names)
    require(np.isfinite(ytrain).all() and ytrain.min() >= 0, "Unexpected target")
    # Pooled in-sample seasonal absolute error on the train population only.
    scale_ref = np.abs(target[ti, td] - lag(target, spec["season"])[ti, td])
    scale = float(np.nanmean(scale_ref)) if np.isfinite(scale_ref).any() else None
    models = []
    def train_predict(key, objective, keep=None, alpha=None, target_mode=None, include=()):
        x_fit = Xtrain if keep is None else Xtrain[:, keep]
        x_eval = X if keep is None else X[:, keep]
        cols = names if keep is None else [names[k] for k in keep]
        if include:
            x_fit = np.column_stack((x_fit, design(context, ti, td, include)))
            x_eval = np.column_stack((x_eval, design(context, i, t, include)))
            cols = [*cols, *include]
        now = time.perf_counter()
        y_fit = ytrain
        if target_mode == "nonzero":
            y_fit = ytrain > 0
        elif target_mode == "positive":
            x_fit, y_fit = x_fit[ytrain > 0], ytrain[ytrain > 0]
        model = lgb_model(x_fit, y_fit, objective, alpha)
        stats["trainSeconds"] += time.perf_counter()-now
        desc = serialized(model, folder, cols, key, info(start), history.dataset, h)
        models.append(desc)
        now = time.perf_counter()
        out = np.maximum(model.predict(x_eval, num_threads=3), 0)
        stats["inferenceSeconds"] += time.perf_counter()-now
        return model, out

    def col(name):
        return columns[name][i, t]
    base = dict(alwaysZero=np.zeros(len(i)), last=col("last")*h, rolling=col("mean28")*h,
                smoothing=col("ses")*h, crostonSBA=col("sba")*h)
    if h == 1:
        base["seasonal"] = col("season")
        if history.dataset == "set-c":
            base["sameWeekday"] = col("weekdayMean")
    else:
        base["seasonal"] = col("priorWeekSum")
    model, base["lightgbmPoisson"] = train_predict("poisson", "poisson")
    base["masked20"] = model.predict(Xstress, num_threads=3)
    _, probability_nonzero = train_predict("nonzero", "binary", target_mode="nonzero")
    _, conditional_mean = train_predict("positive", "poisson", target_mode="positive")
    base["hurdle"] = probability_nonzero * conditional_mean
    for key, omit in (("withoutStock", STOCK), ("withoutPeers", PEERS)):
        _, base[key] = train_predict(key, "poisson", [j for j, name in enumerate(names) if name not in omit])
    if history.dataset == "set-c":
        for name, include in (("withPrice", ["priorPrice", "priceChange"]),
                              ("withReceiptAge", ["priorReceiptAge"]),
                              ("withBoth", ["priorPrice", "priceChange", "priorReceiptAge"])):
            _, base[name] = train_predict(name, "poisson", include=include)
    raw_q = np.column_stack([train_predict("q"+str(int(q*100)), "quantile", alpha=q)[1] for q in Q])
    quantiles = np.sort(raw_q, axis=1)
    base["q50"] = quantiles[:, 1]
    common = observed & np.isfinite(np.stack(list(base.values()))).all(0)
    require(common.any() and np.isfinite(quantiles).all(), "No comparable rows")
    rates = {k: metrics(y[common], v[common], scale) for k, v in base.items()}
    full = {}
    for k, values in base.items():
        valid = observed & np.isfinite(values)
        full[k] = metrics(y[valid], values[valid], scale)
    cohort = {
        "heldStore": store_hold[i], "heldSKU": sku_hold[i], "seenUniverse": ~store_hold[i] & ~sku_hold[i],
        "cold": col("count28") < 7, "complete": col("count28") == 28,
        "incomplete": col("count28") < 28, "intermittent": col("intermittency") < .25,
        "regular": col("intermittency") >= .25, "currentUnavailable": col("positiveStock") == 0,
        "higherVelocity": col("mean28") >= 1, "lowerVelocity": col("mean28") < 1,
    }
    categories = np.array([p[2] for p in history.pairs])[i]
    for key in np.unique(categories):
        cohort["category/"+key] = categories == key
    groups = {}
    for key, members in cohort.items():
        matched = members & observed & np.isfinite(base["rolling"])
        groups[key] = {k: metrics(y[matched], base[k][matched], scale)
                       for k in ("rolling", "lightgbmPoisson", "q50", "masked20", "hurdle")}
    pairs = [(history.pairs[j][0], history.pairs[j][1], info(d)) for j, d in zip(i, t)]
    risk, probability, risk_model = None, None, None
    explanations = [None] * len(i)
    scenarios, censoring = [None] * len(i), None
    if h == 1:
        scenarios, censoring = censoring_audit(history, i, t)
        risk, probability, risk_model, explanations = risk_fold(
            history, names, trainable, columns, start, i, t, X, folder, stats, cohort)
        models.append(risk_model)
    signature_id = digest(models)
    db.execute("INSERT INTO models VALUES (?,?,?,?,?)", (signature_id, info(start), models[0]["sha256"],
                                                        None if not risk_model else risk_model["sha256"], json.dumps(models, separators=(",", ":"))))
    candidate = base["lightgbmPoisson"]
    db.executemany("INSERT INTO predictions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (
        (s, p, day, h, signature_id, float(candidate[j]), *map(float, quantiles[j]),
         float(probability[j]) if probability is not None and np.isfinite(probability[j]) else None,
         float(base["hurdle"][j]), explanations[j], scenarios[j])
        for j, (s, p, day) in enumerate(pairs)))
    db.commit()
    confidence = {
        "quantilePinball": {str(q): float(mean_pinball_loss(y[observed], quantiles[observed, j], alpha=q))
                            for j, q in enumerate(Q)},
        "coverage80": float(np.mean((y[observed] >= quantiles[observed, 0]) &
                                    (y[observed] <= quantiles[observed, 2]))),
        "width80": float((quantiles[observed, 2] - quantiles[observed, 0]).mean()),
        "crossingBeforeSort": int((np.diff(raw_q, axis=1) < 0).any(1).sum()),
    }
    confidence["underprediction"] = {
        key: dict(belowShare=float((y[common] > prediction[common]).mean()),
                  shortUnits=float(np.maximum(y[common]-prediction[common], 0).sum(dtype="f8")),
                  surplusUnits=float(np.maximum(prediction[common]-y[common], 0).sum(dtype="f8")),
                  loss90=float(mean_pinball_loss(y[common], prediction[common], alpha=.9)))
        for key, prediction in {"zero": base["alwaysZero"], "rolling": base["rolling"],
                                "poisson": candidate, "q50": base["q50"], "q90": quantiles[:, -1]}.items()}
    stats["rss"].append(psutil.Process().memory_info().rss)
    gain = model.feature_importance(importance_type="gain")
    return dict(firstOrigin=info(start), lastOrigin=info(end-1), lastTrainingOutcome=info(int(td.max())+h),
                horizon=h, train=len(ti), origins=len(i), stores=len(set(s for s, _, _ in pairs)),
                products=len(set(p for _, p, _ in pairs)), withOutcome=int(observed.sum()),
                commonN=int(common.sum()), scale=scale, onCommonSupport=rates, onAvailableSupport=full,
                predictionIntervals=confidence, cohorts=groups, risk=risk, censoring=censoring, models=models,
                topGain={names[j]: float(gain[j]/gain.sum()) for j in np.argsort(-gain)[:8]})


def platt_audit(y_calibration, past_scores, labels, scores):
    """Secondary assessment only. No reversal of score order or fit to test labels."""
    if np.unique(y_calibration).size != 2:
        return {"status": "ONE_CLASS"}
    def log_odds(p):
        bounded = np.clip(p, 1e-7, 1-1e-7)
        return np.log(bounded/(1-bounded)).reshape(-1, 1)
    model = LogisticRegression(C=1., solver="lbfgs").fit(log_odds(past_scores), y_calibration)
    slope, bias = float(model.coef_[0, 0]), float(model.intercept_[0])
    if slope <= 0:
        return dict(status="UNSTABLE", slope=slope, intercept=bias)
    cutoff = choose_threshold(y_calibration, model.predict_proba(log_odds(past_scores))[:, 1])
    prob = model.predict_proba(log_odds(scores))[:, 1]
    return dict(status="EXPLORATORY", slope=slope, intercept=bias, metrics=risk_scores(labels, prob, cutoff))


def risk_fold(history, names, trainable, columns, start, i, t, x, folder, stats, cohort):
    next_absence = future(1-history.available, 1)
    eligible = (history.available == 1) & np.isfinite(next_absence)
    boundary = start - (21 if history.dataset == "set-c" else 8)
    clock = np.arange(len(history.days))[None, :]
    ti, td = np.nonzero(trainable & eligible & (clock < boundary))
    ci, cd = np.nonzero(trainable & eligible & (clock >= boundary) & (clock < start))
    require(len(ci) > 0 and td.max()+1 <= boundary and cd.max()+1 <= start, "Risk calibration clock")
    now = time.perf_counter()
    model = lgb_model(design(columns, ti, td, names), next_absence[ti, td], "binary")
    stats["trainSeconds"] += time.perf_counter()-now
    desc = serialized(model, folder, names, "binary", str(history.days[boundary]), history.dataset, 1)
    now = time.perf_counter()
    val = model.predict(design(columns, ci, cd, names), num_threads=3)
    threshold = choose_threshold(next_absence[ci, cd], val)
    p = model.predict(x, num_threads=3)
    stats["inferenceSeconds"] += time.perf_counter()-now
    p[history.available[i, t] != 1] = np.nan
    # Local contributions are computed even for origins without an evaluable future outcome.
    # The logit baseline, two largest contributions and remaining sum reconstruct the exact score.
    now = time.perf_counter()
    explain = [None] * len(i)
    active = np.flatnonzero(np.isfinite(p))
    for first in range(0, len(active), 4096):
        group = active[first:first+4096]
        terms = model.predict(x[group], num_threads=3, pred_contrib=True)
        require(np.allclose(1/(1+np.exp(-terms.sum(axis=1))), p[group], atol=1e-7), "SHAP parity")
        top = np.argsort(-np.abs(terms[:, :-1]), axis=1, kind="stable")[:, :2]
        for j, row, cols in zip(group, terms, top):
            drivers = [dict(feature=names[k], value=float(x[j, k]) if np.isfinite(x[j, k]) else None,
                            logOdds=float(row[k])) for k in cols]
            explain[j] = json.dumps(dict(base=float(row[-1]), drivers=drivers,
                                         remainder=float(row[:-1].sum()-row[cols].sum())),
                                    allow_nan=False, separators=(",", ":"))
    stats["explanationSeconds"] += time.perf_counter()-now
    select = eligible[i, t]
    labels = next_absence[i, t][select].astype(bool)
    ref = np.nan_to_num(columns["zeroRate"][i, t][select], nan=float(next_absence[ti, td].mean()))
    name = {"set-c": "nextZeroOnHand", "test-shop": "nextZeroLedgerWeek", "set-a": "nextUnavailableWeek"}
    comparator = None
    if history.dataset != "set-a":
        # Simple benchmark for physical-quantity records. A positive close does not prove
        # continuous shelf availability. A missing selling history uses the fit prevalence.
        def depletion(row, period):
            prior = features.prior_available_sales(history, row, period+1)
            support = np.isfinite(prior).sum(axis=1)
            exceed = (prior >= history.stock[row, period, None]).sum(axis=1)
            return np.where(support >= 14, features.divide(exceed, support), next_absence[ti, td].mean())
        limit = choose_threshold(next_absence[ci, cd], depletion(ci, cd))
        comparator = risk_scores(labels, depletion(i[select], t[select]), limit)
    return (dict(target=name[history.dataset], empiricalDepletion=comparator,
                 fit=len(td), calibration=len(cd), firstCalibration=str(history.days[boundary]),
                 model=risk_scores(labels, p[select], threshold),
                 platt=platt_audit(next_absence[ci, cd], val, labels, p[select]),
                 cohorts={name: risk_scores(labels[mask[select]], p[select][mask[select]], threshold)
                          for name, mask in cohort.items() if not name.startswith("category/")},
                 priorRate=risk_scores(labels, ref, choose_threshold(next_absence[ci, cd], columns["zeroRate"][ci, cd]))),
            p, desc, explain)


def experiment(dataset):
    clock, cpu = time.perf_counter(), time.process_time()
    reserve(480_000_000)
    root = study_root()
    folder = root / "forecast-models"
    require(not folder.is_symlink() and not folder.is_junction(), "Unsafe model root")
    folder.mkdir(exist_ok=True)
    spec = PLAN["windows"][dataset]
    stats = dict(trainSeconds=0., inferenceSeconds=0., explanationSeconds=0., rss=[])
    history = load_history(dataset, spec["stepDays"])
    stats["loadSeconds"] = time.perf_counter()-clock
    start = time.perf_counter()
    peers = np.array([not (held(dataset, s, "store") or held(dataset, p, "product")) for s, p, _ in history.pairs])
    columns = features.features(history, spec["season"], peer_population=peers)
    rng = np.random.default_rng(PLAN["seed"])
    stress = features.features(history, spec["season"], rng.random(history.present.shape) < .2, peers)
    context = features.commercial(history) if dataset == "set-c" else None
    stats["featureSeconds"] = time.perf_counter()-start
    with tempfile.NamedTemporaryFile(dir=root, delete=False, suffix=".part") as handle:
        temp = Path(handle.name)
    spec_hash = signature()
    partitions = []
    with closing(sqlite3.connect(temp)) as db:
        db.executescript("""
        PRAGMA max_page_count=60000;
        CREATE TABLE models(id TEXT PRIMARY KEY,cutoff TEXT,sales TEXT,risk TEXT,manifest TEXT) STRICT, WITHOUT ROWID;
        CREATE TABLE predictions(store TEXT,sku TEXT,day TEXT,horizon INTEGER,model TEXT,
          point REAL,q10 REAL,q50 REAL,q90 REAL,risk REAL,hurdle REAL,explanation TEXT,censor TEXT,PRIMARY KEY(store,sku,day,horizon)) STRICT, WITHOUT ROWID;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        """)
        first = int(np.searchsorted(history.days, np.datetime64(spec["first"])))
        for fold in range(spec["folds"]):
            for horizon in spec["horizons"]:
                part = predictions(history, columns, stress, spec, horizon, first+spec["stride"]*fold, folder, db, stats, context)
                partitions.append(part)
                print(dataset, part["firstOrigin"], horizon, part["commonN"], "WAPE", {
                    k: round(v["wape"], 4) if v["wape"] is not None else None for k, v in part["onCommonSupport"].items()},
                      flush=True)
                gc.collect()
        metadata = dict(source=history.index, dataset=dataset, version=PLAN["schema"], signature=spec_hash)
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(metadata),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchone() == ("ok",), "Invalid forecast index")
    name = "forecast-" + dataset
    marker, index = install_database(temp, name, metadata)
    memory = psutil.Process().memory_info()
    stats.update(peakRSS=getattr(memory, "peak_wset", None), meanFoldEndRSS=round(np.mean(stats.pop("rss"))),
                 wallSeconds=time.perf_counter()-clock, cpuSeconds=time.process_time()-cpu, databaseBytes=index.stat().st_size)
    report = {**marker, "performance": stats, "folds": partitions, "latentDemand": "BLOCKED_DATA"}
    publish(root/(name+"-results.json"), report)
    publish(root/(name+".json"), marker)


def transfer():
    start = time.perf_counter()
    folder = study_root() / "forecast-models"
    reserve(50_000_000)
    require(folder.is_dir() and not folder.is_symlink() and not folder.is_junction(), "Unsafe model root")

    def prepare(dataset):
        source = load_history(dataset, 7)
        columns = features.features(source, 52)
        matrix, scale, valid = features.transfer_design(columns)
        allowed = np.array([not (held(dataset, s, "store") or held(dataset, p, "product"))
                            for s, p, _ in source.pairs])
        return source, matrix, scale, valid, allowed[:, None], future(source.sales, 1), columns["count28"] == 28

    def fit(data, cutoff):
        h, matrix, scale, valid, eligible, outcome, complete = data
        observed = (h.days < cutoff)[None, :] & eligible & valid & np.isfinite(outcome)
        i, t = np.nonzero(observed)
        require(np.max(h.days[t+1]) <= cutoff, "Training after cutoff")
        model = lgb_model(design(matrix, i, t, list(matrix)), outcome[i, t]/scale[i, t], "poisson")
        meta = serialized(model, folder, list(matrix), "normalizedWeekly", str(cutoff), h.dataset, 1)
        potential = (h.days < cutoff)[None, :] & eligible & np.isfinite(outcome)
        return model, dict(meta, examples=len(i), lastTrainingOutcome=str(np.max(h.days[t+1])), source=h.index,
                           excludedShortHistory=int((potential & ~complete).sum()),
                           excludedZeroScale=int((potential & complete & ~valid).sum()))

    source = prepare("test-shop")
    cut = source[0].days[-1]
    fixed, source_meta = fit(source, cut)
    del source
    target = prepare("set-a")
    h, matrix, scale, valid, eligible, outcome, complete = target
    spec = PLAN["windows"]["set-a"]
    first = int(np.searchsorted(h.days, np.datetime64(spec["first"])))
    results = []
    for fold in (1, 2):
        origin = first + fold*spec["stride"]
        require(cut < h.days[origin] and list(matrix) == source_meta["features"], "Transfer protocol")
        local, meta = fit(target, h.days[origin])
        at = np.arange(len(h.days))[None, :]
        candidates = h.present & (at >= origin) & (at < origin+spec["length"])
        zero = candidates & complete & ~valid
        i, t = np.nonzero(valid & candidates)
        x = design(matrix, i, t, list(matrix))
        baseline = scale[i, t]
        pred = {"level28": baseline, "testShop": fixed.predict(x, num_threads=3)*baseline,
                "vn2Local": local.predict(x, num_threads=3)*baseline}
        y = outcome[i, t]
        result = dict(firstOrigin=str(h.days[origin]), lastOrigin=str(h.days[origin+spec["length"]-1]),
                      local=meta, availableOrigins=len(i), totalOrigins=int(candidates.sum()),
                      excludedShortHistory=int((candidates & ~complete).sum()), excludedZeroScale=int(zero.sum()),
                      excludedZeroScaleWithNextSale=int((zero & (outcome > 0)).sum()),
                      excludedMissingOutcome=int((~np.isfinite(y)).sum()))
        require(result["totalOrigins"] == len(i)+result["excludedShortHistory"]+result["excludedZeroScale"],
                "Transfer denominator")
        for cohort, members in (("completePositiveHistory", np.isfinite(y)), ("heldStoreOrSKU", np.isfinite(y) & ~eligible[i, 0])):
            result[cohort] = {k: metrics(y[members], p[members], None) for k, p in pred.items()}
        results.append(result)
    report = dict(status="EXPLORATORY", scope=PLAN["transfer"], signature=signature(), source=source_meta,
                  target=h.index, folds=results, seconds=time.perf_counter()-start)
    publish(study_root() / "weekly-transfer.json", report)
    print("test-shop to VN2", [r["completePositiveHistory"]["testShop"]["wape"] for r in results])


if __name__ == "__main__":
    for source in sys.argv[1:] or ("set-c", "set-a", "test-shop", "transfer"):
        if source == "transfer":
            transfer()
        else:
            require(source in PLAN["windows"], "Unknown forecast source")
            experiment(source)
