"""Reconcile already published aggregate counts. No Parquet, SQLite, model or labels are opened."""
import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, write_json
from packages.dataset_manifest.retail_study import (
    LT_SHA, PROTOCOL, PROTOCOL_SHA, SOURCE, TRANSFER, check_disk, file_ref, read_locked,
)
from .allocation_check import ARMS, K, selector_sha
from .allocation_events import FIELDS, PAIRED
from .allocation_rollup import paired_counts, totals

GROUPS = ("development", "retrospective", "transfer")
KEYS = ("issued", "early", "near", "false")
INDEX = [FIELDS.index(key) for key in KEYS]


def pick(source, *keys):
    return {key: source[key] for key in keys}


def published(root, group):
    """Validate the receipt first. No path from a receipt is used for file access."""
    require(group in GROUPS, "Unknown study")
    lt = group == "transfer"
    if lt:
        lock = read_locked(REPO / "reports/tasks/retail_alert_policy_v2/lt_lock.json")
        entry = read_locked(root / "lt-once.json", lock["inputSha256"])
        require(lock == read_locked(root / "lt-lock.json") and lock["transferSha256"] == LT_SHA
                and lock["selectorSha256"] == selector_sha() and lock["modelSha256"] == entry["modelSha256"],
                "Transfer lock mismatch")
        ref = entry["results"]
    else:
        entry = read_locked(root / (group + "-published.json"))
        checksum = entry.pop("publicationSha256")
        require(digest(entry) == checksum and entry["protocolSha256"] == PROTOCOL_SHA and entry["group"] == group
                and entry["selectorSha256"] == selector_sha(), "Unpublished study")
        ref = entry["review"]
    path = root / (group + "-results.json")
    require(file_ref(path) == ref, "Report digest mismatch")
    results = read_locked(path)
    folds = ["lt"] if lt else PROTOCOL["folds"][group]
    require(results["population"] == group and results["protocolSha256"] == PROTOCOL_SHA
            and results["scope"] == ("TEMPORAL_TRANSFER" if lt else "RETROSPECTIVE_ONLY")
            and [w["fold"] for w in results["weeks"]] == folds, "Wrong reporting period")
    if lt:
        week = results["weeks"][0]
        require(week["primarySha256"] == lock["primarySha256"] and week["threshold"] == lock["threshold"]
                and week["foldSha256"] == entry["foldSha256"] and week["modelSha256"] == lock["modelSha256"],
                "Wrong transfer run")
    else:
        require(entry["folds"] == [pick(w, "fold", "foldSha256", "traceSha256", "modelSha256", "cellsCompared")
                                   for w in results["weeks"]], "Wrong weekly receipt")
    require(file_ref(root / (group + "-slices.json")) == results["slices"]
            and file_ref(root / (group + "-stores.csv")) == results["storeTable"], "Changed rollup")
    return results, ref


def diagnostic_days(days, catalog):
    """Explanatory partitions, never inputs to a selection rule or a statistical gate."""
    first, second = days[:, 0], days[:, 2]
    x, y = first[:, :, INDEX], second[:, :, INDEX]
    require(np.all(x[:, :, 0] == x[:, :, 1:].sum(2)) and np.all(y[:, :, 0] == y[:, :, 1:].sum(2)),
            "Work lacks a resolved outcome")
    jobs = x[:, :, 0]
    other = y[:, :, 0]
    size = catalog[:, None]

    def split(groups):
        strata = np.stack([np.broadcast_to(mask, jobs.shape) for mask in groups.values()])
        require((strata.sum(0) == 1).all(), "Overlapping day groups")
        return {key: {"storeDays": int(mask.sum()),
                      "delta": dict(zip(KEYS, map(int, (y[mask]-x[mask]).sum(0)), strict=True))}
                for key, mask in zip(groups, strata, strict=True)}

    return {
        "spend": split({"bothFull": (jobs == K) & (other == K), "equalPartial": (jobs < K) & (jobs == other),
                        "fewer": other < jobs, "more": other > jobs}),
        "catalog": split({"atMost10": size <= 10, "11to40": (size > 10) & (size <= 40),
                          "above40": size > 40}),
    }


def explain_pair(combined):
    paired, policies = combined["paired"], combined["policies"]
    a, b = policies["P0"], policies["P2"]
    saved_early = b["early"] - paired["bothEarly"] - paired["nearToEarly"]
    lost_early = a["early"] - paired["bothEarly"] - paired["earlyToNear"]
    fewer = a["issued"] - b["issued"]
    extra = paired["p2Only"] - paired["p0Only"]
    require(0 <= saved_early <= paired["p2Only"] and 0 <= lost_early <= paired["p0Only"]
            and a["false"] - b["false"] == extra + fewer
            and b["early"] - a["early"] == saved_early - lost_early + paired["nearToEarly"] - paired["earlyToNear"],
            "Unreconciled early or false delta")
    return {"p2OnlyEarly": saved_early, "p0OnlyEarly": lost_early, "fewerJobs": fewer, "extraHits": extra}


