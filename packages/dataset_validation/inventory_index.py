"""Bounded, immutable SQLite partitions for public business dates. No interval expansion."""
from __future__ import annotations

from collections import Counter
from contextlib import closing
import datetime as dt
import json
import math
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import psutil

from packages.dataset_manifest.freshretail import digest, require, sha
from packages.dataset_manifest.inventory import FILES, REVISION, guard, inputs, reserve, study_root

SCHEMA = "inventory.index.1"
ADAPTER = "lemebase.1"
BUILDER = Path(__file__)
TRANSFORM = sha(BUILDER)
CONFIG = dict(interval="inclusive", openEnd="9999-12-31", availableAt="business-period-close-assumed",
              clock="unknown", quantity="publisher-selling-unit", weekly="week_start + 6", rowReference="one-based")
# Each source uses its own store/SKU/channel namespace. Dates are ISO local business days.
SQL = """
CREATE TABLE activity(
 store TEXT, sku TEXT, channel TEXT, day TEXT, line INTEGER, category TEXT NOT NULL,
 units INTEGER NOT NULL, returnFlag INTEGER, stock INTEGER, audit INTEGER, promotion INTEGER, available INTEGER,
 PRIMARY KEY(store,sku,channel,day,line)) STRICT, WITHOUT ROWID;
CREATE TABLE spans(
 store TEXT, sku TEXT, channel TEXT, start TEXT, line INTEGER, category TEXT NOT NULL,
 end TEXT NOT NULL, stock INTEGER NOT NULL, CHECK(end >= start),
 PRIMARY KEY(store,sku,channel,start,line)) STRICT, WITHOUT ROWID;
CREATE TABLE catalog(
 store TEXT, sku TEXT, channel TEXT, first TEXT NOT NULL, category TEXT NOT NULL,
 PRIMARY KEY(store,sku,channel)) STRICT, WITHOUT ROWID;
CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
"""
# Numeric IDs in VN2 are converted to local text, never to a key of a different source.
COLUMNS = {
    "test-shop/history.parquet": "article_id week_start units on_hand",
    "set-c/daily.parquet": "store_id article_id date category units is_return on_hand is_audit_anomaly sales_type",
    "set-d/sales.parquet": "store_id article_id sales_channel date category units is_return sales_type",
    "set-d/stock.parquet": "store_id article_id sales_channel start_date category end_date on_hand",
    "set-a/weekly.parquet": "store_id article_id week_start units in_stock",
    "set-a/articles.parquet": "store_id article_id product_group",
    "set-a/stock_snapshot.parquet": "store_id article_id week_start on_hand_start units missed_units on_hand_end in_transit_1w in_transit_2w",
}


def contract(dataset):
    source = {k: v["sha256"] for k, v in FILES.items() if k.startswith(dataset + "/")}
    require(source and dataset in {"set-c", "set-d", "set-a", "test-shop"}, "Unknown source")
    configuration = CONFIG if dataset != "test-shop" else {
        **CONFIG, "unitScale": 10, "calendar": "shifted", "onHand": "nullable-carried-ledger", "store": "SHOP"}
    if dataset == "set-c":
        # 'units' and 'on_hand' are separately reported. Equality of their scales is unverified.
        configuration = {**CONFIG, "quantity": "publisher-columns", "salesUnit": "selling-unit",
                         "stockUnit": "reported-stock-unit", "conversion": None}
    return dict(dataset=dataset, revision=REVISION, files=source, schema=SCHEMA,
                adapter="lemebase.1.1" if dataset == "set-c" else ADAPTER,
                transformation=TRANSFORM, configuration=configuration)


def key(value):
    value = str(value)
    require(re.fullmatch(r"[A-Za-z0-9_-]{1,48}", value), "Invalid public key")
    return value


def integer(value):
    require(math.isfinite(value) and int(value) == value and abs(value) <= 2**53 - 1, "Invalid selling units")
    return int(value)


def date(value):
    day = dt.date.fromisoformat(str(value)).isoformat()
    require(day == str(value), "Noncanonical date")
    return day


def batches(name, path, stats):
    source = pq.ParquetFile(path)
    require(source.metadata.num_rows == FILES[name]["rows"], "Source row count changed")
    offset = 0
    for batch in source.iter_batches(batch_size=8192, columns=COLUMNS[name].split(), use_threads=False):
        guard()
        start = time.perf_counter()
        mandatory = batch.columns[:-1] if name == "test-shop/history.parquet" else batch.columns
        require(batch.schema.names == COLUMNS[name].split() and not any(c.null_count for c in mandatory),
                "Unexpected field or missing mandatory value")
        # Vectorized integral decimal conversion. No cast of price, cost or recency columns.
        values = [pc.cast(c, pa.int64(), safe=True).to_pylist() if pa.types.is_decimal(c.type)
                  else c.to_pylist() for c in batch.columns]
        stats["decodeSeconds"] += time.perf_counter() - start
        yield enumerate(zip(*values, strict=True), offset + 1)
        offset += batch.num_rows
    require(offset == source.metadata.num_rows, "Incomplete partition")
    stats["rows"] += offset


