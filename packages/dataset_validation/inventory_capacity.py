"""Check weekly allocation against original sales and frozen one-step predictions.

Independent of the projection, Javascript segment ranking and runtime simulator.
Uses a heap of individual packs, and verifies every SKU (including deferrals).
"""
from collections import Counter
from contextlib import closing
from datetime import date
from hashlib import sha256
from heapq import heapify, heappop, heappush
import json
from pathlib import Path
import sqlite3
import time

import numpy as np

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import guard, study_root
from .inventory_index import publish
from .inventory_weekly_ledger import digest_rows, forecasts, panel, pinned_inputs, schedule

PROTOCOL = "configs/research/inventory-weekly-capacity-v1.json"
METHODS = ["NONE", "MEAN_13", "POISSON", "Q50", "Q90", "MARGINAL_Q90", "MARGINAL_13"]
MEASURES = ["short", "allocated", "lots", "receivedSkus", "ending"]


def rank_and_fill(requested, score, need, cfg):
    slots, pack = cfg["slots"], cfg["pack"]
    available = cfg["units"]//pack
    rank, given = np.zeros_like(score), np.zeros_like(score)
    for j in range(1, len(METHODS)):
        # Column indices are in binary SKU order. The stable sort breaks ties.
        order = np.argsort(-score[:, j], kind="stable")
        order = order[score[order, j] > 0]
        rank[order, j] = np.arange(len(order))+1
        keep = order[:slots]
        if j <= 4:
            cum = np.minimum(available, np.cumsum(requested[keep, j]//pack))
            given[keep, j] = np.diff(cum, prepend=0)*pack
            continue
        # Score one additional pack only when its predecessor was received.
        history = need[:, keep].T.tolist()
        limits = requested[keep, j].tolist()
        amounts = [0]*len(keep)

        def next_lot(i):
            return -sum(min(pack*10, max(0, v-amounts[i]*10)) for v in history[i]), i

        heap = [next_lot(i) for i in range(len(keep))]
        heapify(heap)
        for _ in range(available):
            if not heap:
                break
            gain, i = heappop(heap)
            if not gain:
                break
            amounts[i] += pack
            if amounts[i] < limits[i]:
                heappush(heap, next_lot(i))
        given[keep, j] = amounts
    require(np.all(given <= requested) and (given >= 0).all() and (given % pack == 0).all() and
            (given.sum(axis=0) <= cfg["units"]).all() and ((given > 0).sum(axis=0) <= slots).all(),
            "Allocation violates a ceiling")
    return rank, given


def allocate(level, history, prediction, cfg):
    trailing = history.sum(axis=0)
    opening, base = schedule(level, trailing, prediction, {**cfg, "safety": 0})
    need = np.maximum(history-opening, 0)
    pack = cfg["pack"]
    hist = (need.max(axis=0)+pack*10-1)//(pack*10)*pack
    requested = np.column_stack((base, base[:, 4], hist))
    score = np.zeros_like(requested)
    score[:, 1] = (trailing+12)//13
    score[:, 2:5] = np.ceil(prediction*10).astype(np.int64)
    score[:, 1:5] = np.maximum(score[:, 1:5]-opening[:, None], 0)
    score[:, 5] = np.minimum(need, requested[:, 5]*10).sum(axis=0)
    score[:, 6] = need.sum(axis=0)
    rank, given = rank_and_fill(requested, score, need, cfg)
    return opening, requested, score, rank, given


def bound(gaps, cfg):
    """Unavoidable missed units in tenths. No plan uses this calculation."""
    width = cfg["pack"]*10
    budget = cfg["units"]//cfg["pack"]
    top = np.sort(gaps)[::-1][:cfg["slots"]]
    # Equivalent residual formulation. If the budget is tight, all allocated
    # packs are completely used. Otherwise only trailing remainders compete.
    whole = int((top//width).sum())
    if whole >= budget:
        return int(gaps.sum())-width*budget
    uncovered = np.sort(top % width)[::-1][budget-whole:]
    return int(gaps.sum()-top.sum()+uncovered.sum())


def settle(sales, cfg, order):
    opening, requested, score, rank, given = order
    gap = sales-opening
    ending = np.maximum(0, given*10-gap[:, None])
    short = np.maximum(0, gap[:, None]-given*10)
    uncapped = np.maximum(0, gap[:, None]-requested*10)
    deficits = np.maximum(0, gap)
    minimum = bound(deficits, cfg)
    table = {}
    for j, name in enumerate(METHODS):
        asked, allocated, missed = requested[:, j], given[:, j], int(short[:, j].sum())
        feasible = np.minimum(asked*10, deficits)
        after_request = int((deficits-feasible).sum())+bound(feasible, cfg)
        require(missed >= after_request >= minimum and
                (ending[:, j]-short[:, j] == opening+allocated*10-sales).all(), "Lost stock")
        units = int(allocated.sum())
        receiving = int((allocated > 0).sum())
        table[name] = dict(requested=int(asked.sum()), candidates=int((asked > 0).sum()), allocated=units,
                           receivedSkus=receiving, lots=units//cfg["pack"],
                           partial=int(((allocated > 0) & (allocated < asked)).sum()),
                           deferred=int(((asked > 0) & (allocated == 0)).sum()),
                           spareUnits=cfg["units"]-units, spareSlots=cfg["slots"]-receiving,
                           short=missed/10, ending=int(ending[:, j].sum())/10,
                           shortSkus=int((short[:, j] > 0).sum()), uncappedShort=int(uncapped[:, j].sum())/10,
                           capacityLoss=minimum/10, requestLoss=(after_request-minimum)/10,
                           allocationLoss=(missed-after_request)/10)
    week = dict(eligible=len(sales), opening=int(opening.sum())/10, sales=int(sales.sum())/10, byRule=table)
    profile = np.stack((requested, rank, score, given, short, ending, uncapped), axis=-1)
    return week, profile, short, ending


def grouped(masks, acc, given, short, ending):
    for key, mask in masks.items():
        for j, name in enumerate(METHODS):
            group = acc.setdefault(key, {}).setdefault(name, Counter())
            group.update(dict(n=int(mask.sum()), allocated=int(given[mask, j].sum()),
                              receivedSkus=int((given[mask, j] > 0).sum()), short=int(short[mask, j].sum())/10,
                              shortSkus=int((short[mask, j] > 0).sum()), ending=int(ending[mask, j].sum())/10))


def combine(weeks):
    out = {k: sum(w[k] for w in weeks) for k in ("eligible", "opening", "sales")}
    out["byRule"] = {}
    for key in METHODS:
        counts = Counter()
        for week in weeks:
            counts.update(week["byRule"][key])
        out["byRule"][key] = dict(counts)
    return out

def resample(columns, width):
    seed = 41827
    reps = np.zeros((2000, 39), dtype=np.int64)
    for row in reps:
        for offset in (0, 13, 26):
            size = 0
            while size < 13:
                seed = (1664525*seed+1013904223) % (1 << 32)
                week = (seed*13) >> 32
                for k in range(min(width, 13-size)):
                    row[offset+(week+k) % 13] += 1
                    size += 1
    require((reps.sum(axis=1) == 39).all(), "Invalid resamples")
    return np.sort(reps @ columns, axis=0)[[49, 1949]].T/10/39


def comparisons(weeks, per_sku, pairs, reference):
    def counts(numbers):
        return dict(lower=int((numbers < 0).sum()), tied=int((numbers == 0).sum()), higher=int((numbers > 0).sum()))

    cols = np.array([[int(10*w["byRule"][a][k])-int(10*w["byRule"][b][k])
                      for a, b in pairs for k in MEASURES] for w in weeks], dtype=np.int64)
    if reference:
        separate = resample(cols, 1)
        block = resample(cols, 4)
    result = {}
    for j, (a, b) in enumerate(pairs):
        stats = {}
        for k, key in enumerate(MEASURES):
            i = j*len(MEASURES)+k
            total = int(cols[:, i].sum())/10
            values = dict(diff=total, perWeek=total/len(weeks), weeks=counts(cols[:, i]))
            if reference:
                values.update(week95=separate[i].tolist(), block4Weeks95=block[i].tolist())
            if key == "short":
                delta = per_sku[:, METHODS.index(a)]-per_sku[:, METHODS.index(b)]
                require(delta.sum() == total*10, "SKU/week mismatch")
                values["skus"] = counts(delta)
            stats[key] = values
        result[a+"-"+b] = stats
    return result


def compute(p, raw, db):
    dates, ids, sales, book = panel(raw)
    require(p["policies"] == METHODS and p["weeksPerFold"] == p["historyWeeks"] == 13 and
            len(p["foldStart"]) == 3 and p["horizonWeeks"] == 1, "Unknown calendar")
    periods = {cfg["name"]: [] for cfg in p["settings"]}
    articles = {name: np.zeros((len(ids), len(METHODS)), dtype=np.int64) for name in periods}
    active = np.zeros(len(ids), dtype=bool)
    support, strata = Counter(), {}
    scores, eligibility = sha256(), sha256()
    for first in p["foldStart"]:
        origin = dates.index(date.fromisoformat(first))
        require(12 <= origin < len(dates)-13, "Insufficient history or labels")
        for i in range(origin, origin+13):
            guard()
            day = dates[i].isoformat()
            demand = forecasts(db, ids, day, first)
            issues = np.select([np.isnan(book[i]), book[i] < 0, book[i] > 100_000, np.isnan(demand[:, 0])],
                               ["missing", "negative", "limit", "noForecast"], default="complete")
            digest_rows(eligibility, ((day, sku, issue) for sku, issue in zip(ids, issues)))
            use = issues == "complete"
            support.update(issues.tolist())
            support.update(dict(origins=len(ids), planned=int(use.sum())))
            active |= use
            level = book[i, use].astype(np.int64)
            history = sales[i-12:i+1, use]
            same = (level > 0) & (book[i-3:i+1, use] == level).all(axis=0) & (history[-3:] > 0).any(axis=0)
            high = history.sum(axis=0) >= 130
            masks = dict(positive=level > 0, zero=level == 0, atLeast13=high, below13=~high,
                         unchangedWithSales=same, other=~same)
            # Freeze all decisions for this close before reading a later week.
            batch = [(cfg, allocate(level, history, demand[use], cfg)) for cfg in p["settings"]]
            observed = sales[i+1, use]
            for cfg, order in batch:
                name = cfg["name"]
                week, profile, short, ending = settle(observed, cfg, order)
                periods[name].append(dict(date=day, **week))
                articles[name][use] += short
                if name == "reference":
                    grouped(masks, strata, order[-1], short, ending)
                matrix = np.column_stack((level, observed, order[0], profile.reshape(len(level), -1)))
                digest_rows(scores, ((day, name, sku, *row) for sku, row in zip(ids[use], matrix.tolist())))
    contrasts = {name: comparisons(series, articles[name][active], p["pairs"], name == "reference")
                 for name, series in periods.items()}
    folds = {first: {name: combine(seq[j*13:j*13+13]) for name, seq in periods.items()}
             for j, first in enumerate(p["foldStart"])}
    return dict(support=dict(support), uniqueArticles=int(active.sum()), weekCount=len(periods["reference"]),
                totals={k: combine(v) for k, v in periods.items()}, folds=folds, strata=strata, contrasts=contrasts,
                weekly=periods["reference"], panelDigest=scores.hexdigest(), eligibilityDigest=eligibility.hexdigest())


def verify_study():
    start = time.perf_counter()
    p = json.loads((REPO/PROTOCOL).read_bytes())
    path = REPO/"configs/research/inventory-weekly-ledger-v1.json"
    require(sha(path) == p["sourceProtocolSha256"], "Changed ledger protocol")
    frozen = json.loads(path.read_bytes())
    raw, db_path = pinned_inputs(frozen)
    with closing(sqlite3.connect(db_path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        expected = compute(p, raw, db)
    target = study_root()/"weekly-capacity.json"
    require(not target.is_symlink() and not target.is_junction() and target.is_file() and
            target.stat().st_size < 2_000_000, "Missing capacity experiment")
    payload = target.read_bytes()
    report = json.loads(payload)
    for key, value in expected.items():
        actual = report["audit"][key] if key.endswith("Digest") else report[key]
        require(value == actual, f"Independent allocation mismatch on {key}")
    require(sha(raw) == frozen["parquet"] and sha(db_path) == frozen["forecastIndex"] == report["forecast"] and
            report["source"] == frozen["index"] and sha(target) == sha256(payload).hexdigest() and
            report["hashes"][PROTOCOL] == sha(REPO/PROTOCOL) and p["engine"] == report["version"] and
            all(p[k] == report[k] for k in ("schema", "status", "scope", "boundary")), "Input changed")
    count = expected["support"]["complete"]*len(METHODS)*len(p["settings"])
    require(count == report["audit"]["skuAllocations"] and expected["eligibilityDigest"] ==
            p["expected"]["eligibilityDigest"], "Wrong scored population")
    proof = dict(schema="inventory.weekly-capacity-check.1", status="VERIFIED", scope=p["scope"],
                 report=sha(target), verifier=sha(Path(__file__)), protocol=sha(REPO/PROTOCOL),
                 raw=sha(raw), forecastIndex=sha(db_path), panelDigest=expected["panelDigest"],
                 eligibilityDigest=expected["eligibilityDigest"], skuAllocations=count, verified=list(expected),
                 limits="The optimizer, arithmetic and resampling are checked against raw history and frozen estimates. "
                        "Does not verify physical stock, demand, lead time, economic impact or generalization.",
                 wallSeconds=time.perf_counter()-start)
    publish(study_root()/"weekly-capacity-check.json", proof)
    print(json.dumps(proof, indent=2))


if __name__ == "__main__":
    verify_study()