def slice_changes(slices, all_policies):
    def change(counts):
        return dict(zip(KEYS, map(int, counts[2, :4] - counts[0, :4]), strict=True))

    def checked(rows):
        values = np.array(rows, dtype=np.int64)
        expected = [[all_policies[arm][k] for k in KEYS] for arm in slices["arms"]]
        require(np.array_equal(values.sum(0)[:, :4], expected), "Inconsistent attribution")
        return values

    cats = list(slices["category"])
    groups = checked(list(slices["category"].values()))
    largest = sorted(range(len(cats)), key=lambda i: (-groups[i, 0, 4], int(cats[i])))[:4]
    hours = checked(slices["origin"]["hourArmCounts"])
    require(tuple(slices["origin"]["fields"]) == KEYS and slices["origin"]["first"] == 6 and len(hours) == 13,
            "Wrong forecast slots")
    return {"originHour": {str(i+6): change(row) for i, row in enumerate(hours)},
            "activityFlag": [change(v) for v in checked(slices["activityFlag"])],
            "discounted": [change(v) for v in checked(slices["discounted"])],
            "categories": len(groups),
            "largestByReachable": {cats[i]: {"reachable": int(groups[i, 0, 4]), "delta": change(groups[i])}
                                   for i in largest}}


def report_group(root, group):
    report, ref = published(root, group)
    variants = ARMS[:4] if group == "transfer" else ARMS
    combined = report["combined"]
    data_sha = TRANSFER["files"][1]["sha256"] if group == "transfer" else SOURCE["trainSha256"]
    days, paired, catalogs, weekly = [], [], [], []
    for week in report["weeks"]:
        d = week["fold"]
        tag = "lt" if d == "lt" else f"d{d}"
        counts = root / (tag + "-counts.npz")
        require(file_ref(counts) == week["counts"] and week["mismatches"] == 0 and week["dataSha256"] == data_sha
                and week["protocolSha256"] == PROTOCOL_SHA and week["selectorSha256"] == selector_sha()
                and week["cellsCompared"] == week["cohort"]["scoredPairs"]*7*13*len(variants), "Invalid weekly counts")
        with np.load(counts, allow_pickle=False) as src:
            values, cross = src["daily"], src["paired"]
            n = week["cohort"]["scoredStores"]
            require(values.shape == (n, len(variants), 7, len(FIELDS)) and cross.shape == (n, 7, len(PAIRED))
                    and (values[:, :, :, 0] == 1).all() and (values[:, :, :, 1] <= K).all()
                    and not values[:, :, :, FIELDS.index("duplicates")].any(), "Invalid daily panel")
            require(totals(values.sum(2), variants) == week["policies"]
                    and paired_counts(cross.sum(1)) == week["paired"], "Weekly totals disagree")
            days.append(values)
            paired.append(cross)
            catalogs.append(src["size"])
        weekly.append({**pick(week, "fold", "firstDate", "threshold", "origins", "modelSha256", "primarySha256",
                              "foldSha256", "traceSha256", "counts", "index", "cohort", "cellsCompared",
                              "mismatches", "modelScores"),
                       "policies": {a: pick(week["policies"][a], "storeDays", *KEYS) for a in variants[:4]},
                       "P2-P0": week["bootstrap"]["contrasts"]["P2-P0"]})
    all_days = np.concatenate(days)
    require(totals(all_days.sum(2), variants) == combined["policies"]
            and paired_counts(np.concatenate(paired).sum(1)) == combined["paired"], "Review totals disagree")
    slices = read_locked(root / (group + "-slices.json"))
    require(tuple(slices["arms"]) == variants, "Wrong policy order")
    cohorts = {}
    for name, item in combined["groups"].items():
        cohort = {"stores": item["stores"]}
        if item["stores"]:
            a, b = item["policies"]["P0"], item["policies"]["P2"]
            cohort.update(storeDays=a["storeDays"], delta={k: b[k]-a[k] for k in KEYS})
            if "bootstrap" in item:
                cohort["P2-P0"] = item["bootstrap"]["contrasts"]["P2-P0"]
        cohorts[name] = cohort
    return {"source": ref, **pick(report, "scope", "storeTable", "slices"), "dataSha256": data_sha,
            "origins": sum(w["origins"] for w in weekly), "weeks": weekly, "groups": cohorts,
            **pick(combined, "policies", "paired", "bootstrap", "stores"),
            "P2-P0": {**explain_pair(combined), **diagnostic_days(all_days, np.concatenate(catalogs)),
                      **slice_changes(slices, combined["policies"])}}


def summarize(root, group):
    groups = GROUPS if group == "all" else (group,)
    report = {"schemaVersion": "retail.allocation.summary.v2", "mode": "RESEARCH_ONLY",
              "evidenceClass": "PUBLIC_RESEARCH_DATA", "policyVersion": PROTOCOL["policyVersion"],
              "protocolSha256": PROTOCOL_SHA, "selectorSha256": selector_sha(), "primary": "P2-P0",
              "transferProtocolSha256": LT_SHA if "transfer" in groups else None,
              "diagnostics": "Subgroups of observed daily spend and catalog are descriptive postmortems only.",
              "release": {"realDataReplay": "NOT_RUN", "groundTruthRelease": "BLOCKED",
                          "businessImpactRelease": "CANDIDATE_OR_BLOCKED"},
              "populations": {key: report_group(root, key) for key in groups}}
    path = root / ("metrics.json" if group == "all" else group + "-summary.json")
    if path.exists():
        require(read_locked(path) == report, "Different summary already exists. Use a separate study root.")
    else:
        check_disk(root, 500_000)
        write_json(path, report)
    return file_ref(path)