def normalize(name, records, articles):
    for line, row in records:
        if name == "test-shop/history.parquet":
            sku, day, units, balance = row
            require(day.weekday() == 0 and units >= 0, "Invalid weekly ledger")
            # Preserve tenths exactly. One published row is fractional. Missing stock is not zero.
            yield ("SHOP", key(sku), "-", (day + dt.timedelta(days=6)).isoformat(), line, "-",
                   integer(units * 10) / 10, None, None if balance is None else integer(balance), None, None, None)
            continue
        store, sku = map(key, row[:2])
        if name == "set-a/weekly.parquet":
            day, units, flag = row[2:]
            require(day.weekday() == 0 and units >= 0 and isinstance(flag, bool), "Invalid weekly record")
            yield (store, sku, "-", (day + dt.timedelta(days=6)).isoformat(), line, articles[(store, sku)],
                   integer(units), None, None, None, None, int(flag))
            continue
        if name == "set-d/stock.parquet":
            channel, start, category, end, stock = row[2:]
            yield store, sku, key(channel), date(start), line, key(category), date(end), integer(stock)
            continue
        if name == "set-c/daily.parquet":
            day, category, units, flag, stock, audit, kind = row[2:]
            channel, stock, audit = "-", integer(stock), int(audit)
        else:
            channel, day, category, units, flag, kind = row[2:]
            stock = audit = None
        require(flag in (-1, 0, 1), "Unknown return flag")
        yield (store, sku, key(channel), date(day), line, key(category), integer(units), integer(flag),
               stock, audit, int(kind in {"PROMO", "PROMO_RETURN"}), None)


def catalog(db, dataset):
    # No look-ahead for category. Refuse a changing product hierarchy in this catalog version.
    union = ("SELECT store,sku,channel,day,category FROM activity UNION ALL "
             "SELECT store,sku,channel,start,category FROM spans")
    db.execute("INSERT INTO catalog SELECT store,sku,channel,min(day),min(category) FROM (" + union +
               ") GROUP BY store,sku,channel")
    for table in ["activity", "spans"]:
        require(not db.execute("SELECT 1 FROM " + table + " a JOIN catalog c USING(store,sku,channel) "
                               "WHERE a.category<>c.category LIMIT 1").fetchone(), "Category drift")
    if dataset != "set-d":
        require(not db.execute("SELECT 1 FROM activity GROUP BY store,sku,channel,day HAVING count(*)>1 LIMIT 1")
                .fetchone(), "Duplicate daily/weekly key")
    if dataset == "test-shop":
        require(db.execute("SELECT count(*) FROM catalog").fetchone()[0] == 2904
                and not db.execute("SELECT 1 FROM activity GROUP BY sku HAVING count(*)<>143 LIMIT 1").fetchone(),
                "Weekly ledger coverage")
    if dataset == "set-a":
        require(db.execute("SELECT count(*) FROM catalog").fetchone()[0] == 599, "VN2 coverage")
    # Time-ordered access by store for daily slices and bounded trends.
    db.execute("CREATE INDEX activity_day ON activity(store,day,sku,channel)")
    db.execute("CREATE INDEX spans_day ON spans(store,start,end)")
    first, last = db.execute("SELECT min(day),max(day) FROM (SELECT day FROM activity UNION ALL SELECT start FROM spans)").fetchone()
    stores, skus, pairs = db.execute("SELECT count(DISTINCT store),count(DISTINCT sku),count(*) FROM catalog").fetchone()
    return dict(first=first, last=last, stores=stores, products=skus, pairs=pairs)


def populate(db, dataset, paths, stats):
    sql = SQL.replace("units INTEGER", "units REAL") if dataset == "test-shop" else SQL
    db.executescript("PRAGMA temp_store=MEMORY; PRAGMA cache_size=-32768; PRAGMA max_page_count=90000;" + sql)
    articles = {}
    for name in contract(dataset)["files"]:
        for records in batches(name, paths[name], stats):
            t = time.perf_counter()
            if name.endswith("articles.parquet"):
                for _, (store, sku, group) in records:
                    require((str(store), str(sku)) not in articles, "Duplicate group")
                    articles[key(store), key(sku)] = key(group)
            elif name.endswith("stock_snapshot.parquet"):
                # A single competition starting position. Keep out of the observation tables.
                keys = set()
                for _, (store, sku, monday, *quantities) in records:
                    pair = (str(store), str(sku))
                    require(pair in articles and pair not in keys and monday.weekday() == 0 and
                            all(integer(q) >= 0 for q in quantities), "Invalid challenge snapshot")
                    keys.add(pair)
                require(keys == articles.keys(), "Challenge pairs")
            else:
                rows = list(normalize(name, records, articles))
                stats["normalizeSeconds"] += time.perf_counter() - t
                t = time.perf_counter()
                statement = ("INSERT INTO spans VALUES(?,?,?,?,?,?,?,?)" if name.endswith("/stock.parquet")
                             else "INSERT INTO activity VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
                db.executemany(statement, rows)
                stats["insertSeconds"] += time.perf_counter() - t
    start = time.perf_counter()
    summary = catalog(db, dataset)
    stats["indexSeconds"] += time.perf_counter() - start
    meta = dict(contract=contract(dataset), summary=summary)
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity")
    return meta


def publish(path, value):
    """Reserve even on a warm-cache path that did not need to build an artifact."""
    require(path.suffix == ".json" and path.parent.resolve() == path.parent and
            path.parent.is_relative_to(study_root()) and not path.is_symlink() and not path.is_junction(),
            "Unexpected study output")
    payload = json.dumps(value, indent=2, allow_nan=False).encode("utf8")
    reserve(len(payload))
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, suffix=".part") as f:
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())
    os.replace(f.name, path)


