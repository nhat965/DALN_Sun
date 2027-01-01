"""Recompute weekly eligibility and every simulated stock path from source.

No Node or inventory reducer output is read before solving the paired study.
The frozen sales estimates are inputs, not evidence about demand or receipts.
"""
from collections import Counter
from contextlib import closing
from datetime import date, timedelta
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import time

import numpy as np
import pyarrow.parquet as pq

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import FILES, REVISION, check, daily_root, guard, study_root, validate_sources
from .inventory_index import checked_artifact, contract, publish


PROTOCOL = "configs/research/inventory-weekly-ledger-v1.json"
SOURCE = "test-shop/history.parquet"
NAMES = ["NONE", "MEAN_13", "POISSON", "Q50", "Q90"]
PAIRS = [(4, 2), (2, 1), (3, 2)]
METRICS = ["short", "ending", "quantity", "orders", "shortWeeks", "shortIfLate", "moreShortIfLate"]
UNITS = np.array([10, 10, 10, 1, 1, 10, 1])
COUNTS = "origins negative missing limit conflict unverified noHistory noForecast planned noOutcome complete".split()
COHORTS = ["openingZero", "openingPositive", "below13", "atLeast13", "unchangedWithSales", "otherHistory",
           "nextMissing", "nextNegative", "nextZero", "nextPositive"]


def pinned_inputs(p):
    validate_sources()
    raw = daily_root()/SOURCE.replace("/", "-")
    check(raw, FILES[SOURCE])
    require(p["parquet"] == FILES[SOURCE]["sha256"] and p["revision"] == REVISION, "Unrelated weekly input")
    info, _ = checked_artifact(study_root(), "test-shop", {"contract": contract("test-shop")})
    forecast, db = checked_artifact(study_root(), "forecast-test-shop", {
        "source": info["sha256"], "dataset": "test-shop", "version": p["forecastVersion"]})
    require(info["sha256"] == p["index"] and forecast["sha256"] == p["forecastIndex"]
            and forecast["signature"]["protocol"] == sha(REPO/"configs/research"/p["modelProtocol"]),
            "Different frozen weekly forecast")
    return raw, db


def panel(path):
    # The pinned raw artifact is rectangular. Check uniqueness and cadence
    # before indexing by position. No padding a missing week with a zero sale.
    t = pq.read_table(path)
    days, t_index = np.unique(t["week_start"].to_numpy(), return_inverse=True)
    ids, i_index = np.unique(t["article_id"].to_numpy(), return_inverse=True)
    order = np.lexsort((i_index, t_index))
    require(len(order) == len(days)*len(ids) == FILES[SOURCE]["rows"] and
            np.array_equal((t_index*len(ids)+i_index)[order], np.arange(len(order))) and
            np.all(np.diff(days) == np.timedelta64(7, "D")), "Nonrectangular or duplicated weekly rows")
    dates = (days + np.timedelta64(6, "D")).tolist()
    require(all(d.weekday() == 6 for d in dates), "Unexpected publisher clock")
    pos = order.reshape(len(days), len(ids))
    sales = t["units"].to_numpy()[pos]*10
    require(np.all(np.isfinite(sales) & (sales == np.rint(sales)) & (sales >= 0) & (sales <= 1_000_000)),
            "Incompatible sales quantity")
    return dates, ids, sales.astype(np.int64), t["on_hand"].to_numpy()[pos]


def forecasts(db, ids, day, first):
    # Missing forecasts remain excluded from the five-rule comparison.
    forecast = np.full((len(ids), 3), np.nan)
    rows = db.execute("""SELECT sku,point,q10,q50,q90,cutoff FROM predictions p
                       JOIN models m ON p.model=m.id WHERE p.day=? AND p.store='SHOP' AND p.horizon=1""", (day,))
    key = {s: j for j, s in enumerate(ids)}
    for sku, mean, low, median, high, cutoff in rows:
        j = key[sku]
        require(cutoff == first <= day and np.isnan(forecast[j, 0]) and 0 <= mean <= 100_000 and
                0 <= low <= median <= high <= 100_000, "Invalid one-step prediction")
        forecast[j] = [mean, median, high]
    return forecast


def schedule(level, trailing, predictions, config):
    # Compute packs directly from the real-valued target. With whole packages,
    # all comparisons can be checked against tenths of a unit and integer means.
    opening = level*config["usablePercent"]//10
    threshold = np.column_stack((trailing/130, predictions)) + config["safety"]
    packs = np.maximum(0, np.ceil((threshold - opening[:, None]/10)/config["pack"])).astype(np.int64)
    amount = np.column_stack((np.zeros(len(level), dtype=np.int64), packs*config["pack"]))
    require(np.all(amount <= 100_000), "Order outside simulator range")
    return opening, amount


