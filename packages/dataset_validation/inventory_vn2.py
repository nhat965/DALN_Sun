"""Qualify the original VN2 challenge inputs against the attributed LemeBase weekly panel."""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import json
import math
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

import pyarrow.parquet as pq

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import _download_fixed, check, daily_root, inputs, reserve, study_root
from .inventory_index import checked_artifact, contract, install_database, publish

MANIFEST = REPO / "configs/research/inventory-vn2-v1.json"
PIN = "629a78e2bc6f961c581bb66131ea87d9635718d11046c41da175d7a4c75f3f92"
SPEC = json.loads(MANIFEST.read_bytes())
BASE = "https://raw.githubusercontent.com/SupChains/VN2/"
NAME = "vn2"
MODELS = ("packages/retail_dashboard/inventory_weekly.mjs",
          "packages/retail_dashboard/whatif_operations.mjs", "scripts/inventory_vn2.mjs")


def validate():
    require(sha(MANIFEST) == PIN and SPEC["license"] == "CC-BY-4.0" and len(SPEC["files"]) == 9
            and SPEC["id"] == NAME, "Unknown challenge reference")


def files(fetch=False):
    validate()
    paths = [daily_root()/spec["local"] for spec in SPEC["files"]]
    if fetch:
        reserve(sum(f["bytes"] for p, f in zip(paths, SPEC["files"]) if not p.exists()), raw=True)
    for path, spec in zip(paths, SPEC["files"], strict=True):
        require(not path.is_symlink() and not path.is_junction(), "Unsafe input")
        if fetch and not path.exists():
            _download_fixed(path, spec, BASE+SPEC["revision"]+"/"+quote(spec["name"]))
        check(path, spec)
    return paths


def planning_contract(source):
    validate()
    return dict(schema=SPEC["schema"], revision=SPEC["revision"], manifest=PIN, source=source,
                files={f["name"]: f["sha256"] for f in SPEC["files"]},
                transformation=sha(Path(__file__)), adapter="vn2-challenge.1",
                builders={path: hashlib.sha256((REPO/path).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
                          for path in MODELS})


def field(text):
    value = float(text)
    require(math.isfinite(value) and 0 <= value <= 1_000_000 and int(value) == value, "Invalid VN2 quantity")
    return int(value)


def table(path, header):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle, strict=True)
        require(next(reader) == ["Store", "Product", *header], "Unexpected challenge schema")
        records = {}
        for line, (store, sku, *values) in enumerate(reader, 1):
            key = store, sku
            require(key not in records and len(values) == len(header) and store.isdigit() and sku.isdigit(),
                    "Duplicate, incomplete or invalid challenge key")
            records[key] = (line, values)
    require(len(records) == 599, "Incomplete challenge panel")
    return records