def checked_artifact(root, name, expected):
    """Require the marker, content address and embedded provenance to agree before reuse."""
    require(re.fullmatch(r"[a-z0-9-]{1,48}", name), "Unknown index name")
    marker = root / (name + ".json")
    require(not marker.is_symlink() and not marker.is_junction() and marker.is_file()
            and marker.stat().st_size <= 16_384, "Invalid checkpoint")
    doc = json.loads(marker.read_bytes())
    require(isinstance(doc, dict) and all(doc.get(k) == v for k, v in expected.items()),
            "Index transformation mismatch")
    signature = doc.pop("sha256", None)
    require(isinstance(signature, str) and re.fullmatch("[0-9a-f]{64}", signature), "Invalid checkpoint")
    path = root / (name + "-" + signature + ".sqlite")
    require(not path.is_symlink() and not path.is_junction() and path.is_file()
            and path.stat().st_size <= 500_000_000 and sha(path) == signature, "Changed index")
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        db.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 32_768)
        rows = db.execute("SELECT doc FROM metadata LIMIT 2").fetchall()
        require(len(rows) == 1 and digest(json.loads(rows[0][0])) == digest(doc), "Index metadata mismatch")
    return {**doc, "sha256": signature}, path


def install_database(path, name, metadata):
    """Publish a fresh local SQLite build, never mutate an existing immutable partition.

    On a damaged destination the ordinary deterministic build cannot be linked. Record both
    digests in the new database to get a distinct address while retaining the damaged bytes.
    """
    require(re.fullmatch(r"[a-z0-9-]{1,48}", name) and path.suffix == ".part"
            and path.is_file() and not path.is_symlink() and path.stat().st_nlink == 1, "Unsafe staging file")
    for attempt in range(3):
        signature = sha(path)
        dest = path.with_name(name + "-" + signature + ".sqlite")
        require(not dest.is_symlink() and not dest.is_junction(), "Linked database")
        try:
            os.link(path, dest)
        except FileExistsError:
            require(dest.is_file() and dest.stat().st_size <= 500_000_000, "Unsafe destination")
            present = sha(dest)
            if present != signature:
                require(attempt < 2, "Repeated damaged partitions. Retain for review.")
                recovery = [*metadata.get("recovery", []), dict(expected=signature, damaged=present)]
                metadata = {**metadata, "recovery": recovery}
                with closing(sqlite3.connect(path)) as db:
                    with db:
                        update = db.execute("UPDATE metadata SET doc=?", (json.dumps(metadata, allow_nan=False),))
                        require(update.rowcount == 1, "Invalid repair metadata")
                    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Repaired SQLite integrity")
                continue
        path.unlink()  # Only our own temporary name. The verified immutable content remains.
        return {**metadata, "sha256": signature}, dest
    raise ValueError("No safe index destination")


def partition(dataset, paths, root):
    expected = contract(dataset)
    marker = root / (dataset + ".json")
    require(not marker.is_symlink() and not marker.is_junction(), "Linked metadata")
    if marker.exists():
        try:
            doc, existing = checked_artifact(root, dataset, {"contract": expected})
            return dict(reused=True, sha256=doc["sha256"], bytes=existing.stat().st_size)
        except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
            pass  # Incompatible or torn checkpoint. Rebuild without touching the old partition.
    reserve(900_000_000)
    stats = Counter()
    start = time.perf_counter()
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        path = Path(tmp.name)
    db = sqlite3.connect(path)
    try:
        meta = populate(db, dataset, paths, stats)
    finally:
        db.close()
    document, dest = install_database(path, dataset, meta)
    publish(marker, document)
    return dict(stats, seconds=time.perf_counter() - start, reused=False, bytes=dest.stat().st_size,
                sha256=document["sha256"], repaired=bool(document.get("recovery")), **meta["summary"])


def build():
    clock, cpu = time.perf_counter(), time.process_time()
    paths = inputs()
    checks = time.perf_counter() - clock
    root = study_root()
    partitions = {name: partition(name, paths, root) for name in ("set-c", "set-d", "set-a", "test-shop")}
    memory = psutil.Process().memory_info()
    return dict(partitions=partitions, validationSeconds=checks, wallSeconds=time.perf_counter() - clock,
                cpuSeconds=time.process_time() - cpu, peakRssBytes=getattr(memory, "peak_wset", None),
                budget=reserve(0))


if __name__ == "__main__":
    print(json.dumps(build(), indent=2))
