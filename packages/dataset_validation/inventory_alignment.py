"""Diagnose common daily stock changes without estimating units or changing the stock ledger."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import closing
import datetime as dt
from itertools import groupby
import json
from pathlib import Path
import sqlite3
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import REVISION, guard, reserve, study_root
from .inventory_index import checked_artifact, contract, install_database, publish

MANIFEST = REPO / "configs/research/inventory-sales-alignment-v1.json"
PIN = "ff919f6e88d9ca911bedf3d67fba26284fa5d6b6339fd908625a6db1c5b5f92b"
PLAN = json.loads(MANIFEST.read_bytes())

# One row per key. The joins do not use tomorrow's inventory, interval length or audit labels.
DAILY = """
SELECT a.channel, a.day, a.store, a.sku, a.units, p.stock, a.stock
FROM activity a JOIN activity p ON a.store=p.store AND a.sku=p.sku AND a.channel=p.channel
    AND p.day=date(a.day, '-1 day')
WHERE a.units>0 AND a.returnFlag=0 AND a.stock IS NOT NULL AND p.stock IS NOT NULL
ORDER BY a.channel,a.day,a.store,a.sku
"""
INTERVAL = """
WITH daily AS (
  SELECT channel,day,store,sku,sum(units) AS sales
  FROM activity GROUP BY store,sku,channel,day
  HAVING max(units<0 OR returnFlag=1 OR (returnFlag=-1 AND units<>0))=0 AND sum(units)>0
), aligned AS (
  SELECT d.*,min(s.stock) AS closing
  FROM daily d JOIN spans s ON d.store=s.store AND d.sku=s.sku AND d.channel=s.channel
    AND d.day BETWEEN s.start AND s.end
  GROUP BY d.store,d.sku,d.channel,d.day HAVING count(*)=1
)
SELECT a.channel,a.day,a.store,a.sku,a.sales,min(p.stock),a.closing
FROM aligned a JOIN spans p ON a.store=p.store AND a.sku=p.sku AND a.channel=p.channel
  AND date(a.day,'-1 day') BETWEEN p.start AND p.end
