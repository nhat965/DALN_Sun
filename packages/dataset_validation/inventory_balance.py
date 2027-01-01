"""Forecast a recorded Set D balance transition on a sparse, qualified set of origins."""
from __future__ import annotations

from collections import defaultdict
from contextlib import closing
import datetime as dt
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import time

import lightgbm as lgb
import numpy as np
import psutil

from packages.dataset_manifest.freshretail import require
from packages.dataset_manifest.inventory import guard, reserve, study_root
from packages.retail_dashboard.inventory_features import held
from packages.retail_dashboard.retail_metrics import choose_threshold, confusion
from .inventory_balance_features import DATASET, NAME, PLAN, code_hashes, feature_contract, materialize
from .inventory_forecast import PLAN as BASE_PLAN, lgb_model, platt_audit, risk_scores, serialized
from .inventory_index import checked_artifact, contract, install_database, publish

INDEX = "balance-set-d"
METHODS = ("prevalence", "balanceOnly", "lightgbm", "withoutAge")
NAMES = PLAN["features"]
BUILDERS = ("packages/dataset_validation/inventory_balance.py",
            "packages/dataset_validation/inventory_forecast.py",
            "packages/retail_dashboard/inventory_features.py", "packages/retail_dashboard/retail_metrics.py",
            "configs/research/inventory-forecast-v1.json")


def signature(source, origins):
    return dict(schema=PLAN["schema"], inputs=feature_contract(source), origins=origins,
                builders=code_hashes(BUILDERS), engine=lgb.__version__, numpy=np.__version__, seed=PLAN["seed"])


# Independent SQLite reconciliation. Select by recorded sales and today's balance only.
# Tomorrow is a LEFT JOIN. Neither its presence nor the current interval's end filters eligibility.
LABELS = """
WITH sales AS (
 SELECT store,sku,channel,day,sum(units) AS countSold
 FROM activity GROUP BY store,sku,channel,day
 HAVING sum(units)>0 AND min(units)>=0 AND
   max(CASE WHEN returnFlag=1 OR (returnFlag=-1 AND units<>0) THEN 1 ELSE 0 END)=0
), positive AS (
 SELECT s.store,s.sku,s.channel,s.day,s.countSold,b.stock,b.category
 FROM sales s JOIN spans b ON b.store=s.store AND b.sku=s.sku AND b.channel=s.channel AND
   s.day BETWEEN b.start AND b.end
 GROUP BY s.store,s.sku,s.channel,s.day HAVING count(*)=1 AND min(b.stock)>0
)
SELECT p.store,p.sku,p.channel,p.day,p.category,p.stock,p.countSold,
       CASE WHEN count(n.line)=1 AND p.day<? THEN min(n.stock) END AS outcome
FROM positive p LEFT JOIN spans n ON n.store=p.store AND n.sku=p.sku AND n.channel=p.channel AND
     date(p.day,'+1 day') BETWEEN n.start AND n.end
GROUP BY p.store,p.sku,p.channel,p.day ORDER BY p.store,p.sku,p.channel,p.day
"""


def readonly(path):
    db = sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)
    db.executescript("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY;")
    return db


def paired_rows(fpath, spath, last):
    with closing(readonly(fpath)) as fdb, closing(readonly(spath)) as sdb:
        features = fdb.execute("SELECT * FROM origins ORDER BY store,sku,channel,day")
        for row, observed in zip(features, sdb.execute(LABELS, (last,)), strict=True):
            x = json.loads(row[6])
            require(row[:5] == observed[:5] and tuple(x[:2]) == observed[5:7], "Reducer and SQL disagree")
            yield row[:6], x, observed[-1]


def split(days, known, trainable, begin, end):
    boundary = begin - PLAN["calibrationDays"]
    train = np.flatnonzero(trainable & known & (days < boundary))
    calibration = np.flatnonzero(trainable & known & (days >= boundary) & (days < begin))
    evaluate = np.flatnonzero((days >= begin) & (days <= end))
    require(len(train) and len(calibration) and len(evaluate) and days[train].max()+1 <= boundary and
            days[calibration].max()+1 <= begin, "Invalid historical boundary")
    return train, calibration, evaluate


