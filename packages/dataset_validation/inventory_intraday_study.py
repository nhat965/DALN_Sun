"""Compare polling and next-balance forecasts on the two registered archive windows."""
from __future__ import annotations

from contextlib import closing
import datetime as dt
import json
from pathlib import Path
import sqlite3
import tempfile
import time

import lightgbm as lgb
import numpy as np
import psutil

from packages.dataset_manifest import inventory_nhi as feed
from packages.dataset_manifest.inventory import guard, require, reserve, sha, study_root
from packages.retail_dashboard.retail_metrics import confusion
from . import inventory_forecast as forecasting
from .inventory_index import checked_artifact, install_database, publish
from .inventory_intraday import NAME, contract

RISK = "risk-tw-nhi"
ITEMS = ("MASK-A", "MASK-C")
COLS = ["small", "elapsedMinutes", "remaining", "change1", "change3", "change5",
        "drops5", "observed5", "zeros5", "ageSeconds"]
SEED = 2601
WINDOW = 61
HORIZON = 5


def signature(index):
    return dict(schema="inventory.nhi.risk.1", source=index, manifest=feed.PIN, protocol=feed.PROTOCOL_PIN,
                builder=sha(Path(__file__)), engine=sha(Path(forecasting.__file__)), features=COLS, seed=SEED)


def seconds(iso):
    return int(dt.datetime.fromisoformat(iso).timestamp())


def panel(db, files, publications):
    """-1 is an internal mask only. The source contains nonnegative integers."""
    day = publications[0]["published"][:10]
    stores = [s for s, in db.execute("SELECT store FROM roster WHERE day=? ORDER BY store", (day,))]
    lookup = {s: i*2 for i, s in enumerate(stores)}
    balances = np.full((WINDOW, 2*len(stores)), -1, dtype=np.int32)
    reported, posted = [], []
    earlier = {}
    for i, pub in enumerate(publications):
        guard()
        frame = pub["frame"]
        posted.append(seconds(pub["published"]))
        reported.append(seconds(files[frame]["instant"]))
        if frame in earlier:
            balances[i] = balances[earlier[frame]]
            continue
        earlier[frame] = i
        for store, a, c in db.execute("SELECT store,regular,small FROM observations WHERE frame=?", (frame,)):
            j = lookup[store]
            balances[i, j:j+2] = a, c
        require((balances[i] >= 0).sum() == files[frame]["rows"]*2, "Index row count changed")
    return stores, balances, np.array(posted), np.array(reported)


