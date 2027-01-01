"""Independent UTC channel telemetry. No balance, sale, shelf or physical receipt labels."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import closing
import csv
import datetime as dt
import json
from pathlib import Path
import re
import sqlite3
import statistics
import sys
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import _download_fixed, check, daily_root, reserve, study_root
from .inventory_index import checked_artifact, install_database, publish

MANIFEST = REPO / "configs/research/inventory-pickup-v1.json"
PIN = "7ee0b2cd801776152aae394bb4cd06ca8ba13417454eeaa8ec0d7786ec07d0f3"
SPEC = json.loads(MANIFEST.read_bytes())
NAME = "restockcheck"
FIELDS = ("country,store_code,slug,store_name,city,timezone,config_sku,config_name,"
          "started_at_utc,ended_at_utc,duration_seconds,duration_minutes,is_closed").split(",")


def contract():
    require(sha(MANIFEST) == PIN and SPEC["id"] == NAME and SPEC["license"] == "CC-BY-4.0", "Wrong release")
    return dict(schema=SPEC["schema"], manifest=PIN, revision=SPEC["revision"],
                files={f["name"]: f["sha256"] for f in SPEC["files"]},
                transformation=sha(Path(__file__)), configuration=SPEC["contract"])


def inputs(fetch=False):
    contract()
    base = daily_root()
    paths = {}
    for spec in SPEC["files"]:
        name = spec["name"]
        path = base / ("pickup-" + name)
        require(not path.is_symlink() and not path.is_junction(), "Unsafe input")
        if fetch and not path.exists():
            _download_fixed(path, spec, f"https://zenodo.org/api/records/{SPEC['revision']}/files/{name}/content")
        check(path, spec)
        paths[name] = path
    return paths


def stamp(value):
    require(isinstance(value, str) and re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", value), "UTC seconds")
    return int(dt.datetime.fromisoformat(value).timestamp())


def verify_windows(records, snapshot):
    cut = stamp(snapshot)
    spans, stores = defaultdict(list), {}
    differences = []
    for number, row in enumerate(records, 1):
        country, shop, sku, zone = (row[key] for key in ("country", "store_code", "config_sku", "timezone"))
        require(country in ("us", "gb", "jp", "cn") and re.fullmatch("R[0-9]{3}", shop) and
                re.fullmatch("[A-Z0-9]{5,12}/[A-Z]", sku) and re.fullmatch("[A-Za-z_]+/[A-Za-z_]+", zone),
                "Unexpected channel keys")
        require(stores.setdefault(shop, (country, zone)) == (country, zone), "Conflicting store clock")
        start, end = row["started_at_utc"], row["ended_at_utc"]
        require(stamp(start) <= cut and row["is_closed"] == ("true" if end else "false"), "Invalid transition")
        if end:
            length = stamp(end)-stamp(start)
            difference = float(row["duration_seconds"])-length
            require(length > 0 and stamp(end) <= cut and abs(difference) <= 1.001, "Duration mismatch")
            differences.append(difference)
        else:
            require(row["duration_seconds"] == row["duration_minutes"] == "", "Open event contains an end")
        spans[(shop, sku)].append((start, end or None, number))
    for windows in spans.values():
        windows.sort(key=lambda r: (r[0], r[2]))
        for left, right in zip(windows, windows[1:]):
            require(left[1] and left[1] < right[0], "Overlapping or tied signals")
    return spans, stores, differences


def cadence(rows):
    """Only completed windows. With uniform phase the inclusion probability is min(1, length/step)."""
    result = []
    for step in (5, 15, 30, 60, 120, 300, 600, 3600):
        fixed = sum((-start) % step < duration for start, duration in rows)
        mean = sum(min(1., duration / step) for _, duration in rows)
        result.append(dict(seconds=step, observedWindows=len(rows), alignedHits=fixed,
                           expectedHits=mean, expectedShare=mean/len(rows) if rows else None))
    return result


def analyze():
    files = inputs()
    meta = json.loads(files["snapshot_metadata.json"].read_bytes())
    require(meta["snapshot_generated_utc"] == SPEC["snapshot"] and meta["license"] == SPEC["license"],
            "Wrong snapshot")
    with files["restock_events.csv"].open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        require(reader.fieldnames == FIELDS, "Channel schema changed")
        rows = list(reader)
    counts = meta["counts"]
    spans, stores, delta = verify_windows(rows, SPEC["snapshot"])
    require(len(rows) == counts["exported_restock_events"] == SPEC["files"][0]["rows"] and
            len(delta) == counts["closed_restock_events_with_duration"] and
            Counter(row["country"] for row in rows) == counts["events_by_country"], "Channel cardinality")
    by_country = defaultdict(list)
    for (shop, _), windows in spans.items():
        for start, end, _ in windows:
            if end:
                by_country[stores[shop][0]].append((stamp(start), stamp(end)-stamp(start)))
    closed = [r for group in by_country.values() for r in group]
    seconds = [r[1] for r in closed]
    summary = dict(rows=len(rows), first=min(r["started_at_utc"] for r in rows), snapshot=SPEC["snapshot"],
                   storesWithEvents=len(stores), monitoredStores=counts["monitored_hub_stores"],
                   products=len({key[1] for key in spans}), pairs=len(spans), closed=len(delta),
                   rightCensored=len(rows)-len(delta), transitions=len(rows)+len(delta))
    metrics = dict(summary=summary, seconds=dict(min=min(seconds), median=statistics.median(seconds), max=max(seconds),
                   quartiles=statistics.quantiles(seconds, method="inclusive"),
                   maxDifferenceFromReported=max(map(abs, delta))),
                   observed=counts["events_by_country"], simulatedCadence=cadence(closed),
                   regions={country: cadence(data) for country, data in sorted(by_country.items())},
                   mode="RETROSPECTIVE_ONLY", evidence="PUBLIC_RESEARCH_DATA",
                   limits="Closed exported windows only. The event file is not a complete polling log. "
                          "No confirmed transactions, stock quantities, shelf labels, d77 inputs or independent P5 test. "
                          "Durations use integer UTC endpoints. Uniform phase and aligned UTC are simulations.")
    return spans, stores, metrics


def materialize(db, spans, stores, metrics):
    db.executescript("""
        PRAGMA max_page_count=4096;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        CREATE TABLE catalog(store TEXT, sku TEXT, country TEXT, zone TEXT,
            PRIMARY KEY(store,sku)) STRICT, WITHOUT ROWID;
        CREATE TABLE signals(store TEXT, sku TEXT, instant TEXT, available INTEGER, line INTEGER,
            PRIMARY KEY(store,sku,instant)) STRICT, WITHOUT ROWID;
        CREATE TABLE outcomes(line INTEGER PRIMARY KEY, closed TEXT) STRICT;
        CREATE TABLE audit(doc TEXT NOT NULL) STRICT;
    """)
    for (shop, sku), windows in sorted(spans.items()):
        db.execute("INSERT INTO catalog VALUES(?,?,?,?)", (shop, sku, *stores[shop]))
        for start, end, line in windows:
            db.execute("INSERT INTO signals VALUES(?,?,?,?,?)", (shop, sku, start, 1, line))
            if end:
                db.execute("INSERT INTO signals VALUES(?,?,?,?,?)", (shop, sku, end, 0, line))
            db.execute("INSERT INTO outcomes VALUES(?,?)", (line, end))
    doc = dict(contract=contract(), summary=metrics["summary"])
    db.execute("INSERT INTO audit VALUES(?)", (json.dumps(metrics["simulatedCadence"]),))
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(doc),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)] and
            db.execute("SELECT count(*) FROM signals").fetchone()[0] == doc["summary"]["transitions"],
            "Incomplete channel index")
    return doc


def build():
    clock = time.perf_counter()
    root = study_root()
    reserve(36_000_000)
    spans, stores, metrics = analyze()
    expected = dict(contract=contract(), summary=metrics["summary"])
    try:
        doc, path = checked_artifact(root, NAME, expected)
        reused = True
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        with tempfile.NamedTemporaryFile(dir=root, delete=False, suffix=".part") as temp:
            staged = Path(temp.name)
        with closing(sqlite3.connect(staged)) as db:
            doc = materialize(db, spans, stores, metrics)
        doc, path = install_database(staged, NAME, doc)
        publish(root/(NAME+".json"), doc)
        reused = False
    result = dict(index=doc["sha256"], bytes=path.stat().st_size, wallSeconds=time.perf_counter()-clock, reused=reused)
    publish(root/"pickup-study.json", {**metrics, **result, "contract": expected["contract"]})
    return {**result, **metrics["summary"]}


if __name__ == "__main__":
    if sys.argv[1:] == ["prepare"]:
        contract()
        reserve(sum(f["bytes"] for f in SPEC["files"]), raw=True)
        print(json.dumps({name: sha(path) for name, path in inputs(fetch=True).items()}, indent=2))
    else:
        require(sys.argv[1:] == ["build"], "Expected prepare or build")
        print(json.dumps(build(), indent=2))
