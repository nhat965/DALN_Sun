"""Optional noncommercial research input. Never persist the original CSVs or party columns."""
from __future__ import annotations

from collections import Counter
from contextlib import closing
import csv
import datetime as dt
import hashlib
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import time
import urllib.request
from urllib.parse import urlsplit

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import check, daily_root, guard, reserve, study_root
from packages.dataset_manifest.inventory_output import require_measurement
from .inventory_index import checked_artifact, install_database, publish

MANIFEST = REPO / "configs/research/inventory-apparel-v1.json"
PIN = "0b290fe90646a0dc89d02ba1b86c63fbad01588af548b1f6ac60d294445c2632"
SOURCE = json.loads(MANIFEST.read_bytes())
FILES = SOURCE["files"]
SIZES = SOURCE["contract"]["sizes"]
HEADERS = {"purchases.csv": ["article", "date", "purchased_by", "sizes"],
           "sales.csv": ["article", "date", "customer", "sizes", "purchased_by", "purchase_date", "reserved_on"]}


def contract():
    require(sha(MANIFEST) == PIN and SOURCE["license"] == "CC-BY-NC-SA-4.0", "Changed research license or manifest")
    return {"schema": SOURCE["schema"], "revision": SOURCE["revision"], "manifest": PIN,
            "files": {f["name"]: f["sha256"] for f in FILES},
            "projections": {f["projection"]["name"]: f["projection"]["sha256"] for f in FILES},
            "transformation": sha(Path(__file__)), "configuration": SOURCE["contract"]}


def columns(pairs):
    require(len(pairs) == len(dict(pairs)), "Ambiguous garment size")
    return dict(pairs)


def project(file, content):
    """Pin the complete bytes in memory first. Release only allowlisted fields in a fixed order."""
    table = csv.reader(io.StringIO(content.decode("utf-8-sig"), newline=""), strict=True)
    names = HEADERS[file]
    require(next(table) == names, "Changed columns")
    selected = [names.index(k) for k in ("article", "date", "sizes")]
    result = []
    for line, row in enumerate(table, 2):
        require(len(row) == len(names), "Incomplete CSV")
        article, day, units = (row[i] for i in selected)
        require(article and len(article) <= 48, "Missing garment code")
        token = (SOURCE["revision"] + "/" + article).encode("utf8")
        sku = "A-" + hashlib.sha256(token).hexdigest()[:14].upper()
        date = dt.datetime.strptime(day, "%m/%d/%Y").date().isoformat()
        sizes = json.loads(units, object_pairs_hook=columns)
        require(set(sizes) == set(map(str, SIZES)), "Unknown garment sizes")
        vector = [sizes[str(s)] for s in SIZES]
        require(all(type(n) is int and abs(n) <= 100 for n in vector) and
                not (min(vector) < 0 < max(vector)) and
                (file == "sales.csv" or min(vector) >= 0 and sum(vector) > 0), "Ambiguous signed movement")
        result.append([sku, date, line, *vector])
    return json.dumps(result, separators=(",", ":")).encode("ascii")


def retrieve(spec):
    # Single files, no archives. Never log a signed redirect, a CSV field or a rejected record.
    contract()
    require(spec in FILES, "Unknown file")
    for attempt in range(3):
        guard()
        start = time.monotonic()
        try:
            with urllib.request.urlopen(spec["url"], timeout=15) as response:
                location = urlsplit(response.url)
                require(location.scheme == "https" and location.hostname in ("api.kaggle.com", "storage.googleapis.com")
                        and response.status == 200 and response.headers.get_content_type() == "text/csv", "Unexpected response")
                payload = response.read(spec["bytes"]+1)
            require(time.monotonic()-start < 35, "Transfer timeout")
            break
        except OSError as exc:
            if attempt == 2 or getattr(exc, "code", None) in (401, 403, 404, 429):
                raise ValueError("Public revision unavailable. No identifier-bearing payload cached.") from None
            time.sleep(2**attempt)
    observed = hashlib.sha256(payload).hexdigest()
    if len(payload) != spec["bytes"] or observed != spec["sha256"]:
        publish(study_root()/("quarantine-apparel-"+observed+".json"),
                dict(file=spec["name"], sha256=observed, bytes=len(payload), payloadRetained=False))
        raise ValueError("Unexpected source. Only its fingerprint was quarantined.")
    return project(spec["name"], payload)


