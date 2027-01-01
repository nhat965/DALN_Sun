"""Reproducible fold summaries, including no-work days and independent parity."""
import csv
import datetime as dt
import json
import os
import tempfile
import time
from pathlib import Path

import numpy as np
from sklearn.metrics import average_precision_score

from packages.dataset_manifest.freshretail import digest, require, write_json
from packages.dataset_manifest.retail_study import (
    PROTOCOL, PROTOCOL_SHA, code_sha, file_ref, guard, read_fold, read_locked,
)
from packages.retail_dashboard.retail_metrics import calibration
from . import allocation_check as audit, allocation_events as events, allocation_rollup as report


def calibration_metrics(score, lead, target):
    y = lead >= target
    return {"n": len(y), "positives": int(y.sum()), "ap": float(average_precision_score(y, score)),
            "brier": float(np.mean(np.square(score-y.astype(np.float32)), dtype=np.float64)),
            "ece10": calibration(y, score)}


def by_hour(result):
    issued = result.issue
    credit = result.lead_at_episode
    def hourly(value):
        return value.sum(axis=(1, 3)).T
    origin = np.stack([hourly(issued), hourly(issued & (result.lead >= 2)), hourly(issued & (result.lead == 1)),
                       hourly(issued & (result.lead == 0))], axis=-1)
    episode = np.stack([hourly(np.broadcast_to(result.reachable, credit.shape)),
                        hourly(credit >= 2), hourly(credit == 1), hourly(result.miss["exhausted"])], axis=-1)
    return origin, episode


def measure(root, tag, meta, trace):
    n = len(trace["variants"])
    scores = np.empty(meta["origins"], dtype=[("score", "<f4"), ("early", "<f4"), ("lead", "i1")])
    pos = 0
    day_counts, paired, stores, sizes, signals = [], [], [], [], []
    categories, examples = {}, {}
    activity, discounts, by_origin, by_onset = 0, 0, 0, 0
    candidates = {"saved", "lost", "near"}
    for store, products, category, count, week, lead, checked in audit.verified_stores(root, meta, trace):
        stock = week["stock"].transpose(1, 2, 0)
        result = events.adjudicate(stock, lead, checked)
        day_counts.append(result.daily)
        paired.append(result.paired)
        stores.append(store)
        sizes.append(len(products))
        signals.append(count)
        if len(examples) < 3:
            examples.update(result.examples(store, products, trace["variants"], candidates - set(examples)))
        origin, onset = by_hour(result)
        by_origin += origin
        by_onset += onset
        activity += result.slices(week["activity"].T, 2)
        discounts += result.slices(week["discounted"].T, 2)
        unique, codes = np.unique(category, return_inverse=True)
        groups = result.slices(np.broadcast_to(codes, (7, len(products))), len(unique))
        for key, counts in zip(unique, groups, strict=True):
            categories[key] = categories.get(key, 0) + counts
        eligible = (week["score"] >= 0) & (lead.transpose(2, 0, 1) >= 0)
        size = int(eligible.sum())
        sl = slice(pos, pos+size)
        scores["score"][sl] = week["score"][eligible]
        scores["early"][sl] = week["early"][eligible]
        scores["lead"][sl] = lead.transpose(2, 0, 1)[eligible]
        pos += size
    require(pos == meta["origins"], "Unexpected incomplete outcomes")
    stats = {"any3": calibration_metrics(scores["score"], scores["lead"], 1)}
    if meta["auxiliary"]:
        stats.update(originalOnEarly=calibration_metrics(scores["score"], scores["lead"], 2),
                     calibratedEarly=calibration_metrics(scores["early"], scores["lead"], 2),
                     meanRankOnEarly=calibration_metrics((scores["score"] + scores["early"])*np.float32(.5),
                                                         scores["lead"], 2))
    for example in examples.values():
        day = dt.date.fromisoformat(meta["firstDate"]) + dt.timedelta(days=example.pop("dayOffset"))
        example.update(fold=meta["fold"], date=day.isoformat())
    model = read_locked(root / (tag + "-model.json"), meta["inputSha256"])
    stores = np.array(stores)
    transfer = tag == "lt"
    fit = np.isin(stores, model["fitStores"]) if not transfer else np.zeros(len(stores), dtype=bool)
    threshold = np.isin(stores, model["thresholdStores"])
    external = (stores % 11 == 0) & (stores % 13 != 3) & (not transfer)
    require(not (external & (fit | threshold)).any() and int(external.sum()) == meta["externalStores"],
            "External means neither training nor threshold")
    block = dict(stores=stores, size=np.array(sizes), signals=np.array(signals),
                 daily=np.stack(day_counts), paired=np.stack(paired), activity=activity, discount=discounts,
                 categoryIds=np.array(sorted(categories)), categoryTotals=np.stack([categories[k] for k in sorted(categories)]),
                 fit=fit, threshold=threshold, external=external, transfer=np.array([transfer]),
                 stable=np.isin(stores, model.get("stablePanel", [])), byOrigin=by_origin, byOnset=by_onset)
    totals = block["daily"].sum(axis=(0, 2))
    require(np.array_equal(activity.sum(axis=0)[:, :4], totals[:, 1:5])
            and np.array_equal(discounts.sum(axis=0)[:, :4], totals[:, 1:5])
            and np.array_equal(block["categoryTotals"].sum(axis=0)[:, :4], totals[:, 1:5])
            and np.array_equal(by_origin.sum(axis=0), totals[:, 1:5])
            and np.array_equal(by_onset.sum(axis=0)[:, 0], totals[:, 7]), "Unbalanced breakdown")
    cohort = {"fitStores": len(model["fitStores"]), "thresholdStores": len(model["thresholdStores"]),
              "scoredStores": len(stores), "external": int(external.sum()), "fitPairs": model["fitPairs"],
              "thresholdPairs": model["thresholdPairs"], "scoredPairs": sum(sizes),
              "fitRows": model["fitRows"], "calibrationRows": model["calibrationRows"],
              "fitThresholdOverlap": int((fit & threshold).sum()) if not transfer else None}
    return block, {"examples": examples, "modelScores": stats, "cohort": cohort,
                   "cellsCompared": int(n*sum(sizes)*7*13), "mismatches": 0}