def level_rates(x, y):
    """Shrink each stock group to its training prevalence, including unseen groups."""
    prior = float(y.mean())
    upper = PLAN["bucketUpper"]
    groups = np.searchsorted(upper, x)
    n = np.bincount(groups, minlength=len(upper)+1)
    positives = np.bincount(groups, weights=y, minlength=len(n))
    weight = PLAN["priorWeight"]
    return (positives+weight*prior)/(n+weight), n.tolist()


def workload(keys, scores, cutoffs, outcomes, k):
    """Rank without filtering unknown outcomes. Look at next-day evidence only after allocation."""
    groups = defaultdict(list)
    for i, (store, sku, channel, day, *_) in enumerate(keys):
        group = groups[store, day]
        if scores[i] >= cutoffs[i]:
            group.append((-scores[i], sku, channel, i))
    picked = [i for group in groups.values() for *_, i in sorted(group)[:k]]
    observed = outcomes[picked]
    days = len(groups)
    tp, fp = int((observed == 1).sum()), int((observed == 0).sum())
    require(tp+fp <= len(picked) <= k*days, "Budget exceeded")
    return dict(budget=k, eligibleStoreDays=days, selected=len(picked), hit=tp, false=fp,
                unknown=len(picked)-tp-fp, deferred=sum(max(0, len(group)-k) for group in groups.values()),
                falsePerEligibleStoreDay=fp/days, hitPerEligibleStoreDay=tp/days)


def assess(outcomes, scores, cutoffs, details=True):
    seen = outcomes >= 0
    if not seen.any():
        return {"n": 0}
    truth, p = outcomes[seen] == 1, scores[seen]
    # Thresholds are per-origin historical values, including in the pooled assessment.
    result = risk_scores(truth, p, 0.)
    result.update(confusion(truth, p >= cutoffs[seen]))
    result.pop("threshold")
    if not details:
        result.pop("reliability")
    return result


def describe(rows, labels, estimates, limits, *, pooled=False):
    stores = np.array([r[0] for r in rows])
    skus = np.array([r[1] for r in rows])
    def subset(mask):
        return {m: assess(labels[mask], estimates[m][mask], limits[m][mask], False)
                for m in ("balanceOnly", "lightgbm")}
    cohorts = {}
    if pooled:
        h_store = np.array([held(DATASET, s, "store") for s in stores])
        h_sku = np.array([held(DATASET, s, "product") for s in skus])
        cohorts = {"heldStore": subset(h_store), "heldSKU": subset(h_sku), "seen": subset(~h_store & ~h_sku)}
        categories = np.array([r[4] for r in rows])
        for c in np.unique(categories):
            cohorts["category/"+c] = subset(categories == c)
    metrics = {m: assess(labels, estimates[m], limits[m]) for m in METHODS}
    budgets = {m: [workload(rows, estimates[m], limits[m], labels, k) for k in (5, 10, 20)] for m in METHODS}
    return dict(origins=len(labels), evaluated=int((labels >= 0).sum()),
                missing=int((labels == -1).sum()), negative=int((labels == -2).sum()),
                stores=len(set(stores)), products=len(set(skus)), metrics=metrics, workloads=budgets, cohorts=cohorts)


def encode(value):
    return json.dumps(value, allow_nan=False, sort_keys=True, separators=(",", ":"))


def explain(model, features, p):
    terms = model.predict(features, pred_contrib=True, num_threads=3)
    require(np.allclose(1/(1+np.exp(-terms.sum(axis=1))), p, atol=1e-7), "Contribution parity")
    top = np.argsort(-np.abs(terms[:, :-1]), axis=1, kind="stable")[:, :2]
    for x, row, cols in zip(features, terms, top, strict=True):
        drivers = [dict(feature=NAMES[k], value=float(x[k]) if np.isfinite(x[k]) else None,
                        logOdds=float(row[k])) for k in cols]
        yield encode(dict(base=float(row[-1]), drivers=drivers, remainder=float(row[:-1].sum()-row[cols].sum())))


