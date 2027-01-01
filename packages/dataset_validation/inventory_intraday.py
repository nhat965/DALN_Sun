"""Validated, indexed public balances. A repeated publication is not a new source observation."""
from __future__ import annotations

from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3
import sys
import tempfile
import time

from packages.dataset_manifest import inventory_nhi as feed
from packages.dataset_manifest.inventory import daily_root, guard, require, reserve, sha, study_root
from .inventory_index import checked_artifact, install_database, publish

NAME = "tw-nhi"


def contract():
    src = feed.source()
    return dict(schema=src["schema"], dataset=NAME, revision=src["revision"], manifest=feed.PIN,
                protocol=feed.PROTOCOL_PIN, adapter=sha(Path(feed.__file__)),
                transformation=sha(Path(__file__)), configuration=src["configuration"])


def records(spec):
    meta = spec["projection"]
    path = daily_root()/meta["name"]
    feed.check(path, meta)
    seen = set()
    with path.open(encoding="ascii", newline="") as inp:
        for i, text in enumerate(inp, 1):
            fields = text.rstrip("\n").split(",")
            require(len(fields) == 4 and re.fullmatch("TW-[A-F0-9]{14}", fields[0]) and fields[0] not in seen and
                    fields[1] == str(i) and all(re.fullmatch("[0-9]{1,7}", n) for n in fields[2:]), "Invalid projection")
            seen.add(fields[0])
            yield fields[0], i, int(fields[2]), int(fields[3])
    require(len(seen) == spec["rows"], "Unexpected balance count")


def populate(db, expected, files):
    db.executescript("""
        PRAGMA max_page_count=48000;
        PRAGMA temp_store=MEMORY;
        CREATE TABLE observations(frame INTEGER, store TEXT, line INTEGER NOT NULL, regular INTEGER NOT NULL,
          small INTEGER NOT NULL, PRIMARY KEY(frame,store)) STRICT, WITHOUT ROWID;
        CREATE TABLE roster(day TEXT,store TEXT,first INTEGER NOT NULL, PRIMARY KEY(day,store)) STRICT, WITHOUT ROWID;
        CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
    """)
    first_seen, timestamps = {}, {}
    total = unique = 0
    for i, f in enumerate(files):
        guard()
        date = f["published"][:10]
        total += f["rows"]
        prior = timestamps.setdefault(f["instant"], i)
        require(f["frame"] == prior, "Invalid shared source instant")
        if i != prior:
            require(files[prior]["sha256"] == f["sha256"] and files[prior]["projection"]["sha256"] ==
                    f["projection"]["sha256"] and f["rows"] == files[prior]["rows"], "Conflicting simultaneous revisions")
            continue
        values = list(records(f))
        db.executemany("INSERT INTO observations VALUES(?,?,?,?,?)", ((i, *row) for row in values))
        unique += len(values)
        for store, *_ in values:
            first_seen.setdefault((date, store), i)
    db.executemany("INSERT INTO roster VALUES(?,?,?)", ((*pair, when) for pair, when in sorted(first_seen.items())))
    stores = db.execute("SELECT count(DISTINCT store) FROM roster").fetchone()[0]
    require(unique == db.execute("SELECT count(*) FROM observations").fetchone()[0], "Inflated observation count")
    meta = dict(contract=expected, summary=dict(files=len(files), frames=len(timestamps), stores=stores, products=2,
                publicationRows=total, sourceRows=unique, observations=unique*2, facilityDays=len(first_seen),
                first=files[0]["published"], last=files[-1]["published"]))
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Invalid NHI index")
    return meta


def build():
    start, cpu = time.perf_counter(), time.process_time()
    expected, root = contract(), study_root()
    validated = feed.prepare(False)
    try:
        doc, _ = checked_artifact(root, NAME, {"contract": expected})
        return dict(reused=True, verified=validated, sha256=doc["sha256"])
    except (ValueError, OSError, TypeError, KeyError, sqlite3.Error, RecursionError):
        reserve(feed.plan()["limits"]["indexPeak"])
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
        staged = Path(tmp.name)
    src = feed.source()
    frames = {f["frame"]: f for f in src["files"]}
    with closing(sqlite3.connect(staged)) as db:
        meta = populate(db, expected, [{**frames[p["frame"]], "published": p["published"]}
                                      for p in src["publications"]])
    doc, path = install_database(staged, NAME, meta)
    stats = dict(sha256=doc["sha256"], bytes=path.stat().st_size, summary=doc["summary"], validation=validated,
                 wallSeconds=time.perf_counter()-start, cpuSeconds=time.process_time()-cpu)
    publish(root/(NAME+"-build.json"), stats)
    publish(root/(NAME+".json"), doc)
    return stats


if __name__ == "__main__":
    match sys.argv[1:]:
        case ["prepare"]:
            out = feed.prepare(True)
        case ["build"]:
            out = build()
        case ["study"]:
            from .inventory_intraday_study import study
            out = study()
        case _:
            raise SystemExit("Use prepare, build or study")
    print(json.dumps(out, indent=2))
