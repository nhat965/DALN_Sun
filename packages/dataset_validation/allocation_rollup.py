"""Cluster paired counts and report the actual joint episode outcomes."""
import numpy as np

from packages.dataset_manifest.freshretail import require
from packages.dataset_manifest.retail_study import PROTOCOL
from .allocation_events import EXHAUST, FIELDS, PAIRED, SEGMENTS


def rate(n, d):
    return float(n/d) if d else None


def row(values):
    m = dict(zip(FIELDS, map(int, values), strict=True))
    days, issued, reachable, all_runs = [m[k] for k in ("storeDays", "issued", "reachable", "allEpisodes")]
    hits = m["early"] + m["near"]
    miss = {k: m.pop(k) for k in ("below", "cooldown", "exhausted", "deferred")}
    require(hits + sum(miss.values()) == reachable and hits + m["false"] + m["incompleteWork"] == issued,
            "Wrong analysis denominator")
    dist = [m.pop(k) for k in EXHAUST]
    require(sum(dist) == m["fullDays"], "Exhaustion histogram")
    hours = np.repeat(np.arange(6, 19), dist)
    m.update(hits=hits, jobsPerDay=rate(issued, days), earlyPerDay=rate(m["early"], days),
             falsePerDay=rate(m["false"], days), precision=rate(hits, issued),
             reachableRecall=rate(hits, reachable), allRecall=rate(hits, all_runs),
             missedReachable=reachable-hits, miss=miss, exhaustedFraction=rate(m["fullDays"], days),
             idleFraction=rate(m["idleDays"], days), exhaustedBy12=sum(dist[:7]),
             exhaustionHours=dist, medianExhaustedHour=float(np.median(hours)) if len(hours) else None)
    return m


def totals(matrix, variants):
    # Dimensions [store, policy, field]. Each store retains every included day.
    require(np.all(matrix[:, :, 0] == matrix[:, :1, 0]) and np.all(matrix[:, :, 7] == matrix[:, :1, 7]),
            "Mismatched policy coverage")
    results = {k: row(x) for k, x in zip(variants, matrix.sum(axis=0), strict=True)}
    base = results["P0"]
    results["SILENT"] = {"storeDays": base["storeDays"], "issued": 0, "false": 0, "near": 0, "early": 0,
                         "earlyPerDay": 0, "falsePerDay": 0, "precision": None, "reachable": base["reachable"],
                         "missedReachable": base["reachable"], "reachableRecall": 0 if base["reachable"] else None,
                         "allEpisodes": base["allEpisodes"], "allRecall": 0 if base["allEpisodes"] else None,
                         "idleFraction": 1., "duplicates": 0, "fullDays": 0, "medianExhaustedHour": None}
    return results


def bootstrap(matrix, variants):
    require(len(matrix) > 1, "Need multiple clusters")
    seed = PROTOCOL["seed"]
    resamples = PROTOCOL["metrics"]["resamples"]
    draw = np.random.default_rng(seed).integers(len(matrix), size=(resamples, len(matrix)))
    days = matrix[:, 0, FIELDS.index("storeDays")]
    denominators = days[draw].sum(axis=1)
    comparisons = [(arm, "P0") for arm in variants[1:4]]
    if "P2_EARLY" in variants:
        comparisons.extend([("P0_EARLY", "P0"), ("P2_EARLY", "P2")])
    result = {}
    for name, baseline in comparisons:
        change = matrix[:, variants.index(name)] - matrix[:, variants.index(baseline)]
        item = {}
        for field in ("early", "false", "issued", "near"):
            diff = change[:, FIELDS.index(field)]
            boot = diff[draw].sum(axis=1)/denominators
            item[field] = {"delta": int(diff.sum()), "perDay": float(diff.sum()/days.sum()),
                           "ci95": np.quantile(boot, [.025, .975]).tolist()}
        item["meetsStatisticalCriterion"] = bool(item["early"]["ci95"][0] > 0 and item["false"]["ci95"][1] <= 0)
        result[name+"-"+baseline] = item
    return {"unit": "store", "resamples": resamples, "seed": seed, "clusters": len(matrix),
            "storeDays": int(days.sum()), "contrasts": result}