def calendar(day):
    return dt.date.fromisoformat(day).toordinal()


def fold(db, data, begin, end, folder, stats):
    rows, x, y, days, trainable = data
    train, cal, test = split(days, y >= 0, trainable, calendar(begin), calendar(end))
    cutoff = dt.date.fromordinal(int(days[train].max()+1)).isoformat()
    calibrated = dt.date.fromordinal(int(days[cal].max()+1)).isoformat()
    require({0, 1} == set(y[train]) == set(y[cal]) and cutoff <= calibrated <= begin,
            "No training/calibration support")
    prevalence = float(y[train].mean())
    rates, counts = level_rates(x[train, 0], y[train])
    seq = np.concatenate((cal, test))
    estimates = dict(prevalence=np.full(len(seq), prevalence),
                     balanceOnly=rates[np.searchsorted(PLAN["bucketUpper"], x[seq, 0])])
    models = []
    for name in ("lightgbm", "withoutAge"):
        cols = [i for i, key in enumerate(NAMES) if name == "lightgbm" or key != "intervalAge"]
        t = time.perf_counter()
        model = lgb_model(x[train][:, cols], y[train], "binary")
        stats["trainingSeconds"] += time.perf_counter()-t
        models.append(serialized(model, folder, [NAMES[i] for i in cols], "interval-"+name, cutoff, DATASET, 1))
        t = time.perf_counter()
        estimates[name] = model.predict(x[seq][:, cols], num_threads=3)
        stats["inferenceSeconds"] += time.perf_counter()-t
        if name == "lightgbm":
            t = time.perf_counter()
            explanations = list(explain(model, x[test], estimates[name][len(cal):]))
            stats["explanationSeconds"] += time.perf_counter()-t
    require(all(np.isfinite(p).all() and p.min() >= 0 and p.max() <= 1 for p in estimates.values()), "Invalid risk")
    thresholds = {k: choose_threshold(y[cal], v[:len(cal)]) for k, v in estimates.items()}
    scores = {k: v[len(cal):] for k, v in estimates.items()}
    limits = {k: np.full(len(test), value) for k, value in thresholds.items()}
    known = y[test] >= 0
    audit = platt_audit(y[cal], estimates["lightgbm"][:len(cal)], y[test][known] == 1, scores["lightgbm"][known])
    # Only this historical period is visible next to the score. The test labels stay offline.
    signals = estimates["lightgbm"][:len(cal)] >= thresholds["lightgbm"]
    historical = dict(first=dt.date.fromordinal(calendar(begin)-PLAN["calibrationDays"]).isoformat(),
                      last=dt.date.fromordinal(calendar(begin)-1).isoformat(), evaluated=len(cal),
                      crossed=int(signals.sum()), hits=int(y[cal][signals].sum()))
    fit = dict(train=len(train), calibration=len(cal), trainingCutoff=cutoff, calibrationCutoff=calibrated,
               historical=historical,
               first=begin, last=end, thresholds=thresholds, models=models, prevalence=prevalence,
               balanceRates=rates.tolist(), fitByLevel=counts)
    wire = encode(fit)
    model_id = hashlib.sha256(wire.encode("utf8")).hexdigest()
    db.execute("INSERT INTO models VALUES(?,?)", (model_id, wire))
    t = time.perf_counter()
    db.executemany("INSERT INTO scores VALUES(?,?,?,?,?,?,?,?,?)",
                   [(*rows[j][:4], rows[j][5], model_id, scores["lightgbm"][i],
                     scores["balanceOnly"][i], explanations[i]) for i, j in enumerate(test)])
    stats["insertSeconds"] += time.perf_counter()-t
    report = describe([rows[j] for j in test], y[test], scores, limits)
    report.update(fit=fit, modelId=model_id, platt=audit)
    print(begin, report["origins"], report["evaluated"], flush=True)
    return report, test, scores, limits


