"""Sharp missing-outcome bounds on already published, frozen Set D decisions.

This audit never writes to an observation, forecast, work queue or policy index.
The same hypothetical outcome applies to both forecasts for each missing key.
"""
from __future__ import annotations

from collections import defaultdict
from contextlib import closing
import hashlib
import json
import math
from typing import NamedTuple

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from .inventory_balance import INDEX, paired_rows, readonly, signature
from .inventory_balance_features import DATASET, NAME, PLAN as ORIGINAL, code_hashes, feature_contract
from .inventory_index import checked_artifact, contract, publish

PROTOCOL = "configs/research/inventory-balance-sensitivity-v1.json"
PIN = "925b849639de0674c5c3f100996996b82fda27c9d4d9a6c9f27443979b14d394"
REFERENCE = "reports/tasks/inventory_digital_twin_v1/forecasting_results.json"
PLAN = json.loads((REPO / PROTOCOL).read_bytes())
METHODS = ("lightgbm", "balanceOnly")
FILES = (PROTOCOL, PLAN["baselinePlan"], REFERENCE, "packages/dataset_validation/inventory_balance_sensitivity.py",
         "packages/dataset_validation/inventory_balance.py", "packages/dataset_validation/inventory_balance_features.py")


class Origin(NamedTuple):
    key: tuple  # store, article, channel, date
    scores: tuple[float, float]
    limits: tuple[float, float]
    outcome: int  # 1 zero, 0 positive, -1 absent, -2 negative


def fraction(numerator, denominator):
    return numerator / denominator if denominator else None