def settle(opening, amount, sales):
    before = opening[:, None]
    need = sales[:, None]
    now = before + amount*10 - need
    later = np.broadcast_to(before - need, now.shape)
    short, ending, late_short, late_ending = (np.maximum(0, a) for a in (-now, now, -later, later))
    require(np.all(ending - short == now) and np.all(late_ending - late_short == later)
            and np.all(late_short >= short), "Independent balance failed")
    profile = np.stack((amount, short, ending, late_short, late_ending), axis=-1)
    values = np.stack((short, ending, amount*10, amount > 0, short > 0, late_short, late_short > short), axis=-1)
    return np.column_stack((opening, profile.reshape(len(opening), -1))), values


class Sum:
    def __init__(self):
        self.n = self.sales = self.opening = 0
        self.values = np.zeros((len(NAMES), len(METRICS)), dtype=np.int64)

    def update(self, opening, sales, values):
        self.n += len(sales)
        self.sales += int(sales.sum())
        self.opening += int(opening.sum())
        self.values += values.sum(axis=0)

    def view(self):
        entries = {}
        for name, row in zip(NAMES, self.values):
            entries[name] = dict(zip(METRICS, (row/UNITS).tolist()),
                                 filledFraction=(self.sales-int(row[0]))/self.sales if self.sales else None)
        return dict(n=self.n, sales=self.sales/10, opening=self.opening/10, byRule=entries)


def vectors(values):
    return np.hstack([values[:, a, :4] - values[:, b, :4] for a, b in PAIRS])


def draw_intervals(blocks):
    # Reproduce the specified 32-bit LCG stream independently of Math.imul,
    # then use frequencies as weights, retaining each draw's own denominator.
    state = 11801
    weights = np.zeros((2000, 1+len(PAIRS)*4), dtype=np.int64)
    for i in range(len(weights)):
        for matrix in blocks:
            n = len(matrix)
            freq = np.zeros(n, dtype=np.int64)
            for _ in range(n):
                state = (1664525*state+1013904223) % (1 << 32)
                freq[(state*n) >> 32] += 1
            weights[i] += freq @ matrix
    require((weights[:, 0] > 0).all(), "Empty resample")
    estimates = weights[:, 1:]/weights[:, :1]/np.tile(UNITS[:4], len(PAIRS))
    return np.sort(estimates, axis=0)[[49, 1949]].T.tolist()


def bootstrap(article, periods):
    active = article[article[:, 0] > 0]
    article_ci, time_ci = draw_intervals([active]), draw_intervals(periods)
    result = {}
    for i, (a, b) in enumerate(PAIRS):
        subset = {}
        for j, key in enumerate(METRICS[:4]):
            k = 4*i + j
            samples = active[:, k+1]
            diff = int(samples.sum())/int(UNITS[j])
            subset[key] = dict(difference=diff, perOrigin=diff/int(active[:, 0].sum()), article95=article_ci[k],
                               weekWithinFold95=time_ci[k], articlesLower=int((samples < 0).sum()),
                               articlesTied=int((samples == 0).sum()), articlesHigher=int((samples > 0).sum()))
        result[NAMES[a]+"-"+NAMES[b]] = subset
    return result


def digest_rows(digest, rows):
    digest.update("".join("|".join(map(str, row))+"\n" for row in rows).encode("ascii"))