def run():
    root = study_root()
    source, spath = checked_artifact(root, DATASET, {"contract": contract(DATASET)})
    origins, fpath = materialize()
    start, cpu = time.perf_counter(), time.process_time()
    reserve(175_000_000)
    require(PLAN["seed"] == BASE_PLAN["seed"] and origins["contract"] == feature_contract(source["sha256"]),
            "Source or model changed")
    expected = signature(source["sha256"], origins["sha256"])
    stats = dict(trainingSeconds=0., inferenceSeconds=0., explanationSeconds=0., insertSeconds=0.)
    rows, vectors, following = zip(*paired_rows(fpath, spath, source["summary"]["last"]), strict=True)
    require(len(rows) == origins["rows"], "Missing eligible origins")
    x = np.asarray(vectors, dtype="f4")
    y = np.array([-1 if v is None else -2 if v < 0 else int(v == 0) for v in following], dtype="i1")
    days = np.array([calendar(r[3]) for r in rows])
    trainable = np.array([not (held(DATASET, r[0], "store") or held(DATASET, r[1], "product")) for r in rows])
    stats["loadSeconds"] = time.perf_counter()-start
    folder = root/"forecast-models"
    require(not folder.is_symlink() and not folder.is_junction(), "Unexpected models folder")
    folder.mkdir(exist_ok=True)
    tests, folds = [], []
    estimates, limits = defaultdict(list), defaultdict(list)
    memory = []
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as temp:
        temp_path = Path(temp.name)
    with closing(sqlite3.connect(temp_path)) as db:
        db.executescript("""
        PRAGMA max_page_count=18000;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        CREATE TABLE models(id TEXT PRIMARY KEY, fit TEXT NOT NULL) STRICT, WITHOUT ROWID;
        CREATE TABLE scores(store TEXT, sku TEXT, channel TEXT, day TEXT, snapshot TEXT NOT NULL, model TEXT NOT NULL,
          risk REAL NOT NULL, baseline REAL NOT NULL, explanation TEXT NOT NULL,
          PRIMARY KEY(store,sku,channel,day)) STRICT, WITHOUT ROWID;
        """)
        for begin, end in PLAN["evaluation"]:
            guard()
            detail, ids, score, limit = fold(db, (rows, x, y, days, trainable), begin, end, folder, stats)
            folds.append(detail)
            tests.extend(ids)
            for m in METHODS:
                estimates[m].append(score[m])
                limits[m].append(limit[m])
            memory.append(psutil.Process().memory_info().rss)
        require(len(tests) == len(set(tests)), "Repeated evaluation origin")
        combined = describe([rows[i] for i in tests], y[tests],
                            {m: np.concatenate(estimates[m]) for m in METHODS},
                            {m: np.concatenate(limits[m]) for m in METHODS}, pooled=True)
        metadata = dict(contract=expected, rows=len(tests), models=[r["modelId"] for r in folds])
        db.execute("INSERT INTO metadata VALUES(?)", (encode(metadata),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)] and
                db.execute("SELECT count(*) FROM scores").fetchone()[0] == len(tests), "Incomplete forecasts")
    require(expected == signature(source["sha256"], origins["sha256"]) and
            checked_artifact(root, DATASET, {"contract": contract(DATASET)})[0] == source, "Changed inputs")
    doc, path = install_database(temp_path, INDEX, metadata)
    stats.update(wallSeconds=time.perf_counter()-start, cpuSeconds=time.process_time()-cpu,
                 peakRss=getattr(psutil.Process().memory_info(), "peak_wset", None),
                 meanFoldEndRss=round(float(np.mean(memory))), bytes=path.stat().st_size)
    report = {**doc, "performance": stats, "support": dict(keys=origins["businessKeys"], eligible=len(rows),
              verifiedAgainstSQL=len(rows), missing=int((y == -1).sum()), negative=int((y == -2).sum())),
              "evidence": PLAN["status"], "release": PLAN["release"], "objective": PLAN["objective"],
              "eligibility": PLAN["eligibility"], "workload": PLAN["workload"], "inspection": PLAN["inspection"],
              "folds": folds, "pooled": combined}
    publish(root/(INDEX+"-results.json"), report)
    publish(root/(INDEX+".json"), doc)
    print(encode(combined["metrics"]))
    print(encode(stats))


if __name__ == "__main__":
    run()
