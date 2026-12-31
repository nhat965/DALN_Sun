"""Supplementary earlier-week study. All training, calibration and scoring use train only."""
import base64
import hashlib
import json
import subprocess

import numpy as np

from packages.dataset_manifest.freshretail import HOURS, REPO, REV, TRAIN, digest, require
from packages.retail_dashboard.retail_features import SEED, assemble, training_data
from packages.retail_dashboard.retail_metrics import choose_threshold
from packages.retail_dashboard.retail_models import Predictor, fit_model
from .retail_crosscheck import audit_block, rank_by_day

VERSION = "retail.pacing.v1"
POLICIES = ("chronological", "even", "history")


def schedule(slots, scores, threshold):
    """Calculate cumulative release limits exclusively from the preceding week."""
    eligible = scores >= np.float32(threshold)
    mass = 1 + np.bincount(slots[eligible], weights=scores[eligible], minlength=13)
    total = np.cumsum(mass)
    return np.ceil(10*(total/total[-1])).astype(int).tolist()


def select(rows, risk, origin, threshold, schedules):
    payload = {"schemaVersion": VERSION, "revision": REV, "split": "train", "origin": origin,
               "threshold": threshold, "pairs": rows.keys[:, [1, 6]].tolist(), "schedules": schedules,
               "littleEndianF32": base64.b64encode(risk[..., :13].astype('<f4').tobytes()).decode("ascii")}
    body = json.dumps(payload, allow_nan=False).encode("ascii")
    result = subprocess.run(["node", "scripts/retail_pacing.mjs"], cwd=REPO, input=body,
                            stdout=subprocess.PIPE, check=True, timeout=120)
    data = json.loads(result.stdout)
    require(data["schemaVersion"] == VERSION and data["sha256"] == hashlib.sha256(body).hexdigest()
            and tuple(data["picks"]) == POLICIES, "Unverified selection")
    return data


def totals(a):
    jobs, hits, early, days = map(int, a.sum(0))
    return {"storeDays": days, "jobs": jobs, "hits": hits, "leadAtLeastTwo": early,
            "false": jobs-hits, "earlyPerDay": early/days, "falsePerDay": (jobs-hits)/days,
            "precision": hits/jobs if jobs else None}


def paired_delta(a, base):
    require((a[:, 3] == base[:, 3]).all(), "Unpaired days")
    diff = a - base
    ids = np.random.default_rng(SEED).integers(len(a), size=(1000, len(a)))
    result = {}
    for name, v in [("early", diff[:, 2]), ("false", diff[:, 0]-diff[:, 1])]:
        means = v[ids].sum(1)/a[ids, 3].sum(1)
        result[name] = {"perDay": float(v.sum()/a[:, 3].sum()),
                        "ci95": np.quantile(means, [.025, .975]).tolist()}
    result["meetsCriterion"] = bool(result["early"]["ci95"][0] > 0 and result["false"]["ci95"][1] <= 0)
    return result


def measure(fit, panel, d):
    model, _ = fit_model(assemble(fit, 3, 7, d-7, fitting=True))
    predictor = Predictor(model)
    calibration = assemble(panel, 3, d-7, d)
    scores = predictor.predict("boost_history", calibration["x"])
    threshold = choose_threshold(calibration["lead"], scores)
    stores, store_index = np.unique(panel.keys[:, 1], return_inverse=True)
    schedules = {}
    for store in stores:
        mask = calibration["store"] == store
        schedules[int(store)] = schedule(calibration["slot"][mask], scores[mask], threshold)

    test = assemble(panel, 3, d, d+7)
    risk = np.full((len(panel.ordinal), 7, 16), -1, dtype='<f4')
    risk[np.searchsorted(panel.ordinal, test["ordinal"]), test["day"]-d, test["slot"]] = (
        predictor.predict("boost_history", test["x"]))
    stock = panel.values["stock"][:, d:d+7, HOURS]
    lead, issue, available = audit_block(stock, risk, threshold)
    picked = select(panel, risk, d, threshold, schedules)
    # Independently verify chronological assignments including every tied score.
    r, day, slot = np.nonzero(issue)
    active = rank_by_day(store_index[r], day, slot, risk[r, day, slot], panel.keys[r, 6]) <= 10
    control = set(zip(r[active], day[active], slot[active], strict=True))
    require(control == set(map(tuple, picked["picks"]["chronological"])), "Chronological assignment drift")
    results = {}
    for name, picks in picked["picks"].items():
        row, date, hour = np.asarray(picks, dtype=int).reshape(-1, 3).T
        require(((0 <= row) & (row < len(panel.ordinal)) & (0 <= date) & (date < 7)
                 & (0 <= hour) & (hour < 13)).all(), "Invalid origin")
        require(np.all(risk[row, date, hour] >= np.float32(threshold)), "Ineligible alert")
        store = store_index[row]
        require(np.bincount(store*7 + date, minlength=len(stores)*7).max() <= 10, "Capacity exceeded")
        wait = lead[row, date, hour]
        key = (row*7 + date)*16 + hour + wait
        require(np.unique(key[wait > 0]).size == int((wait > 0).sum()), "Duplicate hit")
        require(len(set(map(tuple, picks))) == len(picks), "Duplicate alert")
        by_store = [np.bincount(s, minlength=len(stores)) for s in (store, store[wait > 0], store[wait >= 2])]
        results[name] = np.column_stack([*by_store, np.full(len(stores), 7)])
    return results, {"origin": d, "fitExclusive": d-7, "calibrationRows": len(scores),
                     "origins": len(test), "eligibleEpisodes": available["reachable"],
                     "threshold": threshold, "modelSha256": digest(model), "inputSha256": picked["sha256"],
                     "picksSha256": digest(picked["picks"]), "results": {k: totals(x) for k, x in results.items()}}


def experiment(root):
    fit, panel = training_data(root)
    folds = []
    combined = {}
    for d in (56, 63):
        rows, record = measure(fit, panel, d)
        folds.append(record)
        for name, value in rows.items():
            combined[name] = combined.get(name, 0) + value
    return {"schemaVersion": VERSION, "mode": "TRAIN_ONLY_DIAGNOSTIC", "revision": REV,
            "input": TRAIN["sha256"], "split": "train", "horizon": 3, "budget": 10,
            "folds": folds, "byPolicy": {k: totals(x) for k, x in combined.items()},
            "bootstrap": {"unit": "store", "clusters": len(combined["chronological"]), "seed": SEED,
                          "resamples": 1000, "relativeTo": "chronological"},
            "paired": {k: paired_delta(x, combined["chronological"]) for k, x in combined.items()
                       if k != "chronological"}}
