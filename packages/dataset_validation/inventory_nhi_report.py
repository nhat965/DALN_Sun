"""Independent checks of the six later sessions against the two immutable tables per day.

No training, reminder driver, future label column or selection from resolved outcomes.
Rebuild tie-aware AP and five-prompt windows, then cross-check the as-of work API.
"""
from __future__ import annotations

from contextlib import closing
from pathlib import Path
import sqlite3
import sys
import time

import numpy as np

from packages.dataset_manifest import inventory_nhi_transfer as archive
from packages.dataset_manifest.inventory import require, reserve, sha, guard
from .inventory_index import checked_artifact
from .inventory_summary import Export, pick
from . import inventory_nhi_transfer as job


def joined_tables(day, frames, doc, model):
    folder = job.output_folder(day)
    source, index = checked_artifact(folder, job.NAME, {"contract": job.observation_contract(doc, day)})
    contract = job.score_contract(source["sha256"], day)
    scores, forecast = checked_artifact(folder, job.RISK, {"contract": contract, "model": model})
    with closing(sqlite3.connect(index.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        facilities = {r[0]: j for j, r in enumerate(db.execute("SELECT store FROM roster WHERE day=? ORDER BY store", (day,)))}
        values = np.full((61, len(facilities)*2), -1, np.int32)
        for step, store, a, c in db.execute("SELECT frame,store,regular,small FROM observations"):
            k = facilities[store]*2
            values[step, k:k+2] = a, c
    keys = np.array([r["frame"] for r in frames])
    fresh = keys == np.arange(61)
    values = values[keys]
    chosen = np.zeros(values.shape, dtype=bool)
    risk = np.full(values.shape, np.nan)
    baseline = risk.copy()
    with closing(sqlite3.connect(forecast.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        for t in range(61):
            sql = "SELECT store,sku,risk,baseline FROM predictions WHERE step=? ORDER BY risk DESC,store,sku"
            limit = (int((values[t] > 0).sum())+99)//100
            for pos, (store, sku, p, b) in enumerate(db.execute(sql, (t,))):
                col = facilities[store]*2+("MASK-A", "MASK-C").index(sku)
                risk[t, col], baseline[t, col] = p, b
                chosen[t, col] = pos < limit
            guard()
    require(np.array_equal(values > 0, np.isfinite(risk)) and np.array_equal(values > 0, np.isfinite(baseline))
            and chosen.sum() == scores["explanations"], "Origin or ranking mismatch")
    return facilities.keys(), values, risk, baseline, chosen, fresh, source["sha256"], scores["sha256"]


def verify_scores(y, p, ref):
    """Every distinct threshold adds one group of ties to cumulative precision."""
    order = np.argsort(-p)
    rank = np.flatnonzero(np.r_[np.diff(p[order]) != 0, True])
    hits = np.cumsum(y[order])[rank]
    precision = hits/(rank+1)
    ap = np.dot(np.diff(np.r_[0, hits]), precision)/hits[-1]
    err = p-y
    ece = sum(abs(err[np.minimum(np.floor(10*p), 9) == k].sum()) for k in range(10))/len(y)
    require(abs(ap-ref["prAuc"]) < 1e-10 and abs(ece-ref["ece"]) < 1e-10 and
            abs(np.dot(err, err)/len(p)-ref["brier"]) < 1e-10, "Mismatch in binary risk metrics")


def score_bounds(chosen, levels, prob):
    """Missing fifth balances within the session only. No extrapolation past the last publication."""
    y = levels[5:][chosen[:-5]]
    p = prob[:-5][chosen[:-5]]
    zero = int((y == 0).sum())
    missing = int((y < 0).sum())
    require(len(y) > 0, "No selected origins")
    return dict(inside=len(y), zero=zero, missing=missing, outside=int(chosen[-5:].sum()),
                predictedMean=float(p.mean()), bounds=[zero/len(y), (zero+missing)/len(y)])


def compare_schedules(levels, prob, chosen, fresh, cohorts):
    """Independent rectangular masks and sliding windows, including the two distinct clocks."""
    t = np.arange(61)[:, None]
    prior = np.logical_or.reduce([(t >= i) & np.roll(chosen, i, axis=0) for i in range(1, 6)])
    unchanged = (t > 0) & np.roll(chosen, 1, axis=0) & (levels == np.roll(levels, 1, axis=0))
    periodic = chosen & (~unchanged | (t % 5 == 0))
    rules = {"all": chosen, "first": chosen & ~prior, "republish": chosen & ~(unchanged & ~fresh[:, None]),
             "block": periodic, "rising": periodic | (chosen & (prob > np.roll(prob, 1, axis=0)))}
    for clock, rows in (("publications", np.arange(61)), ("distinctReadings", np.flatnonzero(fresh))):
        windows = np.lib.stride_tricks.sliding_window_view(levels[rows], window_shape=6, axis=0)
        r, col = np.where((windows[:, :, -1] == 0) & (windows[:, :, :5] > 0).all(axis=2))
        start, stop = rows[r], rows[r+5]
        for name, calls in rules.items():
            first = np.min(np.where(calls[:, col] & (t >= start) & (t < stop), t, 61), axis=0)
            if name == "all":
                reference = first
            for scope, mask, subset in (("pooled", col >= 0, calls), ("MASK-A", col % 2 == 0, calls[:, ::2]),
                                        ("MASK-C", col % 2 == 1, calls[:, 1::2])):
                arm = cohorts[scope][name]
                ref = arm[clock]
                require(subset.sum() == arm["issued"] and mask.sum() == ref["eligible"] and
                        np.sum(mask & (first < 61)) == ref["hits"] and
                        np.sum(mask & (first == 61) & (reference < 61)) == ref["lost"] and
                        np.sum(mask & (first < 61) & (first > reference)) == ref["shortened"],
                        "Reminder mismatch for "+name+"/"+clock+"/"+scope)


def examine(day, frames, doc, model, build, evaluation, reminders, work):
    facilities, levels, risk, baseline, chosen, fresh, source, scores = joined_tables(day, frames, doc, model)
    require(source == build["source"] == evaluation["source"] == reminders["reference"]["index"] == work["source"]
            and scores == build["scores"] == evaluation["scores"] == reminders["reference"]["scores"] == work["scores"]
            and work["model"] == model["sha256"] == reminders["reference"]["model"]
            and reminders["publicationOutputChecksums"] == work["sessionVerification"]["publicationOutputChecksums"],
            "Different source index, score index, model or reminder schedule")
    post = work["sessionVerification"]
    require(work["postReviewIdentical"] == work["proposals"] == post["paired"] == reminders["reviewed"] == chosen.sum()
            and post["sessions"] == work["distinctCases"] == reminders["reference"]["pairs"] == chosen.any(axis=0).sum(),
            "Different work records")
    all_rows = evaluation["cohorts"]["all"]
    pairs = (levels[:-5] > 0) & (levels[5:] >= 0)
    y = levels[5:][pairs] == 0
    require(len(y) == all_rows["evaluated"] and y.sum() == all_rows["positives"] and
            (levels[-5:] > 0).sum() == all_rows["rightCensored"] and (levels > 0).sum() == all_rows["origins"]
            and np.sum((levels[:-5] > 0) & (levels[5:] < 0)) == all_rows["missing"], "Different outcome set")
    for name, values in (("lightgbm", risk), ("bins", baseline)):
        verify_scores(y, values[:-5][pairs], all_rows["models"][name])
    compare_schedules(levels, risk, chosen, fresh, reminders["cohorts"])
    bounds = {}
    for name, columns in (("all", slice(None)), ("MASK-A", slice(0, None, 2)), ("MASK-C", slice(1, None, 2))):
        a = score_bounds(chosen[:, columns], levels[:, columns], risk[:, columns])
        counts = work["cohorts"][name]
        point = reminders["cohorts"]["pooled" if name == "all" else name]["all"]["point"]
        require(counts["verified"]+counts["missing"] == a["inside"] and
                all(a[k] == counts[k] == point[k] for k in ("zero", "outside", "missing"))
                and counts["positive"] == point["positive"] == a["inside"]-a["zero"]-a["missing"],
                "Recommendation outcome mismatch")
        bounds[name] = a
    return facilities, bounds


def verify():
    if sys.argv[1:]:
        raise SystemExit("Use retail:inventory:transfer -- verify")
    start = time.perf_counter()
    reserve(2_000_000)
    spec = archive.plan()
    doc, days = archive.source()
    export = Export()
    build = export.read("nhi-transfer-build")
    evaluation = export.read("nhi-transfer-evaluation")
    reminders = export.read("nhi-reminders-transfer")
    model = spec["model"]
    for item in (build, evaluation):
        require(item["manifest"] == archive.MANIFEST_PIN and item["protocol"] == archive.PIN
                and item["model"] == model["sha256"] and list(item["days"]) == list(days), "Different study")
    require(reminders["revision"] == spec["revision"] and list(reminders["days"]) == list(days), "Different revision")
    aliases = set()
    details = {}
    implementations = None
    for day, frames in days.items():
        work = export.read("nhi-work-"+day)
        if implementations is None:
            implementations = work["implementations"]
        require(implementations == work["implementations"] and work["date"] == day and work["protocol"] == archive.PIN,
                "Different work implementation")
        b, ev, r = build["days"][day], evaluation["days"][day], reminders["days"][day]
        facilities, bounds = examine(day, frames, doc, model, b, ev, r, work)
        aliases.update(facilities)
        print(day, work["proposals"], "matched", flush=True)
        # Preserve overall reliability bins and all cohort comparisons. Cohort-specific
        # rankings and global mask-type subsets have different denominators.
        for group, table in ev["cohorts"].items():
            if group != "all":
                for fields in table["models"].values():
                    fields.pop("reliability")
                    fields["topOnePercent"] = pick(fields["topOnePercent"], "issued unresolved tp fp precision recall f1")
        all_scores = ev["cohorts"]["all"]["models"]
        details[day] = dict(build=b, forecasts=ev["cohorts"], sourceAgeSeconds=ev["sourceAgeSeconds"],
                            apDifference=all_scores["lightgbm"]["prAuc"]-all_scores["bins"]["prAuc"],
                            work=pick(work, "orderedDecisionsSha256 distinctCases proposals postReviewIdentical "
                                            "guardedEveryFifth performance cohorts"),
                            workVerification=pick(work["sessionVerification"], "paired sessions"),
                            precisionBounds=bounds, scheduleSha256=r["scheduleSha256"],
                            reminderRules=r["cohorts"]["pooled"], uncertainty=r["uncertainty"],
                            byProduct={key: r["cohorts"][key]["republish"] for key in ("MASK-A", "MASK-C")},
                            examples=r["examples"]["republish"])
    result = dict(schema="inventory.nhi.transfer.report.1", status=spec["status"], release=spec["release"],
                  revision=spec["revision"], manifest=archive.MANIFEST_PIN, protocol=archive.PIN, model=model,
                  method=spec["analysis"], reminderStudy=spec["reminders"], gate=spec["gate"], uniqueFacilities=len(aliases),
                  validation=build["validation"], days=details, reminderCode=reminders["implementations"],
                  workCode=implementations, externalSha256=export.sources, verifier=sha(Path(__file__)),
                  verification="Independent SQL ranking, AP with tied thresholds, Brier, ten-bin ECE, resolved and missing "
                               "counts, selected pairs and single-label checks against post-review. Recreated all five "
                               "schedules with NumPy masks. Checked issuance, eligibility, hits, losses and shorter leads "
                               "by source clock, publication clock, item and pooled. All as-of comparisons match the work replay.",
                  interpretation="Precision bounds use selected origins with a fifth publication in this morning. "
                                 "Treat each missing facility row as positive balance for the lower bound and zero for the upper. "
                                 "No imputation in the evaluation or decision path. Bounds describe missingness, not sampling uncertainty. "
                                 "Reliability tables use narrower intervals at low scores than the ten equal-width ECE bins.",
                  performance=dict(build=pick(build, "wallSeconds cpuSeconds peakWorkingSet"),
                                   forecastReview=pick(evaluation, "wallSeconds cpuSeconds peakWorkingSet"),
                                   reminderReview=reminders["performance"], verificationSeconds=time.perf_counter()-start))
    export.save("intraday_transfer", result)
    print("intraday_transfer", export.outputs["intraday_transfer.json"])


if __name__ == "__main__":
    verify()
