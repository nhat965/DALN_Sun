"""Regional material flows. Preserve each source, period definition and discrepancy."""
from __future__ import annotations

from collections import Counter, defaultdict
from contextlib import closing
import csv
import datetime as dt
from decimal import Decimal
import json
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import time
from xml.etree import ElementTree as ET
import zipfile

from packages.dataset_manifest import inventory_commercial as source
from packages.dataset_manifest.inventory import guard, require, reserve, sha, study_root
from .inventory_index import checked_artifact, install_database, publish

COLUMNS = ["Crop Year", "Grain Week", "Week Ending Date", "worksheet", "metric",
           "period", "grain", "grade", "Region", "Ktonnes"]
FIELDS = ("Stocks", "Deliveries", "Shipments")
TITLES = ("Stocks at Primary Elevators", "Producer Deliveries to Primary Elevators",
          "Primary Elevator Shipments")
MONTHS = ("January February March April May June July August September October November December").split()
NOTE = "Note - Primary and process elevator handlings data will be updated in week 52."
SCHEMA = """
CREATE TABLE metadata(doc TEXT NOT NULL);
CREATE TABLE periods(
 week INTEGER PRIMARY KEY CHECK(week BETWEEN 1 AND 52), day TEXT NOT NULL UNIQUE,
 csv_day TEXT NOT NULL, start TEXT NOT NULL, stop TEXT NOT NULL, deferred INTEGER NOT NULL
);
CREATE TABLE quantities(
 region TEXT NOT NULL, grain TEXT NOT NULL, week INTEGER NOT NULL REFERENCES periods,
 metric TEXT NOT NULL, line INTEGER NOT NULL UNIQUE, tonnes INTEGER, cell TEXT NOT NULL, checked INTEGER,
 PRIMARY KEY(region,grain,week,metric)
) WITHOUT ROWID;
CREATE INDEX at_week ON quantities(week, region, grain);
"""


def contract(doc):
    return dict(schema="inventory.commercial.index.1", dataset=source.NAME, revision=doc["revision"],
                manifest=source.PIN, source=doc["file"]["sha256"], protocol=doc["protocol"],
                adapter=sha(Path(source.__file__)), transformation=sha(Path(__file__)),
                configuration=doc["configuration"])


def tonnes(text, workbook=False):
    """Discard only binary export noise below one gram, never a published fractional tonne."""
    if text in ("", None):
        return None
    require(re.fullmatch(r"[0-9]{1,7}(?:\.[0-9]{1,23})?", text), "Unexpected mass format")
    raw = Decimal(text) * 1000
    whole = raw.to_integral_value()
    require(abs(raw-whole) <= (Decimal("0.000001") if workbook else 0)
            and int(whole) % 100 == 0, "Outside declared mass grid")
    return int(whole)


def annual(path, doc):
    regions = {v: k for k, v in doc["regions"].items()}
    dates, values, counts = {}, {}, Counter()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        require(next(rows) == COLUMNS, "Unexpected column order")
        for row in rows:
            if not row:
                counts["blankRows"] += 1
                continue
            counts["rows"] += 1
            require(len(row) == len(COLUMNS), "Wrong column count")
            year, week, date, sheet, field, period, grain, grade, region, mass = row
            if sheet != "Primary":
                counts["otherWorksheets"] += 1
                continue
            if period == "Crop Year":
                counts["cumulative"] += 1
                counts["missingCumulative"] += int(not mass)
                continue
            if field == "Condo Storage":
                counts["separateStorage"] += 1
                continue
            require(year == "2024-2025" and period == "Current Week" and field in FIELDS and
                    grain in doc["grains"] and region in regions and not grade, "Unexpected primary stratum")
            w = int(week)
            day = dt.datetime.strptime(date, "%d/%m/%Y").date().isoformat()
            require(1 <= w <= 52 and dates.setdefault(w, day) == day, "Inconsistent week")
            key = w, regions[region], grain, field
            require(key not in values, "Ambiguous weekly entry")
            values[key] = (rows.line_num, tonnes(mass))
            counts["selected"] += 1
    require(all(counts[k] == doc["file"][k] for k in ("rows", "blankRows"))
            and counts["rows"] == sum(counts[k] for k in ("otherWorksheets", "cumulative", "separateStorage", "selected")),
            "Wrong source coverage")
    return dates, values, counts


def xml(book, part):
    data = book.read("xl/" + part)
    require(b"\0" not in data and b"<!DOCTYPE" not in data and b"<!ENTITY" not in data,
            "Unsupported workbook XML")
    return ET.fromstring(data)


def primary_sheet(path, spec, limits):
    # Resolve the named sheet, do not assume a constant physical position. Only
    # read cells and their stored values. No workbook engine, formulas or links.
    with zipfile.ZipFile(path) as book:
        source.check_members(book, spec, limits)
        strings = ["".join(el.itertext()) for el in xml(book, "sharedStrings.xml")]
        sheets = xml(book, "workbook.xml").find("{*}sheets")
        sheet, = [s for s in sheets if s.get("name") == "Primary"]
        rel = sheet.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
        member, = [v.get("Target") for v in xml(book, "_rels/workbook.xml.rels") if v.get("Id") == rel]
        require(re.fullmatch(r"worksheets/sheet\d{1,2}\.xml", member), "Unexpected workbook relation")
        table = xml(book, member).find("{*}sheetData")
    cells = {}
    for row in table:
        for c in row.findall("{*}c"):
            ref, value = c.get("r"), c.findtext("{*}v")
            if value is None:
                continue
            require(ref not in cells and c.get("t") in (None, "n", "s"), "Unexpected cell")
            cells[ref] = strings[int(value)] if c.get("t") == "s" else value
    return cells