def brier(rows):
    """For a missing target y the paired loss difference is (p-q)(p+q)-2(p-q)y."""
    observed, zeros, changes = [], [], []
    for row in rows:
        p, q = row.scores
        if row.outcome == -1:
            zeros.append((p-q)*(p+q))
            changes.append(-2*(p-q))
        elif row.outcome >= 0:
            observed.append((p-q)*(p+q-2*row.outcome))
    m = len(changes)
    total = len(observed) + m
    known = math.fsum(observed)
    base = known + math.fsum(zeros)
    require(observed, "No observed outcome in window")
    shifts = sorted(changes)
    # Assign exactly j positives to the j smallest (largest) marginal changes.
    low, high = [base], [base]
    for x, y in zip(shifts, reversed(shifts)):
        low.append(low[-1]+x)
        high.append(high[-1]+y)
    # At m positives there is exactly one completion. Sum in a common order at this endpoint.
    low[-1] = high[-1] = math.fsum([base, *shifts])
    reversal = next((j for j in range(m+1)
                     if (known > 0 and low[j] < 0) or (known < 0 and high[j] > 0)), None)
    return dict(observed=known/len(observed), denominator=total,
                bounds=[min(low)/total, max(high)/total], firstPossibleReversal=reversal,
                fixedCount=[dict(hypotheticalZeroBalances=j, bounds=[low[j]/total, high[j]/total])
                            for j in sorted({i*m//4 for i in range(5)})])


def allocate(rows, method, k):
    # Match the historical workload order independently, including ties and unscorable cases.
    days = defaultdict(list)
    for i, row in enumerate(rows):
        store, sku, channel, day = row.key
        group = days[store, day]
        if row.scores[method] >= row.limits[method]:
            group.append((-row.scores[method], sku, channel, i))
    selected = {i for group in days.values() for *_, i in sorted(group)[:k]}
    return selected, len(days), sum(max(0, len(group)-k) for group in days.values())


def summarize(rows, k):
    positives = {i for i, row in enumerate(rows) if row.outcome == 1}
    missing = {i for i, row in enumerate(rows) if row.outcome == -1}
    audit = {i for i, row in enumerate(rows) if row.outcome == -2}
    results, selections = {}, []
    for j, name in enumerate(METHODS):
        picked, days, deferred = allocate(rows, j, k)
        selections.append(picked)
        hit = len(picked & positives)
        u, v, dropped = len(picked & missing), len(missing - picked), len(picked & audit)
        n = len(picked)-dropped
        results[name] = dict(eligibleStoreDays=days, selected=len(picked), deferred=deferred, hit=hit,
                             false=n-u-hit, unknown=u+dropped, negative=dropped, missing=u, otherMissing=v,
                             precision=[fraction(hit, n), fraction(hit+u, n)],
                             recall=[fraction(hit, len(positives)+v), fraction(hit+u, len(positives)+u)])
    first, second = selections
    additional, lost = len(missing & (first-second)), len(missing & (second-first))
    difference = results[METHODS[0]]["hit"] - results[METHODS[1]]["hit"]
    paired = dict(observed=difference, bounds=[difference-lost, difference+additional],
                  firstOnly=additional, secondOnly=lost, both=len(missing & first & second),
                  neither=len(missing - first - second))
    return dict(budget=k, methods=results, pairedHitDifference=paired)


def audit(rows, published):
    support = dict(origins=len(rows), evaluated=sum(r.outcome >= 0 for r in rows),
                   missing=sum(r.outcome == -1 for r in rows), negative=sum(r.outcome == -2 for r in rows))
    require(published["metrics"][METHODS[0]]["positives"] == sum(r.outcome == 1 for r in rows),
            "Changed target total")
    require(all(published[key] == value for key, value in support.items()), "Changed outcome coverage")
    result = brier(rows)
    comparison = published["metrics"]
    require(abs(result["observed"] - (comparison[METHODS[0]]["brier"]-comparison[METHODS[1]]["brier"])) < 1.1e-9,
            "Scores disagree with published Brier difference")
    budgets = [summarize(rows, k) for k in PLAN["budgets"]]
    for item in budgets:
        for name, estimate in item["methods"].items():
            record = next(v for v in published["workloads"][name] if v["budget"] == item["budget"])
            require(all(estimate[key] == record[key] for key in
                        ("hit", "false", "unknown", "deferred", "selected", "eligibleStoreDays")),
                    "Historical choice mismatch")
    return {**support, "observedZero": comparison[METHODS[0]]["positives"], "brierDifference": result,
            "workloads": budgets}


def load_scores(db, expected):
    models = {}
    for identity, spec in db.execute("SELECT id,fit FROM models"):
        require(hashlib.sha256(spec.encode("utf8")).hexdigest() == identity, "Model changed")
        models[identity] = json.loads(spec)
    require(set(models) == set(expected), "Model set mismatch")
    records = {}
    for row in db.execute("SELECT store,sku,channel,day,snapshot,model,risk,baseline FROM scores"):
        fit = models[row[5]]
        limits = tuple(fit["thresholds"][m] for m in METHODS)
        require(fit["first"] <= row[3] <= fit["last"] and row[:4] not in records
                and all(0 <= x <= 1 for x in (*row[6:], *limits)), "Invalid frozen prediction")
        records[row[:4]] = (row[4], row[5], row[6:], limits)
    return records


def run():
    require(sha(REPO / PROTOCOL) == PIN and PLAN["revision"] == ORIGINAL["revision"]
            and PLAN["source"] == DATASET and PLAN["rankings"] == list(METHODS), "Unknown assessment")
    root = study_root()
    reserve(1_000_000)
    implementations = code_hashes(FILES)
    source, data_path = checked_artifact(root, DATASET, {"contract": contract(DATASET)})
    features, feat_path = checked_artifact(root, NAME, {"contract": feature_contract(source["sha256"])})
    metadata, score_path = checked_artifact(root, INDEX, {"contract": signature(source["sha256"], features["sha256"])})
    published = json.loads((REPO / REFERENCE).read_bytes())["intervalRisk"]
    require(PLAN["forecastIndex"] == metadata["sha256"] == published["sha256"]
            and published["models"] == metadata["models"], "This study requires the registered frozen index")
    with closing(readonly(score_path)) as db:
        records = load_scores(db, metadata["models"])
    require(len(records) == metadata["rows"], "Incomplete frozen predictions")
    windows = defaultdict(list)
    for key, _, value in paired_rows(feat_path, data_path, source["summary"]["last"]):
        if key[:4] not in records:
            continue
        snapshot, model, scores, limits = records.pop(key[:4])
        require(key[5] == snapshot, "Different historical snapshot")
        outcome = -1 if value is None else -2 if value < 0 else int(value == 0)
        windows[model].append(Origin(key[:4], scores, limits, outcome))
    require(not records and set(windows) == set(published["models"]), "Missing forecast join")
    folds = []
    for old in published["folds"]:
        guard()
        folds.append(dict(first=old["fit"]["first"], last=old["fit"]["last"],
                          **audit(windows[old["modelId"]], old)))
    pooled = audit([r for batch in windows.values() for r in batch], published["pooled"])
    require(implementations == code_hashes(FILES), "Sources changed during audit")
    report = dict(schema=PLAN["schema"], status=PLAN["status"], release=PLAN["release"],
                  scope=PLAN["design"], direction="LightGBM minus balanceOnly. Lower Brier is better. More hits is better.",
                  assumptions=PLAN["limits"], implementations=implementations, index=metadata["sha256"],
                  inputs={DATASET: source["sha256"], NAME: features["sha256"]}, folds=folds, pooled=pooled)
    publish(root/"balance-sensitivity.json", report)
    print(json.dumps(pooled, indent=2, allow_nan=False))


if __name__ == "__main__":
    run()
