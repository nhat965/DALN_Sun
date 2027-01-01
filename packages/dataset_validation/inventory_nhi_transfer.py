"""Replay a frozen 23 March model on later sessions, one bounded SQLite partition per morning."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import time

import lightgbm as lgb
import numpy as np
import psutil

from packages.dataset_manifest import inventory_nhi_transfer as transfer
from packages.dataset_manifest.inventory import guard, require, reserve, sha, study_root
from . import inventory_intraday as index
from . import inventory_intraday_study as forecast
from .inventory_index import checked_artifact, install_database, publish

NAME = index.NAME
RISK = forecast.RISK
STUDY = "nhi-transfer"
REBUILD = (ValueError, OSError, TypeError, KeyError, sqlite3.Error, RecursionError)


def output_folder(day, create=False):
    require(day in {r["date"] for r in transfer.plan()["dates"]}, "Unregistered morning")
    folder = study_root()
    for part in ("nhi-"+day, "study"):
        folder = folder/part
        require(not folder.is_symlink() and not folder.is_junction(), "Linked working partition")
        if create:
            folder.mkdir(exist_ok=True)
        require(folder.resolve() == folder, "Unexpected output path")
    return folder


def observation_contract(doc, date):
    return dict(schema=doc["schema"], dataset=NAME, revision=doc["revision"], date=date,
                manifest=transfer.MANIFEST_PIN, protocol=transfer.PIN,
                adapter=sha(Path(transfer.feed.__file__)), transformation=sha(Path(index.__file__)),
                transfer=sha(Path(transfer.__file__)), configuration=doc["configuration"])


def score_contract(source, date):
    return {**forecast.signature(source), "manifest": transfer.MANIFEST_PIN, "protocol": transfer.PIN,
            "transfer": sha(Path(__file__)), "date": date}


def load_model(protocol):
    spec = protocol["model"]
    folder = study_root()/"forecast-models"
    require(not folder.is_symlink() and not folder.is_junction() and spec["features"] == forecast.COLS
            and spec["horizon"] == forecast.HORIZON, "Unexpected transfer model or features")
    path = folder/(spec["sha256"] + ".lgb.txt")
    try:
        transfer.check(path, spec)
    except (ValueError, OSError):
        raise ValueError("Missing frozen model. Check the registered 23 March study and model version.") from None
    model = lgb.Booster(model_file=str(path))
    require(model.feature_name() == forecast.COLS and model.num_trees() == 60, "Different NHI model")
    return model


def read_panel(path, frames):
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        data = forecast.panel(db, {i: f for i, f in enumerate(frames)}, frames)
    require(np.all(data[2] >= data[3]) and np.all(np.diff(data[2]) > 0) and
            np.all(np.diff(data[3]) >= 0), "Unexpected transfer clock")
    return data


def predict(data, model, protocol):
    """Only features from the current prefix. No follow-up quantities or labels here."""
    stores, balances, posted, reported = data
    require(forecast.seconds(protocol["model"]["cutoff"]) < posted[0] and
            np.all(posted - reported <= 300), "Expired reading or training overlap")
    started = time.perf_counter()
    step, col, x = forecast.features(balances, posted, reported)
    at = time.perf_counter()
    # Rebuild each feature block independently from the prefix ending at the displayed cutoff.
    for t in range(len(posted)):
        guard()
        first = max(0, t-5)
        s, j, prefix = forecast.features(balances[first:t+1], posted[first:t+1], reported[first:t+1])
        # Local columns above cover all five available lags. Elapsed time uses the session origin.
        select = s == t-first
        origin = prefix[select]
        origin[:, 1] = (posted[t]-posted[0])/60
        require(np.array_equal(col[step == t], j[select]) and
                np.array_equal(x[step == t], origin, equal_nan=True), "Feature changed with future balances")
    checked = time.perf_counter()
    scores = model.predict(x, num_threads=3)
    require(np.all(np.isfinite(scores)) and np.all((scores >= 0) & (scores <= 1)), "Invalid predictions")
    baseline = np.asarray(protocol["bins"])[forecast.bin_id(x)]
    ranked = forecast.ranked(step, scores)
    infer = time.perf_counter()
    impacts = model.predict(x[ranked], pred_contrib=True, num_threads=3)
    error = float(np.max(np.abs(scores[ranked] - 1/(1+np.exp(-impacts.sum(axis=1))))))
    require(error < 1e-10, "Transfer explanation mismatch")
    explanations = [(int(t), stores[c//2], forecast.ITEMS[c % 2], json.dumps({
        "baseline": float(vec[-1]), "unit": "LOG_ODDS", "features": [
            {"key": k, "value": float(v) if np.isfinite(v) else None, "effect": float(a)}
            for k, v, a in zip(forecast.COLS, inputs, vec[:-1], strict=True)]
        }, separators=(",", ":"), allow_nan=False))
        for t, c, inputs, vec in zip(step[ranked], col[ranked], x[ranked], impacts, strict=True)]
    timing = dict(features=at-started, prefixChecks=checked-at, inferenceAndRanking=infer-checked,
                  explanations=time.perf_counter()-infer)
    return (step, col, scores, baseline, explanations), timing, error


def build_day(date, frames, doc, plan, model):
    start = time.perf_counter()
    reserve(plan["limits"]["buildPeakPerSession"])
    folder = output_folder(date, create=True)
    expected = observation_contract(doc, date)
    try:
        state, path = checked_artifact(folder, NAME, {"contract": expected})
        reused = True
    except REBUILD:
        with tempfile.NamedTemporaryFile(dir=folder, suffix=".part", delete=False) as tmp:
            staged = Path(tmp.name)
        with closing(sqlite3.connect(staged)) as db:
            meta = index.populate(db, expected, frames)
        state, path = install_database(staged, NAME, meta)
        publish(folder/(NAME+".json"), state)
        reused = False
    timing = dict(observations=time.perf_counter()-start)
    contract = score_contract(state["sha256"], date)
    try:
        marker, risk_db = checked_artifact(folder, RISK, {"contract": contract, "model": plan["model"]})
        score_reused, checks, error = True, 0, None
    except REBUILD:
        tic = time.perf_counter()
        data = read_panel(path, frames)
        timing["readPanel"] = time.perf_counter()-tic
        scored, methods, error = predict(data, model, plan)
        timing.update(methods)
        tic = time.perf_counter()
        marker, _ = forecast.publish_risk(folder, contract, data[0], scored, plan["model"])
        risk_db = folder/(RISK+"-"+marker["sha256"]+".sqlite")
        publish(folder/(RISK+".json"), marker)
        timing["writeScores"] = time.perf_counter()-tic
        score_reused, checks = False, len(frames)
    return dict(source=state["sha256"], indexBytes=path.stat().st_size, summary=state["summary"],
                scores=marker["sha256"], scoreBytes=risk_db.stat().st_size, predictions=marker["rows"],
                explanations=marker["explanations"], maxReconstructionError=error, featurePrefixChecks=checks,
                reused=reused, scoreReused=score_reused, timing=timing, wallSeconds=time.perf_counter()-start)


def build():
    start, cpu = time.perf_counter(), time.process_time()
    plan = transfer.plan()
    model = load_model(plan)
    doc, days = transfer.source()
    validation = transfer.prepare(False)
    report = {}
    for date, frames in days.items():
        guard()
        report[date] = build_day(date, frames, doc, plan, model)
        print(date, report[date]["predictions"], "predictions", flush=True)
    result = dict(protocol=transfer.PIN, manifest=transfer.MANIFEST_PIN, model=plan["model"]["sha256"],
                  validation=validation, days=report, cpuSeconds=time.process_time()-cpu, wallSeconds=time.perf_counter()-start,
                  peakWorkingSet=getattr(psutil.Process().memory_info(), "peak_wset", None))
    if any(not r["reused"] or not r["scoreReused"] for r in report.values()):
        publish(study_root()/(STUDY+"-build.json"), result)
    return result


def review_day(date, frames, doc, plan):
    folder = output_folder(date)
    state, path = checked_artifact(folder, NAME, {"contract": observation_contract(doc, date)})
    marker, risk_db = checked_artifact(folder, RISK, {"contract": score_contract(state["sha256"], date),
                                                     "model": plan["model"]})
    stores, data, posted, reported = read_panel(path, frames)
    step, col = np.nonzero(data > 0)
    require(len(step) == marker["rows"], "Different positive candidate set")
    scores = np.empty(len(step), dtype=np.float64)
    bins = np.empty(len(step), dtype=np.float64)
    with closing(sqlite3.connect(risk_db.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        for t in range(61):
            guard()
            sl = slice(*np.searchsorted(step, [t,t+1]))
            p = db.execute("SELECT store,sku,risk,baseline FROM predictions WHERE step=? ORDER BY store,sku", (t,))
            for k, (j, row) in enumerate(zip(col[sl], p, strict=True), sl.start):
                require(row[:2] == (stores[j//2], forecast.ITEMS[j % 2]), "Incorrect prediction order")
                scores[k], bins[k] = row[2:]
    require(np.isfinite(scores).all() and np.isfinite(bins).all() and
            int(forecast.ranked(step, scores).sum()) == marker["explanations"], "Different ranking size")
    # No label is read for ranking, and missing origin pairs never enter as zero demand.
    valid = step+forecast.HORIZON < len(data)
    actual = forecast.outcomes(data, step, col)
    held = np.array([int(s[3:],16) % 5 == 0 for s in stores])[col//2]
    methods = {"lightgbm": scores, "bins": bins, "prevalence": np.full(len(step), plan["frequency"])}
    result = {}
    for name, selector in (("all", step >= 0), ("heldFacilities", held), ("remainingFacilities", ~held),
                           ("MASK-A", col % 2 == 0), ("MASK-C", col % 2 == 1)):
        guard()
        group = forecast.evaluate(step[selector], actual[selector],
                                  {k: v[selector] for k, v in methods.items()}, valid[selector])
        group["facilities"] = int(np.unique(col[selector]//2).size)
        require(group["evaluated"] + group["missing"] + group["rightCensored"] == group["origins"],
                "Unaccounted forecast labels")
        result[name] = group
    return dict(source=state["sha256"], scores=marker["sha256"], dayOfWeek=datetime.fromisoformat(date).weekday(),
                sourceAgeSeconds=[int(min(posted-reported)), int(max(posted-reported))], cohorts=result)


def study():
    plan = transfer.plan()
    doc, days = transfer.source()
    start, cpu = time.perf_counter(), time.process_time()
    reserve(2_000_000)
    # Require all six forecast tables before evaluating any one morning.
    for date in days:
        folder = output_folder(date)
        src, _ = checked_artifact(folder, NAME, {"contract": observation_contract(doc, date)})
        checked_artifact(folder, RISK, {"contract": score_contract(src["sha256"], date), "model": plan["model"]})
    results = {}
    for date, frames in days.items():
        results[date] = review_day(date, frames, doc, plan)
        metrics = results[date]["cohorts"]["all"]["models"]
        print(date, {k: m["prAuc"] for k, m in metrics.items()}, flush=True)
    result = dict(protocol=transfer.PIN, manifest=transfer.MANIFEST_PIN, model=plan["model"]["sha256"],
                  classification=plan["status"], days=results, wallSeconds=time.perf_counter()-start,
                  cpuSeconds=time.process_time()-cpu, peakWorkingSet=getattr(psutil.Process().memory_info(), "peak_wset", None))
    publish(study_root()/(STUDY+"-evaluation.json"), result)
    return dict(mornings=len(results), wallSeconds=result["wallSeconds"])


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["prepare"]:
            result = transfer.prepare(True)
        case ["build"]:
            result = build()
        case ["study"]:
            result = study()
        case _:
            raise SystemExit("Use prepare, build or study")
    print(json.dumps(result, indent=2))
