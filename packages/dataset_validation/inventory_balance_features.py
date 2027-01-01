"""Sparse Set D origins from the evidence reducer. Outcomes are deliberately absent."""
from __future__ import annotations

from contextlib import closing
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from packages.dataset_manifest.inventory_output import require_measurement
from .inventory_index import checked_artifact, contract, install_database, publish

PROTOCOL = REPO / "configs/research/inventory-balance-risk-v1.json"
PLAN = json.loads(PROTOCOL.read_bytes())
DATASET = PLAN["dataset"]
NAME = "balance-features"
SCRIPT = "scripts/stream_inventory_balance.mjs"
BUILDERS = (SCRIPT, "packages/dataset_validation/inventory_balance_features.py",
            "packages/dataset_manifest/inventory_reader.mjs", "packages/contracts/inventory_source.mjs",
            "packages/contracts/inventory_observation.mjs", "packages/contracts/evidence_state.mjs",
            "packages/retail_dashboard/inventory_store.mjs", "packages/retail_dashboard/inventory_ledger.mjs",
            "packages/retail_dashboard/evidence_state_reducer.mjs")


def code_hashes(paths):
    return {name: hashlib.sha256((REPO/name).read_bytes().replace(b"\r\n", b"\n")).hexdigest() for name in paths}


def feature_contract(source):
    require(DATASET == "set-d" and PLAN["revision"] == contract(DATASET)["revision"] and
            len(PLAN["features"]) == len(set(PLAN["features"])) == 12, "Unknown interval study")
    return dict(schema="inventory.balance-features.1", source=source, protocol=sha(PROTOCOL),
                builders=code_hashes(BUILDERS), revision=PLAN["revision"])


def validate_vector(x):
    require(len(x) == 12 and all(v is None or (type(v) in (int, float) and math.isfinite(v)) for v in x),
            "Invalid interval features")
    stock, sale, prior, delta, residual, age, covered, days, mean, zero, width, weekday = x
    require(stock > 0 and sale > 0 and age >= 0 and 1 <= covered <= width <= 28 and
            1 <= days <= width and mean > 0 and 0 <= zero < covered and 0 <= weekday <= 6,
            "Invalid sales or balance support")
    require((prior is None and delta is None and residual is None) or
            (prior is not None and delta == stock-prior and residual == delta+sale), "Partial flow drift")


def extract(db, source):
    db.executescript("""
    PRAGMA max_page_count=26000;
    CREATE TABLE metadata(doc TEXT) STRICT;
    CREATE TABLE origins(store TEXT, sku TEXT, channel TEXT, day TEXT, category TEXT NOT NULL,
      snapshot TEXT NOT NULL, vector TEXT NOT NULL, PRIMARY KEY(store,sku,channel,day)) STRICT, WITHOUT ROWID;
    """)
    count = 0
    with subprocess.Popen(["node", SCRIPT], cwd=REPO, stdout=subprocess.PIPE) as job:
        try:
            meta = json.loads(job.stdout.readline(2048))
            require(meta == dict(source=source["sha256"], **source["summary"]), "Source changed while opening")
            while True:
                row = json.loads(job.stdout.readline(2048))
                if isinstance(row, dict):
                    measurement = row
                    break
                count += 1
                if count % 1024 == 0:
                    guard()
                if count % 20000 == 0:
                    print("As-of inventory origins", count, flush=True)
                require(count <= 125751 and isinstance(row, list) and len(row) == 18 and
                        re.fullmatch("[a-f0-9]{64}", row[5]) and meta["first"] <= row[3] <= meta["last"],
                        "Invalid historical row")
                validate_vector(row[6:])
                db.execute("INSERT INTO origins VALUES(?,?,?,?,?,?,?)",
                           (*row[:6], json.dumps(row[6:], allow_nan=False, separators=(",", ":"))))
            require(not job.stdout.read(1) and job.wait(timeout=60) == 0 and
                    measurement["source"] == meta["source"] and 0 < count == measurement["accepted"] <= measurement["keys"],
                    "Incomplete evidence stream")
        except BaseException:
            if job.poll() is None:
                job.terminate()
            raise
    return measurement


def materialize():
    started = time.perf_counter()
    root = study_root()
    source, _ = checked_artifact(root, DATASET, {"contract": contract(DATASET)})
    expected = feature_contract(source["sha256"])
    remeasured = False
    try:
        doc, path = checked_artifact(root, NAME, {"contract": expected})
        remeasured = True
        require_measurement(root / "balance-extraction.json", {
            "index": doc["sha256"], "source": source["sha256"], "bytes": path.stat().st_size,
            "accepted": doc["rows"], "keys": doc["businessKeys"],
        }, ("wallSeconds", "cpuSeconds", "peakRss", "extractionSeconds"))
        return doc, path
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        reserve(245_000_000)
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as temp:
        path = Path(temp.name)
    with closing(sqlite3.connect(path)) as db:
        measurement = extract(db, source)
        doc = dict(contract=expected, rows=measurement["accepted"], businessKeys=measurement["keys"])
        require(expected == feature_contract(source["sha256"]), "Extraction changed")
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(doc),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid origin index")
    doc, path = install_database(path, NAME, doc)
    publish(root / "balance-extraction.json", dict(**measurement, index=doc["sha256"], bytes=path.stat().st_size,
                                                   remeasured=remeasured, extractionSeconds=time.perf_counter()-started))
    publish(root / (NAME+".json"), doc)
    return doc, path


if __name__ == "__main__":
    print(json.dumps(materialize()[0]))