def inputs(fetch):
    contract()
    result = []
    for spec in FILES:
        masked = spec["projection"]
        target = daily_root()/masked["name"]
        require(not target.is_symlink() and not target.is_junction(), "Linked input")
        if fetch and not target.exists():
            reserve(masked["bytes"]+4096, raw=True)
            payload = retrieve(spec)
            require(len(payload) == masked["bytes"] and hashlib.sha256(payload).hexdigest() == masked["sha256"],
                    "Unapproved projection")
            with tempfile.NamedTemporaryFile(dir=target.parent, prefix="quarantine-", delete=False, suffix=".part") as tmp:
                tmp.write(payload)
                tmp.flush()
                os.fsync(tmp.fileno())
            staged = Path(tmp.name)
            check(staged, masked)
            try:
                os.link(staged, target)
            except FileExistsError:
                check(target, masked)
            staged.unlink()
        check(target, masked)
        result.append(target)
    return result


def rows(paths):
    for source, (spec, path) in enumerate(zip(FILES, paths, strict=True)):
        content = path.read_bytes()
        require(hashlib.sha256(content).hexdigest() == spec["projection"]["sha256"], "Projection changed")
        data = json.loads(content)
        require(len(data) == spec["rows"], "Incomplete projection")
        signatures = Counter((r[0], r[1], *r[3:]) for r in data)
        for n, (sku, day, line, *vector) in enumerate(data, 2):
            require(re.fullmatch("A-[A-F0-9]{14}", sku) and line == n and len(vector) == len(SIZES) and
                    SOURCE["contract"]["first"] <= day <= SOURCE["contract"]["last"], "Malformed movement")
            yield sku, day, source, line, json.dumps(vector, separators=(",", ":")), signatures[(sku, day, *vector)]


def build(fetch=False):
    start = time.perf_counter()
    cpu = time.process_time()
    expected = contract()
    root, name = study_root(), SOURCE["id"]
    reserve(8_000_000)
    paths = inputs(fetch)
    acquired = time.perf_counter()
    try:
        doc, existing = checked_artifact(root, name, {"contract": expected})
        require_measurement(root/"apparel-build.json", {"sha256": doc["sha256"], "bytes": existing.stat().st_size},
                            ("seconds", "indexSeconds", "inputSeconds", "cpuSeconds"))
        return dict(reused=True, sha256=doc["sha256"], bytes=existing.stat().st_size)
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error):
        pass
    data = list(rows(paths))
    decoded = time.perf_counter()
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as file:
        path = Path(file.name)
    with closing(sqlite3.connect(path)) as db:
        db.executescript("""
        PRAGMA max_page_count=1000;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
        CREATE TABLE movements(sku TEXT, day TEXT, source INTEGER, line INTEGER, sizes TEXT NOT NULL,
          copies INTEGER NOT NULL, PRIMARY KEY(sku,day,source,line), UNIQUE(source,line)) STRICT, WITHOUT ROWID;
        """)
        db.executemany("INSERT INTO movements VALUES(?,?,?,?,?,?)", data)
        first, last, count, products = db.execute(
            "SELECT min(day),max(day),count(*),count(DISTINCT sku) FROM movements").fetchone()
        max_rows = db.execute("SELECT max(n) FROM (SELECT count(*) n FROM movements GROUP BY sku)").fetchone()[0]
        require(first == SOURCE["contract"]["first"] and last == SOURCE["contract"]["last"] and
                count == sum(f["rows"] for f in FILES) and products == 819 and max_rows <= 64, "Coverage changed")
        summary = dict(first=first, last=last, products=products, rows=count, maxRows=max_rows,
                       repeatedRows=sum(r[-1] > 1 for r in data), observedBalances=0, confirmedReceipts=0)
        meta = dict(contract=expected, summary=summary)
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Damaged projection index")
    require(contract() == expected, "Changed transformation")
    doc, dest = install_database(path, name, meta)
    report = dict(reused=False, sha256=doc["sha256"], bytes=dest.stat().st_size, **summary,
                  inputSeconds=acquired-start, decodeSeconds=decoded-acquired, indexSeconds=time.perf_counter()-decoded,
                  seconds=time.perf_counter()-start, cpuSeconds=time.process_time()-cpu, rawBytesRetained=0,
                  projectionBytes=sum(p.stat().st_size for p in paths))
    publish(root/"apparel-build.json", report)
    publish(root/"apparel.json", doc)
    return report


if __name__ == "__main__":
    require(sys.argv[1:] in ([], ["--fetch"]), "Choose --fetch for the optional public source")
    print(json.dumps(build(fetch=sys.argv[1:] == ["--fetch"]), indent=2))
