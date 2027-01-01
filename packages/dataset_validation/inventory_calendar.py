"""Retrospective stock measurement diagnostics. No conversion or correction to the ledger."""
from __future__ import annotations

from calendar import monthrange
from collections import Counter, defaultdict
from contextlib import closing
import datetime as dt
from functools import lru_cache
import json
from pathlib import Path
import sqlite3
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, require, sha
from packages.dataset_manifest.inventory import REVISION, guard, reserve, study_root
from . import inventory_alignment as peers
from .inventory_index import checked_artifact, contract, install_database, publish

PROTOCOL = REPO / "configs/research/inventory-calendar-check-v1.json"
PIN = "178301e9104b46c64dcf5e77de6beee3985a1deafb3ef8755eb4222b455c2377"
PLAN = json.loads(PROTOCOL.read_bytes())
NAMES = ("oneToOne", "sunday", "saturday", "monday", "monthEnd")
NON_SELLING = """
SELECT a.day, a.store, p.stock, a.stock
FROM activity a JOIN activity p ON a.store=p.store AND a.sku=p.sku AND a.channel=p.channel
    AND p.day=date(a.day, '-1 day')
WHERE a.units=0 AND a.returnFlag IN (-1,0) AND a.stock IS NOT NULL AND p.stock IS NOT NULL
ORDER BY a.day,a.store,a.sku
"""


def last_day(year, month, weekday):
    end = dt.date(year, month, monthrange(year, month)[1])
    if weekday is None:
        return end
    return end - dt.timedelta(days=(end.weekday() - weekday) % 7)


def distance(date, weekday):
    target = last_day(date.year, date.month, weekday)
    if date >= target:
        target = last_day(date.year + int(date.month == 12), date.month % 12 + 1, weekday)
    return (target - date).days


@lru_cache(maxsize=1024)
def closing_day(day):
    # Strictly later: the boundary itself starts a new hypothetical cycle.
    d = dt.date.fromisoformat(day)
    lengths = (1, *(distance(d, name) for name in (6, 5, 0, None)))
    boundary = d == last_day(d.year, d.month, 6)
    group = "lastSunday" if boundary else "otherSunday" if d.weekday() == 6 else "otherDay"
    return group, lengths


def increment(counts, sales, change, lengths, multiple):
    require(sales > 0, "Positive sales only")
    match = [change == k * sales for k in lengths]
    counts["eligible"] += 1
    counts["gained"] += match[1] and not match[0]
    counts["lost"] += match[0] and not match[1]
    counts["common"] += multiple is not None
    counts["peers"] += multiple is not None and change == multiple * sales
    for key, value in zip(NAMES, match, strict=True):
        counts[key] += value
        counts[key + "OnCommon"] += multiple is not None and value


def nonselling(counts, previous, current):
    counts["eligible"] += 1
    counts["changed"] += previous != current
    counts["increased"] += previous < current
    counts["decreased"] += previous > current
    counts["toZero"] += previous > 0 and current == 0
    counts["absoluteChange"] += abs(current - previous)
    counts["signedChange"] += current - previous


def calendar_cohorts(day, group, days):
    # A Sunday four weeks before the next boundary can itself be a boundary.
    # Relative cohorts may overlap lastSunday. Never add across cohorts.
    yield "all"
    yield "before2025" if day < "2025-01-01" else "since2025"
    yield group
    if group in ("lastSunday", "otherSunday") and days in (7, 14, 21, 28):
        yield f"{days // 7}WeeksBefore"


def sidecar(root, source, daily):
    key = "calendar-set-c"
    spec = dict(schema=PLAN["id"], protocol=PIN, source=source, revision=REVISION, transform=sha(Path(__file__)))
    records = [(day, store, int(closing_day(day)[0] == "lastSunday"), closing_day(day)[1][1], *numbers)
               for (day, store), numbers in sorted(daily.items())]
    meta = dict(contract=spec, rows=len(records))
    try:
        doc, path = checked_artifact(root, key, meta)
    except (OSError, ValueError, TypeError, KeyError, sqlite3.Error, RecursionError):
        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as temp:
            staged = Path(temp.name)
        with closing(sqlite3.connect(staged)) as db:
            db.executescript("""
                PRAGMA max_page_count=2000;
                CREATE TABLE days(day TEXT,store TEXT,boundary INTEGER,daysUntil INTEGER,
                  sold INTEGER,matches INTEGER,noSale INTEGER,changes INTEGER,
                  PRIMARY KEY(day,store)) STRICT, WITHOUT ROWID;
                CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
            """)
            db.executemany("INSERT INTO days VALUES(?,?,?,?,?,?,?,?)", records)
            db.execute("INSERT INTO metadata VALUES (?)", (json.dumps(meta, sort_keys=True),))
            db.commit()
            require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid diagnostic index")
        doc, path = install_database(staged, key, meta)
        publish(root / (key + ".json"), doc)
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
        require(db.execute("SELECT * FROM days ORDER BY day,store").fetchall() == records,
                "Stored date profiles differ from current input")
    return dict(**doc, bytes=path.stat().st_size)


