"""Source semantics audit. Publisher hindsight fields never enter the inventory reducer."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import closing
from datetime import date
import json
import sqlite3
import time

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from packages.dataset_manifest.freshretail import REPO, sha
from packages.dataset_manifest.inventory import FILES, REVISION, inputs, require, reserve, study_root
from .inventory_index import checked_artifact, contract, publish


def array(t, name):
    col = t[name]
    if pa.types.is_date(col.type):
        col = pc.cast(col, pa.int32())
    if pa.types.is_decimal(col.type):
        col = pc.cast(col, pa.float64())
    return col.to_numpy(zero_copy_only=False)


def count(v):
    return int(np.count_nonzero(v))


def basics(t, time, name):
    days = pc.min_max(t[time]).as_py() if time else None
    return {**FILES[name], "first": str(days["min"]) if days else None,
            "last": str(days["max"]) if days else None,
            "stores": pc.count_distinct(t["store_id"]).as_py() if "store_id" in t.column_names else 1,
            "skus": pc.count_distinct(t["article_id"]).as_py(), "clock": time,
            "columns": t.column_names, "nulls": {k: v.null_count for k, v in zip(t.column_names, t.columns)
                                                if v.null_count}}


def sales_identity(balance, units, clean, adjacent):
    """Check a one-for-one, sales-only identity under two clock conventions.

    This diagnostic uses a subsequent balance solely to compare timing assumptions on
    identical support. It is never an input to a state, a forecast or a work item.
    """
    known = np.isfinite(balance)
    same = adjacent & known[:-1] & known[1:]
    eligible = clean[1:] & (units[1:] > 0) & same
    drop = balance[:-1] - balance[1:]
    paired = eligible[:-1] & same[1:]
    close = drop[:-1] == units[1:-1]
    opening = drop[1:] == units[1:-1]
    return dict(cleanPositive=count(clean & (units > 0)), adjacent=count(eligible),
                matched=count(eligible & (drop == units[1:])),
                larger=count(eligible & (drop > units[1:])), smaller=count(eligible & (drop < units[1:])),
                fixedSupport=dict(eligible=count(paired), close=count(paired & close),
                                  opening=count(paired & opening), both=count(paired & close & opening)),
                definition="Positive sale, no return line and adjacent known balances. Compare B[t-1]-B[t]=sales[t] "
                           "versus B[t]-B[t+1]=sales[t] on the same three-period support. Diagnostic only. "
                           "Other flows, stock timing and unit comparability are not established.")


def interval_identity(db, last):
    # One row per key. An overlapping stock interval is not eligible as an unambiguous balance.
    query = """
    WITH daily AS (
      SELECT store, sku, channel, day, sum(units) AS net,
             max(CASE WHEN units<0 OR returnFlag=1 OR (returnFlag=-1 AND units<>0) THEN 1 ELSE 0 END) AS mixed
      FROM activity GROUP BY store, sku, channel, day
    ), aligned AS (
      SELECT d.*, (CASE WHEN count(s.line)=1 THEN min(s.stock) END) AS balance
      FROM daily d LEFT JOIN spans s ON d.store=s.store AND d.sku=s.sku AND d.channel=s.channel
         AND d.day BETWEEN s.start AND s.end
      GROUP BY d.store,d.sku,d.channel,d.day
    ), three AS (
      SELECT a.*, (CASE WHEN count(p.line)=1 THEN min(p.stock) END) AS prev
      FROM aligned a LEFT JOIN spans p ON a.store=p.store AND a.sku=p.sku AND a.channel=p.channel
         AND date(a.day,'-1 day') BETWEEN p.start AND p.end
      GROUP BY a.store,a.sku,a.channel,a.day
    ), differences AS (
      SELECT t.*, (CASE WHEN t.day<? AND count(f.line)=1 THEN min(f.stock) END) AS following
      FROM three t LEFT JOIN spans f ON t.store=f.store AND t.sku=f.sku AND t.channel=f.channel
         AND date(t.day,'+1 day') BETWEEN f.start AND f.end
      GROUP BY t.store,t.sku,t.channel,t.day
    )
    SELECT count(*),
      sum(net<>0 AND prev IS NOT NULL AND balance IS NOT NULL), sum(net<>0 AND prev-balance=net),
      sum(mixed=0 AND net>0), sum(mixed=0 AND net>0 AND prev IS NOT NULL AND balance IS NOT NULL),
      sum(mixed=0 AND net>0 AND prev-balance=net),
      sum(mixed=0 AND net>0 AND prev-balance>net), sum(mixed=0 AND net>0 AND prev-balance<net),
      sum(mixed=0 AND net>0 AND prev IS NOT NULL AND balance IS NOT NULL AND following IS NOT NULL),
      sum(mixed=0 AND net>0 AND prev-balance=net AND following IS NOT NULL),
      sum(mixed=0 AND net>0 AND balance-following=net AND prev IS NOT NULL),
      sum(mixed=0 AND net>0 AND prev-balance=net AND balance-following=net)
    FROM differences
    """
    (keys, seen, reproduced, positive, eligible, matches, larger, smaller,
     paired, closing, opening, both) = (n or 0 for n in db.execute(query, (last,)).fetchone())
    require(matches+larger+smaller == eligible and 0 <= both <= min(opening, closing) <= paired <= eligible,
            "Invalid stock comparison support")
    return dict(keys=keys, cleanPositive=positive, adjacent=eligible, matched=matches, larger=larger, smaller=smaller,
                fixedSupport=dict(eligible=paired, close=closing, opening=opening, both=both),
                signedSensitivity=dict(nonzeroWithAdjacent=seen, matched=reproduced,
                                       reference="https://doi.org/10.5281/zenodo.25766210",
                                       limitation="Hypothetical restocking of all signed returns. Do not credit stock "
                                                  "in the reducer. Overlapping source, not independent confirmation."))


def daily(t):
    keys = ["store_id", "article_id", "date"]
    t = t.sort_by([(k, "ascending") for k in keys])
    same = np.ones(len(t)-1, dtype=bool)
    for key in keys[:2]:
        values = array(t, key)
        same &= values[1:] == values[:-1]
    days = array(t, "date")
    require((np.diff(days)[same] > 0).all(), "Nonunique daily key")
    adjacent = same & (np.diff(days) == 1)
    latest, price = array(t, "latest_on_hand"), array(t, "unit_price")
    out = dict(duplicateKeys=0, adjacentPairs=count(adjacent),
               latestDisagrees=count(latest != array(t, "on_hand")),
               latestChangesWithinPair=count(same & (np.diff(latest) != 0)),
               priceZero=count(price == 0), adjacentPriceChanges=count(adjacent & (np.diff(price) != 0)),
               positivePriceChanges=count(adjacent & (np.diff(price) != 0) & (price[:-1] > 0) & (price[1:] > 0)),
               zeroCost=count(array(t, "unit_cost") == 0), phasingOut=count(array(t, "is_phasing_out")),
               excludedFromReplay=["latest_on_hand", "last_receipt_date", "last_sold_date", "is_phasing_out",
                                   "is_audit_anomaly", "stock_status", "unit_price", "unit_cost"])
    units, balance = array(t, "units"), array(t, "on_hand")
    clean = array(t, "is_return") == 0
    out["salesIdentity"] = sales_identity(balance, units, clean, adjacent)
    single = adjacent & clean[1:] & (units[1:] == 1)
    drops = -np.diff(balance)[single]
    out["singleUnitSale"] = dict(eligible=count(single), dropOverOne=count(drops > 1),
                                 dropQuartiles=np.quantile(drops, [0.25, 0.5, 0.75]).tolist() if len(drops) else None)
    same_day = array(t, "last_receipt_date")[1:] == days[1:]
    growth = np.diff(balance) > 0
    out["receiptRecency"] = dict(adjacent=count(adjacent), sameDay=count(adjacent & same_day),
                                 rising=count(adjacent & growth), both=count(adjacent & same_day & growth),
                                 limitation="A last-receipt date marks recency only. No quantity or release time.")
    for key, field in (("receipt", "last_receipt_date"), ("sale", "last_sold_date")):
        stamps = array(t, field)
        elapsed = array(t, "days_since_"+key)
        known = np.isfinite(stamps)
        out[key] = dict(missing=count(~known), inFuture=count(stamps > days),
                        knownAgeDifferences=count(known & (days - stamps != elapsed)),
                        mismatchedNulls=count(known != np.isfinite(elapsed)),
                        adjacentChanges=count(adjacent & known[1:] & known[:-1] & (np.diff(stamps) != 0)))
    return out


GAP_PROTOCOL = REPO / "configs/research/inventory-gap-review-v1.json"
GAP_PIN = "eb4861c0f0e346d7a9bc332934e9885e5b341cc12026a4a2173a7bf61808c76b"


def gap_review(db, last):
    """One diagnostic per selling key. Only the post-review columns may consult a later span."""
    require(sha(GAP_PROTOCOL) == GAP_PIN, "Unexpected gap protocol")
    plan = json.loads(GAP_PROTOCOL.read_bytes())
    require(plan["revision"] == REVISION and plan["horizonDays"] == 7, "Wrong source for gap review")
    require(not db.execute("""
      WITH ordered AS (
        SELECT start, max(end) OVER (PARTITION BY store,sku,channel ORDER BY start,line
          ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS priorEnd FROM spans
      ) SELECT 1 FROM ordered WHERE start<=priorEnd LIMIT 1""").fetchone(),
            "Overlaps require review before gap classification")
    # In the absence of overlaps each last-end and next-start join is one-to-one.
    # Never attribute the stock level on either side to an uncovered sale.
    rows = db.execute("""
      WITH activity_days AS (
        SELECT store,sku,channel,day,max(returnFlag=0 AND units>0) AS sold
        FROM activity GROUP BY store,sku,channel,day
      ), gaps AS MATERIALIZED (
        SELECT a.*,
          (SELECT max(p.end) FROM spans p WHERE p.store=a.store AND p.sku=a.sku AND
            p.channel=a.channel AND p.end<a.day) AS prev,
          (SELECT min(n.start) FROM spans n WHERE n.store=a.store AND n.sku=a.sku AND
            n.channel=a.channel AND n.start>a.day AND n.start<=min(date(a.day,'+7 day'),?)) AS seen
        FROM activity_days a WHERE NOT EXISTS (
          SELECT 1 FROM spans s WHERE s.store=a.store AND s.sku=a.sku AND s.channel=a.channel
            AND a.day BETWEEN s.start AND s.end)
      )
      SELECT g.*, p.stock, n.stock
      FROM gaps g
      LEFT JOIN spans p ON p.store=g.store AND p.sku=g.sku AND p.channel=g.channel AND p.end=g.prev
      LEFT JOIN spans n ON n.store=g.store AND n.sku=g.sku AND n.channel=g.channel AND n.start=g.seen
      ORDER BY g.store,g.sku,g.channel,g.day
    """, (last,))
    cutoff = date.fromisoformat(last)
    groups = {key: {"keys": 0, "distinctGaps": 0, "repeatedKeys": 0, "priorSign": Counter(),
                    "ageDays": Counter(), "postReview": {kind: Counter() for kind in ("full", "truncated")}}
              for key in plan["stratify"]}
    missing = other = 0
    previous_group = None
    examples = {}
    for store, sku, channel, day, sold, prior, seen, balance, later in rows:
        missing += 1
        if not sold:
            other += 1
            continue
        kind = "no-prior" if prior is None else "interrupted"
        info = groups[kind]
        identity = store, sku, channel, prior
        info["keys"] += 1
        info["distinctGaps" if identity != previous_group else "repeatedKeys"] += 1
        previous_group = identity
        origin = date.fromisoformat(day)
        if prior:
            age = (origin - date.fromisoformat(prior)).days
            require(age > 0 and balance is not None, "Invalid prior balance date")
            info["ageDays"]["1" if age == 1 else "2-7" if age <= 7 else "8-28" if age <= 28 else "29+"] += 1
            info["priorSign"]["positive" if balance > 0 else "negative" if balance < 0 else "zero"] += 1
        window = "full" if (cutoff - origin).days >= plan["horizonDays"] else "truncated"
        review = info["postReview"][window]
        review["keys"] += 1
        if seen is None:
            review["noneObserved"] += 1
        else:
            delay = (date.fromisoformat(seen) - origin).days
            require(1 <= delay <= plan["horizonDays"] and later is not None, "Invalid review window")
            review["day1" if delay == 1 else "days2to3" if delay <= 3 else "days4to7"] += 1
            review["positive" if later > 0 else "negative" if later < 0 else "zero"] += 1
        label = f"{kind}-{window}-" + ("seen" if seen else "unseen")
        if label not in examples:
            examples[label] = dict(store=store, sku=sku, channel=channel, day=day, prior=prior, previous=balance,
                                   postReview=dict(first=seen, stock=later))
    return dict(schema=plan["id"], status=plan["classification"], protocol=GAP_PIN, horizonDays=7,
                asOf="One close per key. A gap groups uncovered sale dates after the same last covered day "
                     "within a store, SKU and channel. No stock is carried forward.",
                limits=plan["followup"], missing=missing, withoutPositiveSale=other, groups=groups,
                examples=examples)


def gap_balance(db):
    """Test the same numerical identity for missing and reported closes after excluding overlap."""
    path = GAP_PROTOCOL.with_name("inventory-gap-balance-v1.json")
    pin = "daf116ebfab39bf657ee1e3e88d8b0853d9259624a46a4ebfd4f38db2c5a4de6"
    require(sha(path) == pin, "Gap balance protocol changed")
    plan = json.loads(path.read_bytes())
    require(plan["revision"] == REVISION and plan["priorAnalysis"] == GAP_PIN, "Source mismatch")
    # Strictly positive lines only. Reject ambiguous intervals even when their quantities agree.
    cursor = db.execute("""
      WITH days AS (
        SELECT store,sku,channel,day,sum(units) AS sales FROM activity GROUP BY store,sku,channel,day
        HAVING min(CASE WHEN returnFlag=0 AND units>0 THEN 1 ELSE 0 END)=1
      )
      SELECT a.store,a.day,a.sales,p.stock,s.stock,count(*) FROM days a
      JOIN spans p ON a.store=p.store AND a.sku=p.sku AND a.channel=p.channel
        AND date(a.day,'-1 day') BETWEEN p.start AND p.end
      LEFT JOIN spans s ON a.store=s.store AND a.sku=s.sku AND a.channel=s.channel
        AND a.day BETWEEN s.start AND s.end
      GROUP BY a.store,a.sku,a.channel,a.day
    """)
    def table():
        return {k: [0, 0, 0] for k in plan["comparisons"]}

    totals = table()
    groups = {dim: defaultdict(table) for dim in ("store", "quarter", "sales", "prior")}
    for store, day, sales, prior, current, n in cursor:
        require(n == 1, "Ambiguous close")
        if prior <= 0:
            continue
        row = "missing" if current is None else "positive" if current > 0 else "negative" if current < 0 else "zero"
        col = 1 + (sales > prior) - (sales < prior)
        totals[row][col] += 1
        quarter = f"{day[:4]}-Q{(int(day[5:7])-1)//3+1}"
        for dim, key in (("store", store), ("quarter", quarter), ("sales", "1" if sales == 1 else "2+"),
                         ("prior", "1" if prior == 1 else "2+")):
            groups[dim][key][row][col] += 1
    return dict(schema=plan["id"], status=plan["status"], protocol=pin, support=plan["support"],
                columns=["salesBelowPrior", "salesEqualPrior", "salesAbovePrior"],
                byClosingObservation=totals, cohorts=groups, limits=plan["use"])


def independent_join():
    # Independently compare SQLite point coverage, without expanding intervals, to the JS sweep.
    doc, path = checked_artifact(study_root(), "set-d", {"contract": contract("set-d")})
    query = """
    WITH grouped AS (
      SELECT store, sku, channel, day, count(*) AS lines FROM activity GROUP BY store,sku,channel,day
    ), joined AS (
      SELECT a.store, a.sku, a.channel, a.day, a.lines, count(s.line) AS n, min(s.stock) AS stock
      FROM grouped a LEFT JOIN spans s ON a.store=s.store AND a.sku=s.sku AND a.channel=s.channel
        AND a.day BETWEEN s.start AND s.end
      GROUP BY a.store, a.sku, a.channel, a.day
    )
    SELECT count(*), sum(lines), sum(n=0), sum(n>1), sum(n=1 AND stock<0), sum(n=1 AND stock=0),
           sum(n=1 AND stock>0) FROM joined
    """
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("PRAGMA trusted_schema=OFF")
        names = ("keys", "lines", "missing", "overlap", "negative", "zero", "positive")
        inclusive = dict(zip(names, db.execute(query).fetchone(), strict=True))
        channel_counts = db.execute(query.replace("SELECT count(*), sum(lines)",
                                    "SELECT channel, sum(lines>1), count(*), sum(lines)") + " GROUP BY channel ORDER BY channel")
        channels = {row[0]: dict(zip(("multilineKeys", *names), row[1:], strict=True)) for row in channel_counts}
        multiple = db.execute("SELECT count(*) FROM (SELECT 1 FROM catalog GROUP BY store,sku HAVING count(*)>1)").fetchone()[0]
        require(all(sum(x[k] for x in channels.values()) == inclusive[k] for k in names), "Channel join totals")
        identity = interval_identity(db, doc["summary"]["last"])
        gaps = gap_review(db, doc["summary"]["last"])
        comparison = gap_balance(db)
        require(sum(comparison["byClosingObservation"]["missing"]) <=
                gaps["groups"]["interrupted"]["ageDays"]["1"], "Different positive-sale population")
        require(gaps["missing"] == inclusive["missing"] and
                sum(g["keys"] for g in gaps["groups"].values()) + gaps["withoutPositiveSale"] == gaps["missing"],
                "Coverage population changed")
        require(identity["keys"] == inclusive["keys"], "Timing check changed the number of sales keys")
        # Sensitivity only. The adapter and frozen v3 use inclusive endpoints.
        exclusive = dict(zip(names, db.execute(query.replace("a.day BETWEEN s.start AND s.end",
                                                             "s.start<=a.day AND a.day<s.end")).fetchone(), strict=True))
    require(inclusive["lines"] == exclusive["lines"] == FILES["set-d/sales.parquet"]["rows"], "Join multiplication")
    return dict(index=doc["sha256"], inclusive=inclusive, exclusiveSensitivity=exclusive,
                byChannel=channels, storeProductsWithMultipleChannels=multiple, salesIdentity=identity, gapReview=gaps,
                priorComparison=comparison)


def weekly(t):
    sales = array(t, "units")
    if "on_hand" not in t.column_names:
        return dict(negative=count(sales < 0), unavailable=count(~array(t, "in_stock")))
    t = t.sort_by([("article_id", "ascending"), ("week_start", "ascending")])
    sales, balance = array(t, "units"), array(t, "on_hand")
    sku = array(t, "article_id")
    same = sku[1:] == sku[:-1]
    require((np.diff(array(t, "week_start"))[same] == 7).all(), "Irregular shop panel")
    known = np.isfinite(balance)
    return dict(salesIdentity=sales_identity(balance, sales, np.ones(len(t), dtype=bool), same),
                missing=count(~known), negative=count(balance < 0), zero=count(balance == 0),
                zeroWithSales=count((balance == 0) & (sales > 0)),
                missingWithSales=count(~known & (sales > 0)), fractions=count(np.floor(sales) != sales),
                missingAfterObserved=count(known[:-1] & ~known[1:] & same),
                unchangedWithoutSales=count((np.diff(balance) == 0) & same & (sales[1:] == 0)))


def audit():
    start = time.perf_counter()
    reserve(2_000_000)
    paths = inputs()
    info = {"revision": REVISION, "mode": "PUBLIC_RESEARCH_DATA", "files": {}, "semantics": {}}
    for name, path in paths.items():
        t = pq.read_table(path)
        require(t.num_rows == FILES[name]["rows"], "Source row count")
        clock = next((key for key in ["date", "week_start", "start_date"] if key in t.column_names), None)
        info["files"][name] = basics(t, clock, name)
        if name.startswith("set-c"):
            info["semantics"]["set-c"] = daily(t)
        elif name == "set-d/sales.parquet":
            info["semantics"]["set-d"] = dict(exactDuplicateSalesLines=t.num_rows-t.group_by(
                t.column_names, use_threads=False).aggregate([]).num_rows, negativeReturns=count(array(t, "units") < 0),
                ambiguousMovements=count(((array(t, "is_return") == -1) & (array(t, "units") != 0)) |
                                         ((array(t, "is_return") == 1) != (array(t, "units") < 0))))
        elif name == "set-d/stock.parquet":
            info["semantics"]["set-d"].update(negativeUnitCost=count(array(t, "unit_cost") < 0),
                                              zeroPrices=count(array(t, "unit_price") == 0))
        elif name in ("set-a/weekly.parquet", "test-shop/history.parquet"):
            info["semantics"][name.split("/")[0]] = weekly(t)
        del t
    info["join"] = independent_join()
    info["wallSeconds"] = time.perf_counter()-start
    publish(study_root()/"source-audit.json", info)
    return info


if __name__ == "__main__":
    print(json.dumps(audit()["semantics"], indent=2))
