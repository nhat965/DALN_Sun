"""Undated replenishment terms stay outside the Bhagwati sales ledger."""
from __future__ import annotations

from contextlib import closing
import datetime as dt
import json
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import time
from xml.etree import ElementTree
import zipfile

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import _download_fixed, check, daily_root, guard, reserve, study_root
from packages.dataset_manifest.inventory_output import require_measurement
from .inventory_index import SQL, TRANSFORM, catalog, checked_artifact, install_database, key, publish

MANIFEST = REPO / "configs/research/inventory-bhagwati-v1.json"
PIN = "0c46f0964114bbfb0cf16e3b8d13d836a3af3842373f6403bf6f4dfb88540f32"
require(sha(MANIFEST) == PIN, "Supply schedule registration changed")
PLAN = json.loads(MANIFEST.read_bytes())
SOURCE, FILE, INFO = PLAN["id"], PLAN["file"], PLAN["coverage"]
HEADERS = (
    ("BU", "SKU", "Brand", "Model", "Avg Price"),
    ("SKU", "Bhagwati Store - No. of Units Received Every Time the stock comes", "Stock Received after how many days"),
    ("Date", "SKU ", "Volume"),
)


def contract():
    return dict(dataset=SOURCE, revision=PLAN["revision"], schema="inventory.index.1", adapter="grocery.1",
                files={FILE["name"]: FILE["sha256"]}, manifest=PIN, configuration=PLAN["configuration"],
                transformation=sha(Path(__file__)), tables=TRANSFORM)


def verified(fetch=False):
    path = daily_root()/FILE["name"]
    require(not path.is_symlink() and not path.is_junction(), "Linked grocery workbook")
    missing = not path.exists()
    if fetch and missing:
        _download_fixed(path, FILE, FILE["url"])
    check(path, FILE)
    return path, missing


def xml(archive, name):
    payload = archive.read(name)
    require(b"<!" not in payload and b"\0" not in payload, "Unexpected XML declaration or encoding")
    return ElementTree.fromstring(payload)


def sheets(path):
    # Pin the entire workbook before opening even a single member. Only read literal cells.
    check(path, FILE)
    with zipfile.ZipFile(path) as archive:
        files = archive.infolist()
        require(len(files) == len(set(archive.namelist())) <= 24 and
                sum(f.file_size for f in files) <= FILE["archiveLimit"] and
                all(not f.flag_bits & 1 and f.compress_type in (0, 8) for f in files), "Unexpected workbook size")
        book = xml(archive, "xl/workbook.xml")
        require(book.find("{*}workbookPr").get("date1904", "0") == "0" and
                [s.get("name") for s in book.iterfind(".//{*}sheet")] == ["Master Data", "Opening Stock", "Sales Data"],
                "Unknown workbook clock or sheet")
        shared = ["".join(s.itertext()) for s in xml(archive, "xl/sharedStrings.xml")]
        result = []
        for index, (columns, size) in enumerate(zip(HEADERS, (24, 24, FILE["rows"]), strict=True), 1):
            table = xml(archive, f"xl/worksheets/sheet{index}.xml")
            rows = []
            for number, row in enumerate(table.iterfind(".//{*}row"), 1):
                require(row.get("r") == str(number) and len(row) == len(columns), "Missing or duplicate cell")
                values = []
                for col, cell in enumerate(row):
                    raw, kind = cell.findtext("{*}v"), cell.get("t", "n")
                    require(cell.get("r") == f"{chr(65+col)}{number}" and cell.find("{*}f") is None and
                            raw and kind in ("n", "s"), "Unsupported formula or value")
                    if kind == "s":
                        require(raw.isdecimal() and int(raw) < len(shared), "Unknown text")
                        raw = shared[int(raw)]
                    values.append(raw)
                rows.append(tuple(values))
            require(len(rows) == 1 + size and rows[0] == columns, "Supply sheet changed")
            result.append(rows[1:])
    return result


def units(raw, lo=0, hi=10000):
    require(re.fullmatch("[0-9]{1,5}", raw) and lo <= int(raw) <= hi, "Unknown selling units")
    return int(raw)