def events(values, posted, stride):
    """Count a detection only during a contiguous observed zero run. No interpolation."""
    x, j = np.nonzero((values[:-1] > 0) & (values[1:] == 0))
    counts = dict(onsets=len(x), observed=0, endedBeforeRead=0, gap=0, truncated=0)
    lag = []
    for start, column in zip(x+1, j):
        read = ((int(start)+stride-1)//stride)*stride
        for t in range(int(start), min(read+1, len(values))):
            if values[t, column] != 0:
                counts["gap" if values[t, column] < 0 else "endedBeforeRead"] += 1
                break
        else:
            if read >= len(values):
                counts["truncated"] += 1
            else:
                counts["observed"] += 1
                lag.append(int(posted[read]-posted[start]))
    require(counts["onsets"]*2 == sum(counts.values()), "Unexpected episode count")
    counts["delaySecondsP50P95"] = np.percentile(lag, [50, 95]).tolist() if lag else None
    return counts


def sign_report(truth, reading, fresh):
    support = truth >= 0
    observed = support & (reading >= 0)
    visible = observed & fresh[:, None]
    wrong_high = int(np.sum(visible & (truth == 0) & (reading > 0)))
    wrong_low = int(np.sum(visible & (truth > 0) & (reading == 0)))
    n = int(support.sum())
    count = int(visible.sum())
    return dict(n=n, compared=count, coverage=count/n if n else None, noReading=n-int(observed.sum()),
                tooOld=int(observed.sum())-count, falsePositiveBalance=wrong_high, falseZero=wrong_low,
                differentPositive=int(np.sum(visible & (truth > 0) & (reading > 0) & (truth != reading))),
                wrongSignRate=(wrong_high+wrong_low)/count if count else None)


def polling(values, posted, reported, strides):
    rows = {}
    active = np.arange(len(values))
    changing = (values[1:] >= 0) & (values[:-1] >= 0)
    delta = values[1:] - values[:-1]
    for k in strides:
        read_at = active - active % k
        read = values[read_at]
        age = posted - reported[read_at]
        rows[str(k)] = dict(publications=len(set(read_at)), ageSecondsP50P95=np.percentile(age, [50, 95]).tolist(),
                            carry=sign_report(values, read, np.ones(len(active), dtype=bool)),
                            max300=sign_report(values, read, age <= 300), episodes=events(values, posted, k))
    require(rows["1"]["carry"]["wrongSignRate"] == 0 and rows["1"]["carry"]["coverage"] == 1, "Invalid reference")
    different = np.r_[True, np.diff(reported) > 0]
    return dict(publicationBalances=int((values >= 0).sum()), publicationZeros=int((values == 0).sum()),
                sourceBalances=int((values[different] >= 0).sum()), sourceZeros=int((values[different] == 0).sum()),
                repeated=int((~different).sum()), gapAfterSeen=int(np.sum((values[1:] < 0) & (values[:-1] >= 0))),
                falls=int(np.sum(changing & (delta < 0))), rises=int(np.sum(changing & (delta > 0))),
                zeroToPositive=int(np.sum((values[1:] > 0) & (values[:-1] == 0))), strides=rows)


def features(values, posted, reported):
    """No future membership, outcomes, or fit statistics in the feature calculation."""
    step, j = np.nonzero(values > 0)
    now = values[step, j]
    columns = [j % 2, (posted[step]-posted[0])/60, now]
    lags = [now]
    for k in range(1, 6):
        before = values[np.maximum(0, step-k), j]
        lags.append(np.where((step >= k) & (before >= 0), before, np.nan))
    columns.extend(now-lags[k] for k in (1, 3, 5))
    columns.extend([sum((lags[i] < lags[i+1]).astype(int) for i in range(5)),
                    np.sum(np.isfinite(lags[:5]), axis=0), np.sum(np.array(lags[:5]) == 0, axis=0),
                    posted[step]-reported[step]])
    return step, j, np.column_stack(columns).astype(np.float32)


def outcomes(values, step, j):
    present = step + HORIZON < len(values)
    follow = values[np.minimum(step+HORIZON, len(values)-1), j]
    return np.where(present, follow, -1)


def bin_id(x):
    return x[:, 0].astype(int)*7 + np.searchsorted([10, 30, 60, 120, 300, 600], x[:, 2], side="right")


def ranked(step, scores):
    # Stable tie order follows sorted facility alias and then MASK-A, MASK-C.
    marked = np.zeros(len(scores), dtype=bool)
    for t in np.unique(step):
        locations = np.flatnonzero(step == t)
        order = np.argsort(-scores[locations], kind="stable")
        marked[locations[order[:(len(order)+99)//100]]] = True
    return marked


def alarms(y, marked):
    valid = y >= 0
    score = confusion(y[valid] == 0, marked[valid])
    return dict(**score, issued=int(marked.sum()), unresolved=int(np.sum(marked & ~valid)))


def episode_diagnostics(values, posted, reported, step, columns, flags):
    """Supplementary, after selection. One credit per observed transition. No bridge over a gap.

    This is a different target from a zero at the fifth publication. It looks
    for the first observed fall to zero within five steps of each selected positive.
    """
    starts, items = np.nonzero((values[:-1] > 0) & (values[1:] == 0))
    marked = np.zeros_like(values, dtype=bool)
    marked[step, columns] = flags
    require(marked.sum() == flags.sum() and np.all(values[marked] > 0), "Invalid positive origin")
    used = np.zeros_like(marked)
    leads, lengths = [], []
    for onset, item in zip(starts+1, items):
        matched = []
        for i in range(onset-1, max(-1, onset-HORIZON-1), -1):
            if values[i, item] <= 0:
                break
            if marked[i, item]:
                require(not used[i, item], "An origin cannot cover two episodes")
                matched.append(i)
                used[i, item] = True
        if matched:
            leads.append(int(posted[onset]-posted[matched[-1]]))
            lengths.append(len(matched))
    missed, missing, truncated = 0, 0, 0
    for origin, item in zip(*np.nonzero(marked & ~used)):
        future = values[origin+1:origin+1+HORIZON, item]
        if np.any(future < 0):
            missing += 1
        elif len(future) < HORIZON:
            truncated += 1
        else:
            require(np.all(future > 0), "Uncredited observed event")
            missed += 1
    require(int(used.sum()) == sum(lengths) and flags.sum() == sum(lengths)+missed+missing+truncated,
            "Unaccounted verification slots")
    republished = np.r_[False, np.diff(reported) == 0]
    return dict(issued=int(flags.sum()), onRepeatedSource=int(marked[republished].sum()), onsets=len(starts),
                covered=len(leads), untouched=len(starts)-len(leads), repeatedCredits=sum(lengths)-len(leads),
                noZeroObserved=missed, unknownGap=missing, rightCensored=truncated,
                recall=len(leads)/len(starts) if len(starts) else None,
                firstLeadSecondsP10P50P90=np.percentile(leads, [10, 50, 90]).tolist() if leads else None)


def evaluate(step, actual, tests, future_in_window):
    # Rank ALL positive origins before excluding unknown outcomes. Do not backfill slots.
    include = actual >= 0
    y = actual[include] == 0
    report = dict(origins=len(step), evaluated=int(include.sum()), positives=int(y.sum()),
                  missing=int(np.sum(~include & future_in_window)), rightCensored=int(np.sum(~future_in_window)),
                  models={})
    for name, pred in tests.items():
        take = ranked(step, pred)
        scores = forecasting.risk_scores(y, pred[include], .5)
        report["models"][name] = dict(**{k: scores[k] for k in ("prAuc", "brier", "ece", "reliability") if k in scores},
                                    topOnePercent=alarms(actual, take))
    return report


def fit_and_score(train, test, folder, cutoff):
    times = {}
    begin = time.perf_counter()
    store0, v, pos, src = train
    step, j, x = features(v, pos, src)
    future = outcomes(v, step, j)
    split = np.array([int(s[3:], 16) % 5 != 0 for s in store0])
    mask = split[j//2] & (future >= 0)
    x, y = x[mask], (future[mask] == 0)
    mu = float(y.mean())
    require(0 < mu < 1, "No training contrast")
    b = bin_id(x)
    smooth = (np.bincount(b, weights=y, minlength=14) + 20*mu)/(np.bincount(b, minlength=14)+20)
    times["trainingFeaturesSeconds"] = time.perf_counter()-begin
    begin = time.perf_counter()
    params = dict(objective="binary", seed=SEED, verbosity=-1, num_threads=3, num_leaves=15, min_data_in_leaf=200,
                  learning_rate=.06, force_col_wise=True, deterministic=True)
    model = lgb.train(params, lgb.Dataset(x, label=y, feature_name=COLS), num_boost_round=60)
    times["trainSeconds"] = time.perf_counter()-begin
    file = forecasting.serialized(model, folder, COLS, "binary", cutoff, NAME, HORIZON)
    metadata = dict(trainingOrigins=len(x), trainingPositives=int(y.sum()), frequency=mu, bins=smooth.tolist(),
                    trainingStores=int(np.unique(j[mask]//2).size), model=file, parameters=params)
    del x, y, future, b, j, step
    store, v, pos, src = test
    require(seconds(cutoff) < pos[0], "Temporal overlap")
    begin = time.perf_counter()
    step, j, x = features(v, pos, src)
    for last in (5, 30, 48):
        a, b, prefix = features(v[:last+1], pos[:last+1], src[:last+1])
        require(np.array_equal(step[step <= last], a) and np.array_equal(j[step <= last], b) and
                np.array_equal(x[step <= last], prefix, equal_nan=True), "Prefix leakage")
    times["scoringFeaturesSeconds"] = time.perf_counter()-begin
    begin = time.perf_counter()
    p = model.predict(x, num_threads=3)
    restored = lgb.Booster(model_file=str(folder/(file["sha256"]+".lgb.txt")))
    require(np.array_equal(p, restored.predict(x, num_threads=3)), "Reload changed scores")
    times["inferenceAndReloadSeconds"] = time.perf_counter()-begin
    scores = {"prevalence": np.full(len(p), mu), "bins": smooth[bin_id(x)], "lightgbm": p}
    eligible, actual = step+HORIZON < len(v), outcomes(v, step, j)
    held = np.array([int(s[3:], 16) % 5 == 0 for s in store])[j//2]
    require(not set(np.array(store)[j[held]//2]).intersection(np.array(store0)[split]), "Held facility reused")
    groups = {"all": step >= 0, "heldFacilities": held, "remainingFacilities": ~held,
              "MASK-A": (j % 2 == 0), "MASK-C": (j % 2 == 1)}
    results = {}
    for name, selector in groups.items():
        guard()
        result = evaluate(step[selector], actual[selector], {k: val[selector] for k, val in scores.items()}, eligible[selector])
        result["stores"] = int(np.unique(j[selector]//2).size)
        results[name] = result
    # The post-hoc count reuses the fixed calls, without fitting a new model
    # or using outcomes for ranking. Split by item after the combined ranking.
    episodes = {}
    for name, pred in scores.items():
        flagged = ranked(step, pred)
        counts = episode_diagnostics(v, pos, src, step, j, flagged)
        counts["items"] = {key: episode_diagnostics(v[:, k::2], pos, src, step[j % 2 == k],
                            j[j % 2 == k]//2, flagged[j % 2 == k]) for k, key in enumerate(ITEMS)}
        require(sum(item["covered"] for item in counts["items"].values()) == counts["covered"],
                "Inconsistent event coverage")
        episodes[name] = counts
    selected = ranked(step, p)
    begin = time.perf_counter()
    # Limit the local explanations to the exact inspection list. The base
    # value and all additive contributions are in log odds, never percentages.
    impacts = restored.predict(x[selected], pred_contrib=True, num_threads=3)
    error = float(np.max(np.abs(p[selected] - 1/(1+np.exp(-impacts.sum(axis=1))))))
    require(error < 1e-10 and np.isfinite(impacts).all(), "Explanation does not reconstruct risk")
    explanations = [(int(t), store[c//2], ITEMS[c % 2], json.dumps({
        "baseline": float(vec[-1]), "unit": "LOG_ODDS", "features": [
            {"key": key, "value": float(value) if np.isfinite(value) else None, "effect": float(contribution)}
            for key, value, contribution in zip(COLS, inputs, vec[:-1], strict=True)]
        }, separators=(",", ":"), allow_nan=False))
        for t, c, inputs, vec in zip(step[selected], j[selected], x[selected], impacts, strict=True)]
    times["explanationSeconds"] = time.perf_counter()-begin
    metrics = dict(fit=metadata, cohorts=results, timings=times, prefixChecks=3, reloadEqual=True,
                   explanations=dict(n=len(explanations), maxAbsoluteError=error, unit="LOG_ODDS"),
                   supplementary=dict(classification="POST_HOC", results=episodes,
                       target="First contiguous positive-to-zero transition within next five publications. "
                              "One credit per onset, earliest ranked origin in the previous positive run. "
                              "No bridge over a missing reading. Repeated publications keep their original slots. "
                              "Product split uses the global 1% ranking. Does not replace the fixed-time endpoint."))
    return metrics, (step, j, p, scores["bins"], explanations)


def publish_risk(root, expected, stores, x, model):
    step, columns, p, baseline, explanations = x
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        staged = Path(tmp.name)
    # Store predictions even at the last five origins. No outcome is stored with a score.
    with closing(sqlite3.connect(staged)) as db:
        db.executescript("""
            PRAGMA max_page_count=32000;
            CREATE TABLE predictions(step INTEGER, store TEXT, sku TEXT, risk REAL NOT NULL,
                 baseline REAL NOT NULL, PRIMARY KEY(step,store,sku)) STRICT, WITHOUT ROWID;
            CREATE TABLE explanations(step INTEGER, store TEXT, sku TEXT, payload TEXT NOT NULL,
                 PRIMARY KEY(step,store,sku)) STRICT, WITHOUT ROWID;
            CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        """)
        rows = ((int(t), stores[k//2], ITEMS[k % 2], float(score), float(ref))
                for t,k,score,ref in zip(step,columns,p,baseline))
        db.executemany("INSERT INTO predictions VALUES(?,?,?,?,?)", rows)
        db.executemany("INSERT INTO explanations VALUES(?,?,?,?)", explanations)
        require(db.execute("SELECT count(*) FROM predictions").fetchone()[0] == len(p), "Missing scores")
        meta = dict(contract=expected, model=model, rows=len(p), explanations=len(explanations))
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid forecast index")
    doc, path = install_database(staged, RISK, meta)
    return doc, path.stat().st_size


def study():
    start, cpu = time.perf_counter(), time.process_time()
    counter = psutil.Process()
    samples = [counter.memory_info().rss]
    reserve(310_000_000)
    root = study_root()
    source, dbpath = checked_artifact(root, NAME, {"contract": contract()})
    plan, doc = feed.plan(), feed.source()
    files = {f["frame"]: f for f in doc["files"]}
    panels, polling_metrics = [], {}
    with closing(sqlite3.connect(dbpath.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        for e, day in enumerate(plan["calendar"]["dates"]):
            window = doc["publications"][e*WINDOW:(e+1)*WINDOW]
            stores, balances, posted, reported = panel(db, files, window)
            panels.append((stores, balances, posted, reported))
            results = {sku: polling(balances[:, t::2], posted, reported, plan["polling"]["strides"])
                       for t, sku in enumerate(ITEMS)}
            polling_metrics[day] = dict(stores=len(stores), publications=len(posted), uniqueTimes=len(set(reported)),
                                        sourceAgeSeconds=[int(min(posted-reported)), int(max(posted-reported))], items=results)
            samples.append(counter.memory_info().rss)
    require(sum(v["sourceBalances"] for r in polling_metrics.values() for v in r["items"].values())
            == source["summary"]["observations"], "Distinct balance totals differ")
    duration = time.perf_counter()-start
    folder = root/"forecast-models"
    require(not folder.is_symlink() and not folder.is_junction(), "Invalid model location")
    folder.mkdir(exist_ok=True)
    forecast, x = fit_and_score(*panels, folder, doc["publications"][WINDOW-1]["published"])
    samples.append(counter.memory_info().rss)
    risk, size = publish_risk(root, signature(source["sha256"]), panels[-1][0], x, forecast["fit"]["model"])
    timing = dict(wallSeconds=time.perf_counter()-start, cpuSeconds=time.process_time()-cpu, pollingAndLoadSeconds=duration,
                  sampledRss=samples, peakWorkingSet=getattr(counter.memory_info(), "peak_wset", None))
    report = dict(protocol=feed.PROTOCOL_PIN, source=source["sha256"], classification="EXPLORATORY",
                  summary=source["summary"], polling=polling_metrics, forecast=forecast, risk=risk, riskBytes=size,
                  timing=timing, evidence="An archive timestamp is a proxy. Errors compare publications only. "
                  "Unknown movements, no POS, no shelf labels. Conditional hypotheses. No changes to P0 or work ranks.",
                  denominator="One item and one facility per observed publication. Distinct source totals separate. "
                  "Rank the highest ceil(1%) within each publication and cohort before excluding missed follow-ups.")
    publish(root/"nhi-study.json", report)
    publish(root/(RISK+".json"), risk)
    return dict(index=risk["sha256"], observations=source["summary"]["observations"], rows=len(x[0]), timing=timing)