def measure(root, dataset):
    source, path = checked_artifact(root, dataset, {"contract": contract(dataset)})
    peer_meta, peer_path = checked_artifact(root, "alignment-" + dataset,
                                            {"contract": peers.signature(dataset, source["sha256"])})
    sales = defaultdict(Counter)
    zero = defaultdict(Counter)
    by_store = defaultdict(Counter)
    daily = defaultdict(lambda: [0, 0, 0, 0])
    with closing(sqlite3.connect(path.as_uri()+"?mode=ro&immutable=1", uri=True)) as db, \
            closing(sqlite3.connect(peer_path.as_uri()+"?mode=ro&immutable=1", uri=True)) as aligned:
        db.executescript("PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY;")
        aligned.execute("PRAGMA trusted_schema=OFF")
        summary = json.loads(aligned.execute("SELECT payload FROM summary").fetchone()[0])["total"]
        # Both cursors have the same canonical order. A missing or duplicate key fails the run.
        previous = aligned.execute("SELECT channel,day,store,sku,multiple FROM checks ORDER BY channel,day,store,sku")
        query = peers.DAILY if dataset == "set-c" else peers.INTERVAL
        for pair, comparison in zip(db.execute(query), previous, strict=True):
            channel, day, store, sku, sold, opening, ending = pair
            require(pair[:4] == comparison[:4], "Daily comparison keys differ")
            group, lengths = closing_day(day)
            for cohort in calendar_cohorts(day, group, lengths[1]):
                increment(sales[cohort], sold, opening - ending, lengths, comparison[4])
            increment(by_store[store], sold, opening - ending, lengths, comparison[4])
            if dataset == "set-c":
                profile = daily[day, store]
                profile[0] += 1
                profile[1] += opening - ending == sold * lengths[1]
        for field, other in (("eligible", "eligible"), ("oneToOne", "oneToOne"),
                             ("peers", "sameDay"), ("common", "supported")):
            require(sales["all"][field] == summary[other], "Alignment population changed")
        if dataset == "set-c":
            for day, store, opening, ending in db.execute(NON_SELLING):
                group, lengths = closing_day(day)
                for cohort in calendar_cohorts(day, group, lengths[1]):
                    nonselling(zero[cohort], opening, ending)
                profile = daily[day, store]
                profile[2] += 1
                profile[3] += opening != ending
    require(sha(path) == source["sha256"] and sha(peer_path) == peer_meta["sha256"], "Source changed")
    profile = sidecar(root, source["sha256"], daily) if daily else None
    return dict(source=source["sha256"], peerIndex=peer_meta["sha256"], sales=sales,
                byStore={s: {k: r[k] for k in ("eligible", "oneToOne", "sunday", "common", "peers", "sundayOnCommon")}
                         for s, r in sorted(by_store.items())}, noSales=zero if daily else None, profile=profile)


def run():
    require(sha(PROTOCOL) == PIN and PLAN["inputs"]["revision"] == REVISION and
            PLAN["inputs"]["alignmentProtocol"] == peers.PIN, "Calendar protocol changed")
    root = study_root()
    reserve(14_000_000)
    result = dict(mode=PLAN["classification"], protocol=PIN, interpretation=PLAN["boundaries"], sources={},
                  cohorts="Overlapping subsets. Relative Sundays use the strictly next last Sunday. "
                          "OtherDay includes Saturdays. No-sales denominators require an explicit zero.",
                  implementations={p.relative_to(REPO).as_posix(): sha(p) for p in (Path(__file__), Path(peers.__file__))})
    for key in PLAN["inputs"]["series"]:
        guard()
        start = time.perf_counter()
        row = measure(root, key)
        result["sources"][key] = row
        print(key, round(time.perf_counter()-start, 3), "s", row["sales"]["all"], flush=True)
    publish(root / "calendar-check.json", result)


if __name__ == "__main__":
    run()