def qualify(paths, index):
    orders = [table(p, ["Orders"]) for p in paths[:6]]
    initial = table(paths[6], ["Start Inventory", "Sales", "Missed Sales", "End Inventory", "In Transit W+1",
                               "In Transit W+2", "Holding Cost", "Shortage Cost", "Cumulative Holding Cost",
                               "Cumulative Shortage Cost"])
    monday = dt.date(2021, 4, 12)
    headers = [(monday+dt.timedelta(weeks=i)).isoformat() for i in range(165)]
    weeks = [(monday+dt.timedelta(weeks=i, days=6)).isoformat() for i in range(165)]
    flags, sales = [table(p, headers) for p in paths[7:]]
    require(all(r.keys() == initial.keys() for r in [*orders, flags, sales]), "Challenge keys do not match")
    # A matching ID alone is insufficient. Check every weekly quantity, flag, date and starting position.
    tested = 0
    with closing(sqlite3.connect(index.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        query = "SELECT day,units,available FROM activity WHERE store=? AND sku=? AND channel='-' ORDER BY day"
        for key in sorted(initial):
            values = sales[key][1]
            observed = flags[key][1]
            local = db.execute(query, key).fetchall()
            require(len(local) == len(weeks), "Missing weekly record")
            for (day, qty, flag), close, n, v in zip(local, weeks, values, observed, strict=True):
                require(day == close and qty == field(n) and v in ("True", "False") and flag == int(v == "True"),
                        "Different weekly quantity, date or availability")
                tested += 1
    snap = pq.read_table(inputs()["set-a/stock_snapshot.parquet"]).to_pylist()
    seen = set()
    for row in snap:
        key = str(row["store_id"]), str(row["article_id"])
        require(key in initial and key not in seen and str(row["week_start"]) == "2024-04-08",
                "Unexpected initial key or period")
        seen.add(key)
        expected = [row[k] for k in ("on_hand_start", "units", "missed_units", "on_hand_end",
                                     "in_transit_1w", "in_transit_2w")]
        require([field(q) for q in initial[key][1][:6]] == expected, "Different initial position")
    require(seen == initial.keys() and tested == 98835, "Incomplete reference check")
    # The challenge close and transit are scenario inputs, never inventory observations.
    starts = [(*key, line, *(field(q) for q in values[3:6])) for key, (line, values) in sorted(initial.items())]
    submitted = [(*key, round_id, line, field(values[0])) for round_id, entries in enumerate(orders, 1)
                 for key, (line, values) in sorted(entries.items())]
    return starts, submitted, dict(pairs=len(starts), comparedWeeklyCells=tested, comparedStartRows=len(seen),
                                   challengeOrderRows=len(submitted), observedReceipts=0, discrepancies=0)


def materialize(path, metadata, starts, orders):
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
        PRAGMA max_page_count=4096;
        CREATE TABLE starts(store TEXT, sku TEXT, line INTEGER, balance INTEGER, transit1 INTEGER,
          transit2 INTEGER, PRIMARY KEY(store,sku)) STRICT, WITHOUT ROWID;
        CREATE TABLE submitted(store TEXT, sku TEXT, round INTEGER, line INTEGER, quantity INTEGER,
          PRIMARY KEY(store,sku,round)) STRICT, WITHOUT ROWID;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        """)
        db.executemany("INSERT INTO starts VALUES(?,?,?,?,?,?)", starts)
        db.executemany("INSERT INTO submitted VALUES(?,?,?,?,?)", orders)
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(metadata, allow_nan=False),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid planning checkpoint")


def build():
    start = time.perf_counter()
    paths = files()
    root = study_root()
    source, index = checked_artifact(root, "set-a", {"contract": contract("set-a")})
    target = planning_contract(source["sha256"])
    try:
        doc, path = checked_artifact(root, NAME, {"contract": target})
        reused = True
    except (ValueError, KeyError, TypeError, OSError, sqlite3.Error, RecursionError):
        reserve(36_000_000)
        starts, orders, coverage = qualify(paths, index)
        fit = json.loads(subprocess.check_output(["node", MODELS[-1], "fit"], cwd=REPO, timeout=180))
        require(fit["knownThrough"] == SPEC["protocol"]["knownThrough"] and fit["source"] == source["sha256"]
                and target == planning_contract(source["sha256"]), "Changed planning source")
        metadata = dict(contract=target, coverage=coverage, fit=fit)
        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as handle:
            tmp = Path(handle.name)
        materialize(tmp, metadata, starts, orders)
        doc, path = install_database(tmp, NAME, metadata)
        publish(root/(NAME+".json"), doc)
        reused = False
    return dict(reused=reused, sha256=doc["sha256"], bytes=path.stat().st_size, coverage=doc["coverage"],
                training=doc["fit"]["groups"], seconds=time.perf_counter()-start)


if __name__ == "__main__":
    if sys.argv[1:] == ["prepare"]:
        print(json.dumps({p.name: sha(p) for p in files(fetch=True)}, indent=2))
    else:
        require(sys.argv[1:] == ["build"], "Expected prepare or build")
        print(json.dumps(build(), indent=2))