def paired_counts(data):
    paired = dict(zip(PAIRED, map(int, data.sum(0)), strict=True))
    require(paired["both"] == sum(paired[k] for k in PAIRED[4:]), "Invalid lead transition count")
    return paired


def stores_delta(stores, matrix):
    diff = matrix[:, 2] - matrix[:, 0]
    early, false = (diff[:, FIELDS.index(k)] for k in ("early", "false"))
    better = (early > 0) & (false <= 0)
    worse = (early < 0) & (false >= 0)
    def heads(mask, sign):
        subset = np.flatnonzero(mask)
        take = np.lexsort((stores[subset], sign * false[subset], -sign * early[subset]))
        return [{"store": int(stores[i]), "earlyDelta": int(early[i]), "falseDelta": int(false[i]),
                 "days": int(matrix[i, 0, 0])} for i in subset[take[:5]]]
    return {"moreEarlyNoMoreFalse": int(better.sum()), "fewerEarlyNoFewerFalse": int(worse.sum()),
            "other": int((~(better | worse)).sum()), "earlyUp": int((early > 0).sum()),
            "earlyDown": int((early < 0).sum()), "falseDown": int((false < 0).sum()),
            "falseUp": int((false > 0).sum()), "best": heads(better, 1), "worst": heads(worse, -1)}


def summarize(records, variants):
    """Merge fold blocks. Preserve within-store pairing across different weeks."""
    stores = records[0]["stores"]
    require(all(np.array_equal(r["stores"], stores) for r in records), "Unbalanced store panel")
    matrix = sum(r["daily"].sum(2) for r in records)
    pairs = sum(r["paired"].sum(1) for r in records)
    result = {"policies": totals(matrix, variants), "bootstrap": bootstrap(matrix, variants),
              "paired": paired_counts(pairs), "stores": stores_delta(stores, matrix)}
    groups = {}
    # Static and time-dependent groups count exactly the store-weeks that
    # belong to the stratum. Do not classify a whole period from a future week.
    for r in records:
        masks = {"small": r["size"] <= 40, "medium": (r["size"] > 40) & (r["size"] <= 70),
                 "large": r["size"] > 70, "sparse": r["signals"] < 13, "dense": r["signals"] >= 13}
        if r["transfer"][0]:
            masks.update(stablePanel=r["stable"], changedPanel=~r["stable"])
        else:
            masks.update(fit=r["fit"], notInFit=~r["fit"], threshold=r["threshold"], external=r["external"])
        for key, mask in masks.items():
            groups.setdefault(key, np.zeros_like(matrix))
            groups[key] += r["daily"].sum(2) * mask[:, None, None]
    result["groups"] = {}
    for key, group in groups.items():
        included = group[:, 0, 0] > 0
        view = group[included]
        compact = {arm: {k: row[k] for k in ("storeDays", "issued", "early", "near", "false", "reachable",
                   "earlyPerDay", "falsePerDay", "precision", "reachableRecall")}
                   for arm, row in totals(view, variants).items() if arm in variants[:4]} if len(view) else {}
        result["groups"][key] = {"stores": len(view), "policies": compact}
        if key in {"external", "stablePanel"} and len(view) > 1:
            result["groups"][key]["bootstrap"] = bootstrap(view, variants)
    return result, matrix, pairs


def breakdown(records, variants):
    fields = ["issued", "early", "near", "false"]
    by_origin = sum(r["byOrigin"] for r in records)
    by_onset = sum(r["byOnset"] for r in records)
    categories = {}
    for r in records:
        for key, counts in zip(r["categoryIds"], r["categoryTotals"], strict=True):
            categories[int(key)] = categories.get(int(key), 0)+counts
    return {"arms": list(variants), "origin": {"first": 6, "fields": fields, "hourArmCounts": by_origin.tolist()},
            "episode": {"first": 6, "fields": ["reachable", "early", "near", "budgetMiss"],
                        "hourArmCounts": by_onset.tolist()},
            "skuDayFields": list(SEGMENTS),
            "activityFlag": sum(r["activity"] for r in records).tolist(),
            "discounted": sum(r["discount"] for r in records).tolist(),
            "category": {k: v.tolist() for k, v in sorted(categories.items())}}