def evaluate_fold(root, d):
    guard()
    tag = "lt" if d == "lt" else f"d{d}"
    t0 = time.perf_counter()
    meta = read_fold(root, d)
    record_file = root / (tag + "-metrics.json")
    artifact = root / (tag + "-counts.npz")
    if not record_file.exists():
        audit.run_node(root, d)
    trace = audit.read_trace(root, tag, meta)
    source = code_sha(__file__, audit.__file__, events.__file__, report.__file__)
    signature = digest([source, meta["foldSha256"], trace["inputSha256"], trace["traceSha256"]])
    if record_file.exists():
        saved = read_locked(record_file, signature)
        require(file_ref(artifact) == saved["counts"], "Summary checkpoint mismatch")
        with np.load(artifact, allow_pickle=False) as arrays:
            return saved, dict(arrays)
    arrays, details = measure(root, tag, meta, trace)
    with tempfile.NamedTemporaryFile(suffix=".part", dir=root, delete=False) as tmp:
        np.savez_compressed(tmp, **arrays)
    os.replace(tmp.name, artifact)
    saved = {"inputSha256": signature, "codeSha256": source, "counts": file_ref(artifact),
             "fold": d, "firstDate": meta["firstDate"], "threshold": meta["threshold"],
             "modelSha256": meta["modelSha256"], "primarySha256": meta["primarySha256"],
             "protocolSha256": meta["protocolSha256"], "dataSha256": meta["dataSha256"],
             "index": meta["index"], "foldSha256": meta["foldSha256"], "origins": meta["origins"],
             "selectorSha256": trace["selectorSha256"], "traceSha256": trace["traceSha256"],
             "node": trace.get("performance"), "elapsed": time.perf_counter()-t0, **details}
    write_json(record_file, saved)
    print(f"Independent parity d={d} cells={saved['cellsCompared']} seconds={saved['elapsed']:.2f}", flush=True)
    return saved, arrays


def store_breakdown(path, stores, sizes, matrix, paired):
    with tempfile.NamedTemporaryFile("w", dir=path.parent, newline="", encoding="utf8", delete=False) as f:
        w = csv.writer(f, lineterminator="\n")
        fields = ("issued", "early", "near", "false", "exhausted")
        w.writerow(["store", "catalog", "storeDays",
                    *(arm+"_"+k for arm in audit.ARMS[:4] for k in fields), *events.PAIRED])
        for s, size, counts, cross in zip(stores, sizes, matrix, paired, strict=True):
            w.writerow([s, size, counts[0, 0], *(x[events.FIELDS.index(k)] for x in counts[:4] for k in fields), *cross])
    os.replace(f.name, path)


def study_result(root, group):
    transfer = group == "transfer"
    folds = ["lt"] if transfer else PROTOCOL["folds"][group]
    variants = audit.ARMS[:4] if transfer else audit.ARMS
    receipts, records = zip(*(evaluate_fold(root, d) for d in folds), strict=True)
    combined, matrix, paired = report.summarize(records, variants)
    weekly = []
    examples = {}
    for receipt, record in zip(receipts, records, strict=True):
        data = record["daily"].sum(2)
        weekly.append({**receipt, "policies": report.totals(data, variants),
                       "paired": report.paired_counts(record["paired"].sum(1)),
                       "bootstrap": report.bootstrap(data, variants)})
        for key, example in receipt["examples"].items():
            examples.setdefault(key, example)
    split = root / (group + "-slices.json")
    stores = root / (group + "-stores.csv")
    write_json(split, report.breakdown(records, variants))
    store_breakdown(stores, records[0]["stores"], records[0]["size"], matrix, paired)
    metrics = {"schemaVersion": "retail.allocation.metrics.v2", "mode": "RESEARCH_ONLY",
               "evidenceClass": "PUBLIC_RESEARCH_DATA", "population": group, "protocolSha256": PROTOCOL_SHA,
               "scope": "TEMPORAL_TRANSFER" if transfer else "RETROSPECTIVE_ONLY",
               "weeks": weekly, "combined": combined, "examples": examples,
               "slices": file_ref(split), "storeTable": file_ref(stores)}
    write_json(root / (group + "-results.json"), metrics)
    return metrics