def compute(p, raw, db, sensitivity):
    require(p["policies"] == NAMES and [p[x] for x in ("stepDays", "historyWeeks", "forecastHorizonWeeks")]
            == [7, 13, 1] and p["settings"][0]["name"] == "reference", "Unexpected weekly design")
    dates, ids, sales, book = panel(raw)
    article = np.zeros((len(ids), 1+len(PAIRS)*4), dtype=np.int64)
    first_seen = []
    periods = []
    support, folds = Counter(), {}
    outcomes, eligibility = sha256(), sha256()
    groups = {k: Sum() for k in COHORTS}
    total = {c["name"]: Sum() for c in p["settings"]}
    for first in p["foldStart"]:
        start = dates.index(date.fromisoformat(first))
        require(12 <= start < len(dates) - p["originsPerFold"], "Unobserved week in protocol")
        counts = Counter({k: 0 for k in COUNTS})
        rules = {name: Sum() for name in total}
        blocks = []
        for i in range(start, start+p["originsPerFold"]):
            guard()
            day = dates[i].isoformat()
            point = forecasts(db, ids, day, first)
            reasons = np.select([np.isnan(book[i]), book[i] < 0, book[i] > 100_000, np.isnan(point[:, 0])],
                                ["missing", "negative", "limit", "noForecast"], default="complete")
            digest_rows(eligibility, ((day, sku, reason) for sku, reason in zip(ids, reasons)))
            use = reasons == "complete"
            counts.update(reasons.tolist())
            counts["origins"] += len(ids)
            counts["planned"] += int(use.sum())
            level = book[i, use].astype(np.int64)
            last = sales[i-12:i+1, use].sum(axis=0)
            same = (level > 0) & (book[i-3:i+1, use] == level).all(axis=0) & (sales[i-2:i+1, use] > 0).any(axis=0)
            orders = {c["name"]: schedule(level, last, point[use], c) for c in p["settings"]}
            # Only the outcome and diagnostic strata use the subsequent close.
            realized, following = sales[i+1, use], book[i+1, use]
            profiles = []
            for name, (opening, amount) in orders.items():
                profile, values = settle(opening, amount, realized)
                profiles.append(profile)
                total[name].update(opening, realized, values)
                rules[name].update(opening, realized, values)
                if name == "reference":
                    masks = (level == 0, level > 0, last < 130, last >= 130, same, ~same,
                             np.isnan(following), following < 0, following == 0, following > 0)
                    for group, mask in zip(groups.values(), masks):
                        group.update(opening[mask], realized[mask], values[mask])
                    delta = np.column_stack((np.ones(len(level), dtype=np.int64), vectors(values)))
                    # The generator registers a cluster on its first eligible
                    # close, breaking ties by SKU. A fixed seed indexes that list.
                    first_seen.extend(np.flatnonzero(use & (article[:, 0] == 0)))
                    article[use] += delta
                    blocks.append(delta.sum(axis=0))
            observed = np.column_stack((level*10, last, realized))
            profile = np.hstack(profiles)
            digest_rows(outcomes, ((day, sku, *row, "NA" if np.isnan(b) else int(b), *scores)
                                   for sku, row, b, scores in zip(ids[use], observed.tolist(), following, profile.tolist())))
        periods.append(np.array(blocks))
        support.update(counts)
        folds[first] = dict(support=dict(counts), scenarios={k: v.view() for k, v in rules.items()})
    active = np.flatnonzero(article[:, 0] > 0)
    require(np.array_equal(np.sort(first_seen), active), "Wrong cluster membership")
    # Retain the first independent run's alphabetical draw order as a second
    # finite-sample sensitivity. The endpoints do not tune or replace the study.
    alt = draw_intervals([article[active]])
    sensitivity.update({NAMES[a]+"-"+NAMES[b]: dict(zip(METRICS[:4], alt[i*4:i*4+4]))
                        for i, (a, b) in enumerate(PAIRS)})
    return dict(support=dict(support), uniqueArticles=int((article[:, 0] > 0).sum()), weeks=sum(map(len, periods)),
                total={k: v.view() for k, v in total.items()}, strata={k: v.view() for k, v in groups.items()},
                folds=folds, contrasts=bootstrap(article[first_seen], periods),
                panelDigest=outcomes.hexdigest(), eligibilityDigest=eligibility.hexdigest())


def verify(report, independent, p):
    require(report["version"] == p["engine"] and report["protocol"] == PROTOCOL and
            all(report[k] == p[k] for k in ("forecastIndex", "schema", "status", "scope", "index", "revision")),
            "Wrong protocol or source")
    for key, expected in independent.items():
        actual = report["audit"][key] if key.endswith("Digest") else report[key]
        require(actual == expected, f"Independent weekly comparison disagrees on {key}")
    s = independent["support"]
    require(report["audit"]["origins"] == s["origins"] and s["planned"]*len(p["settings"])
            == report["audit"]["planned"] == report["audit"]["reviews"] and
            report["audit"]["calculated"] == s["complete"]*len(p["settings"])*len(NAMES)*2,
            "Wrong audit population")


def verify_study():
    before = time.perf_counter()
    p = json.loads((REPO/PROTOCOL).read_bytes())
    raw, db_path = pinned_inputs(p)
    sensitivity = {}
    with closing(sqlite3.connect(db_path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        independent = compute(p, raw, db, sensitivity)
    target = study_root()/"weekly-ledger.json"
    require(not target.is_symlink() and not target.is_junction() and target.is_file() and
            target.stat().st_size < 1_000_000, "Missing or invalid weekly study")
    payload = target.read_bytes()
    report = json.loads(payload)
    verify(report, independent, p)
    require(sha(raw) == p["parquet"] and sha(db_path) == p["forecastIndex"] and sha(target) == sha256(payload).hexdigest()
            and report["hashes"][PROTOCOL] == sha(REPO/PROTOCOL), "Source or report changed during comparison")
    proof = dict(verifier=sha(Path(__file__)), report=sha(target), protocol=sha(REPO/PROTOCOL),
                 schema="inventory.weekly-ledger-check.1", rawRows=FILES[SOURCE]["rows"], raw=p["parquet"],
                 forecastIndex=p["forecastIndex"], status="VERIFIED", scope=p["scope"],
                 verified=list(independent), support=independent["support"], panelDigest=independent["panelDigest"],
                 eligibilityDigest=independent["eligibilityDigest"], calculated=report["audit"]["calculated"],
                 clusterOrder="First eligible close, then SKU. Same membership, seed and method under both orders.",
                 alphabeticalArticle95=sensitivity,
                 limits="Pinned estimates reused. This checks sales, decisions, balances, aggregates and paired intervals. "
                        "It cannot establish physical availability or the effect of a real order.",
                 wallSeconds=time.perf_counter()-before)
    publish(study_root()/"weekly-ledger-check.json", proof)
    print(json.dumps(proof, indent=2))


if __name__ == "__main__":
    verify_study()