GROUP BY a.store,a.sku,a.channel,a.day HAVING count(*)=1
ORDER BY a.channel,a.day,a.store,a.sku
"""


def signature(dataset, source):
    require(sha(MANIFEST) == PIN and PLAN["revision"] == REVISION and dataset in PLAN["sources"],
            "Unregistered comparison")
    return dict(schema=PLAN["schema"], protocol=PIN, dataset=dataset, source=source,
                revision=REVISION, transform=sha(Path(__file__)))


def vote(sales, opening, closing):
    drop = opening-closing
    return drop//sales if drop > 0 and drop % sales == 0 else None


def majority(panel, store=None, sku=None):
    # Keep null votes in n. No contribution of another SKU at the same store, nor
    # of the same article at another store. One store cannot support k by itself.
    votes = Counter()
    locations = defaultdict(set)
    n = 0
    for other_store, other_sku, k in panel:
        if store == other_store or sku == other_sku:
            continue
        n += 1
        if k is not None:
            votes[k] += 1
            locations[k].add(other_store)
    if n >= PLAN["minPeers"]:
        for k, count in votes.items():
            if 2*count > n and len(locations[k]) >= PLAN["minSupportingStores"]:
                return n, k, count, len(locations[k])
    return n, None, None, None


def update(stats, drop, sales, k, prior):
    identity = drop == sales
    stats["eligible"] += 1
    stats["oneToOne"] += identity
    if k is None:
        stats["abstentions"] += 1
        return
    matched = drop == k*sales
    stats["supported"] += 1
    stats["oneSupported"] += identity
    stats["sameDay"] += matched
    stats["gained"] += matched and not identity
    stats["lost"] += identity and not matched
    stats["aboveOne"] += k > 1
    if prior is not None:
        stats["common"] += 1
        stats["oneCommon"] += identity
        stats["sameCommon"] += matched
        stats["previousCommon"] += drop == prior*sales
        stats["decrementCommon"] += drop == max(1, prior-1)*sales


def compare(rows, totals):
    """At most the current and preceding day in memory. No pooled cross-channel labels."""
    previous, key, panel_k = (), None, None
    for (channel, day), group in groupby(rows, key=lambda r: r[:2]):
        guard()
        batch = list(group)
        require(len(batch) == len(set((r[2], r[3]) for r in batch)), "Duplicate comparison key")
        panel = [(store, sku, vote(sales, start, close)) for _, _, store, sku, sales, start, close in batch]
        yesterday = (dt.date.fromisoformat(day)-dt.timedelta(days=1)).isoformat()
        adjacent = key == (channel, yesterday)
        calendar = totals["dailyPanels"]
        value = majority(panel)[1]
        calendar["daysWithSales"] += 1
        calendar["majority"] += value is not None
        calendar["aboveOne"] += bool(value and value > 1)
        if adjacent and value is not None and panel_k is not None:
            calendar["consecutive"] += 1
            calendar["unchanged"] += value == panel_k
            if panel_k > 1:
                calendar["afterAboveOne"] += 1
                calendar["downByOne"] += value == panel_k-1
        for _, _, store, sku, sales, start, close in batch:
            n, k, count, stores = majority(panel, store, sku)
            prior = majority(previous, store, sku)[1] if adjacent else None
            for label in ("total", day[:7], "single" if sales == 1 else "multiple",
                          "negative" if min(start, close) < 0 else "nonnegative"):
                update(totals[label], start-close, sales, k, prior)
            yield store, sku, channel, day, n, k, count, stores
        previous, key, panel_k = panel, (channel, day), value


def materialize(root, dataset):
    source, path = checked_artifact(root, dataset, {"contract": contract(dataset)})
    name = "alignment-"+dataset
    expected = signature(dataset, source["sha256"])
    try:
        doc, index = checked_artifact(root, name, {"contract": expected})
        with closing(sqlite3.connect(index.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
            totals = json.loads(db.execute("SELECT payload FROM summary").fetchone()[0])
        return doc, index, totals
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        reserve(32_000_000)
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        staged = Path(tmp.name)
    totals = defaultdict(Counter)
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as src, \
            closing(sqlite3.connect(staged)) as db:
        src.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")
        db.executescript("""
            PRAGMA temp_store=MEMORY;
            PRAGMA max_page_count=6000;
            CREATE TABLE checks(store TEXT, sku TEXT, channel TEXT, day TEXT, peers INTEGER NOT NULL,
                multiple INTEGER, supporting INTEGER, stores INTEGER,
                PRIMARY KEY(store,sku,channel,day)) STRICT, WITHOUT ROWID;
            CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
            CREATE TABLE summary(payload TEXT NOT NULL) STRICT;
        """)
        query = DAILY if dataset == "set-c" else INTERVAL
        db.executemany("INSERT INTO checks VALUES (?,?,?,?,?,?,?,?)", compare(src.execute(query), totals))
        rows = db.execute("SELECT count(*) FROM checks").fetchone()[0]
        require(rows == totals["total"]["eligible"] and rows > 0, "Invalid comparison count")
        doc = {"contract": expected, "rows": rows}
        db.execute("INSERT INTO metadata VALUES (?)", (json.dumps(doc, sort_keys=True),))
        db.execute("INSERT INTO summary VALUES (?)", (json.dumps(totals, sort_keys=True),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid comparison index")
    require(signature(dataset, sha(path)) == expected, "Input changed during comparison")
    marker, dest = install_database(staged, name, doc)
    publish(root / (name+".json"), marker)
    return marker, dest, totals


def run():
    root = study_root()
    reserve(1_000_000)
    output = dict(mode=PLAN["mode"], evidence=PLAN["evidence"], protocol=PIN,
                  interpretation=PLAN["limits"], sources={})
    for dataset in PLAN["sources"]:
        start = time.perf_counter()
        doc, index, totals = materialize(root, dataset)
        output["sources"][dataset] = dict(**doc, bytes=index.stat().st_size, totals=totals)
        print(dataset, round(time.perf_counter()-start, 3), "s", dict(totals["total"]), totals["dailyPanels"], flush=True)
    publish(root/"sales-alignment.json", output)


if __name__ == "__main__":
    run()