def english_day(label):
    month, day, year = label.replace(",", "").split()
    return dt.date(int(year), MONTHS.index(month)+1, int(day)).isoformat()


def weekly(path, spec, doc, plan):
    cells = primary_sheet(path, spec, plan["archiveCheck"])
    require("(in 000's of tonnes)" in cells.values(), "Unconfirmed worksheet units")
    w = spec["week"]
    deferred = cells.get("A1") == NOTE
    require(deferred == (w == plan["calendarSensitivity"]["deferred"]), "Review reporting notes")
    regions = {v: k for k, v in doc["regions"].items()}
    dates, values = set(), {}
    for field, heading, offset in zip(FIELDS, TITLES, (3, 4, 3), strict=True):
        label = f"{heading} - Week {w}"
        (key, value), = [(k, v) for k, v in cells.items() if v == label or v.startswith(label+", ")]
        if field != "Stocks":
            start, stop = value[len(label)+2:].split(" - ")
            dates.add((english_day(start), english_day(stop)))
        first = int(key[1:])+offset
        names = [cells[col+str(first-1)] for col in "BCDE"]
        require(key.startswith("A") and set(names) == regions.keys(), "Unknown sheet header")
        for i in range(first, first+len(doc["grains"])):
            name = cells["A"+str(i)]
            grain = doc["workbookAliases"].get(name, name)
            require(grain in doc["grains"], "Unknown product heading")
            for col, region in zip("BCDE", names, strict=True):
                key = w, regions[region], grain, field
                ref = col+str(i)
                require(key not in values, "Repeated cross-check cell")
                values[key] = ref, tonnes(cells.get(ref), workbook=True)
    require(len(dates) == 1, "Mismatched inbound and outbound intervals")
    return dates.pop(), deferred, values


def populate(db, doc, plan, paths):
    clock = time.perf_counter()
    dates, rows, coverage = annual(paths[doc["file"]["name"]], doc)
    parsed = time.perf_counter()
    db.executescript("PRAGMA foreign_keys=ON;" + SCHEMA)
    pairs, crossed, metrics = Counter(), [], defaultdict(Counter)
    last = None
    with db:
        for spec in doc["weeks"]:
            guard()
            w, day = spec["week"], spec["ending"]
            (start, stop), deferred, cells = weekly(paths[spec["name"]], spec, doc, plan)
            if dates[w] != day or stop != day or deferred or (last and start != last):
                crossed.append(dict(week=w, archive=day, csv=dates[w], start=start, end=stop, deferred=deferred))
            last = (dt.date.fromisoformat(day)+dt.timedelta(days=1)).isoformat()
            db.execute("INSERT INTO periods VALUES (?,?,?,?,?,?)", (w, day, dates[w], start, stop, int(deferred)))
            for key in sorted(cells):
                _, region, grain, field = key
                require(key in rows, "Missing public column")
                line, value = rows.pop(key)
                cell, compare = cells[key]
                result = "missing" if value is None or compare is None else "equal" if value == compare else "conflict"
                pairs[result] += 1
                metrics[field][result] += 1
                db.execute("INSERT INTO quantities VALUES (?,?,?,?,?,?,?,?)",
                           (region, grain, w, field, line, value, cell, compare))
        require(not rows and len(dates) == 52 and len(doc["regions"])*len(doc["grains"])*52*3 == sum(pairs.values()),
                "Incomplete alignment")
        n, = db.execute("SELECT count(*) FROM quantities").fetchone()
        require(n == sum(pairs.values()) and not db.execute("PRAGMA foreign_key_check").fetchall(), "Changed cardinality")
        summary = dict(rows=dict(coverage), weeks=52, regions=len(doc["regions"]), commodities=len(doc["grains"]),
                       matchedCells=n, byMetric=dict(metrics), comparison=dict(pairs), calendar=crossed)
        metadata = dict(contract=contract(doc), summary=summary)
        db.execute("INSERT INTO metadata VALUES (?)", (json.dumps(metadata, allow_nan=False),))
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity failed")
    return metadata, dict(csv=parsed-clock, archiveAndIndex=time.perf_counter()-parsed)


def build():
    import psutil
    start, cpu = time.perf_counter(), time.process_time()
    doc, plan, paths, _ = source.inputs()
    verified = time.perf_counter()
    root = study_root()
    expected = contract(doc)
    marker = root/(source.NAME+".json")
    require(not marker.is_symlink() and not marker.is_junction(), "Linked marker")
    if marker.exists():
        try:
            meta, dest = checked_artifact(root, source.NAME, {"contract": expected})
            return dict(reused=True, sha256=meta["sha256"], bytes=dest.stat().st_size,
                        seconds=time.perf_counter()-start, summary=meta["summary"])
        except (OSError, ValueError, TypeError, sqlite3.Error, RecursionError):
            pass  # Keep the original partition, including interrupted or corrupted artifacts.
    reserve(8_000_000)
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        path = Path(tmp.name)
    with closing(sqlite3.connect(path)) as db:
        meta, timings = populate(db, doc, plan, paths)
    output, dest = install_database(path, source.NAME, meta)
    publish(marker, output)
    rss = psutil.Process().memory_info()
    result = dict(reused=False, sha256=output["sha256"], bytes=dest.stat().st_size, validation=verified-start,
                  timings=timings, seconds=time.perf_counter()-start, cpuSeconds=time.process_time()-cpu,
                  peakRss=getattr(rss, "peak_wset", None), summary=meta["summary"])
    publish(root/"cgc-primary-build.json", result)
    return result


if __name__ == "__main__":
    require(len(sys.argv) == 2 and sys.argv[1] in ("prepare", "build"), "Use prepare or build")
    print(json.dumps(source.prepare() if sys.argv[1] == "prepare" else build(), indent=2))