def normalize(master, profile, daily):
    require(len(master) == len(profile) == INFO["products"] and len(daily) == FILE["rows"], "Incomplete inputs")
    categories = {key(s): key(group) for group, s, *_ in master}
    require(len(categories) == INFO["products"], "Duplicate master SKU")
    terms, rows, seen = {}, [], set()
    for line, (sku, batch, period) in enumerate(profile, 2):
        require(sku in categories and sku not in terms, "Conflicting supply profile")
        terms[sku] = (sku, line, units(batch, 1), units(period, 1, 28))
    for line, (serial, sku, volume) in enumerate(daily, 2):
        day = (dt.date(1899, 12, 30) + dt.timedelta(days=units(serial, 40000, 50000))).isoformat()
        require(sku in categories and INFO["first"] <= day <= INFO["last"] and
                (sku, day) not in seen, "Duplicate or invalid grocery sales key")
        seen.add((sku, day))
        rows.append((PLAN["configuration"]["store"], sku, "-", day, line, categories[sku], units(volume),
                     None, None, None, None, None))
    require(len(seen) == INFO["days"]*len(categories) and terms.keys() == categories.keys(), "Incomplete history")
    return rows, list(terms.values())


def build_report(root, doc, size):
    return require_measurement(root / "bhagwati-build.json", {
        "sha256": doc["sha256"], "bytes": size, **doc["summary"], "sales": FILE["rows"],
        "salesZero": doc["salesZero"], "profiles": INFO["products"],
        "balances": 0, "receipts": 0, "rejects": 0, "duplicateKeys": 0,
    }, ("validationSeconds", "decodeSeconds", "normalizeSeconds", "indexSeconds", "cpuSeconds",
        "wallSeconds"), nested=True)


def build():
    start, cpu = time.perf_counter(), time.process_time()
    path, _ = verified()
    expected, root = contract(), study_root()
    remeasured = False
    try:
        doc, index = checked_artifact(root, SOURCE, {"contract": expected})
        remeasured = True
        build_report(root, doc, index.stat().st_size)
        return dict(reused=True, sha256=doc["sha256"], bytes=index.stat().st_size)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        reserve(8_000_000)
    guard()
    read = time.perf_counter()
    data = sheets(path)
    decoded = time.perf_counter()
    rows, terms = normalize(*data)
    normalized = time.perf_counter()
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as temp:
        tmp = Path(temp.name)
    with closing(sqlite3.connect(tmp)) as db:
        db.executescript("PRAGMA temp_store=MEMORY; PRAGMA max_page_count=800;" + SQL +
                         "CREATE TABLE terms(sku TEXT PRIMARY KEY,line INTEGER,batch INTEGER,period INTEGER) STRICT;")
        db.executemany("INSERT INTO activity VALUES(?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        db.executemany("INSERT INTO terms VALUES(?,?,?,?)", terms)
        summary = catalog(db, SOURCE)
        require(summary == {k: INFO[k] for k in ("first", "last", "stores", "products")} | {"pairs": 24},
                "Grocery coverage changed")
        meta = dict(contract=expected, summary=summary, salesZero=sum(r[6] == 0 for r in rows))
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid sales index")
    check(path, FILE)
    require(contract() == expected, "Transformation changed")
    doc, dest = install_database(tmp, SOURCE, meta)
    timing = dict(remeasured=remeasured, validationSeconds=read-start, decodeSeconds=decoded-read,
                  normalizeSeconds=normalized-decoded, indexSeconds=time.perf_counter()-normalized, cpuSeconds=time.process_time()-cpu,
                  wallSeconds=time.perf_counter()-start)
    result = dict(reused=False, sha256=doc["sha256"], bytes=dest.stat().st_size, **summary, timing=timing,
                  sales=len(rows), profiles=len(terms), salesZero=doc["salesZero"],
                  balances=0, receipts=0, rejects=0, duplicateKeys=0)
    # Commit the pointer last. A subsequent run also repairs interrupted earlier versions.
    publish(root/"bhagwati-build.json", result)
    publish(root/(SOURCE+".json"), doc)
    return result


if __name__ == "__main__":
    if sys.argv[1:] == ["prepare"]:
        t = time.perf_counter()
        path, downloaded = verified(True)
        print(json.dumps(dict(bytes=path.stat().st_size, sha256=sha(path), downloaded=downloaded,
                              seconds=time.perf_counter()-t)))
    else:
        require(sys.argv[1:] == ["build"], "Choose prepare or build")
        print(json.dumps(build(), indent=2))
