"""Precompute the inspection queue. Workers read only. One writer commits complete stores."""
from __future__ import annotations

import base64
from contextlib import closing
import datetime as dt
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, digest, require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from .inventory_index import checked_artifact, contract, install_database, publish

RUN = ["node", "scripts/build_inventory_queue.mjs"]
RESUME = "inventory.due-work.resume.1"
SCHEMA = """
CREATE TABLE frames(store TEXT, day TEXT, payload BLOB NOT NULL, PRIMARY KEY(store,day)) STRICT, WITHOUT ROWID;
CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
"""


def plan(src, expected):
    with closing(sqlite3.connect(src.as_uri()+"?mode=ro&immutable=1", uri=True)) as source:
        source.execute("PRAGMA trusted_schema=OFF")
        stores = source.execute("SELECT store,min(first),count(*) FROM catalog GROUP BY store ORDER BY store").fetchall()
        count, = source.execute("SELECT sum(julianday(?)-julianday(first)+1) FROM catalog",
                                (expected["summary"]["last"],)).fetchone()
    require(len(stores) == expected["summary"]["stores"], "Store coverage")
    last = dt.date.fromisoformat(expected["summary"]["last"])
    rows = [(store, first, products, (last-dt.date.fromisoformat(first)).days+1) for store, first, products in stores]
    require(all(1 <= days <= 1100 for _, _, _, days in rows), "Calendar bounds")
    return rows, last, int(count)


def remember(marker, stage, expected, completed, days, tasks):
    # A progress marker is separate from the read API's immutable queue marker.
    data = dict(schema=RESUME, contract=digest(expected), part=stage.name, sha256=sha(stage),
                completed=completed, days=days, tasks=tasks)
    publish(marker, {**data, "checksum": digest(data)})


def resume(marker, expected, stores, last):
    """Only a privately owned, intact, closed transaction may be resumed.

    A power loss between a commit and the pointer update leaves an unmatched file.
    Preserve it for inspection and start a fresh build in that case.
    """
    if not marker.exists():
        return None
    try:
        require(not marker.is_symlink() and not marker.is_junction() and marker.is_file()
                and marker.stat().st_size <= 4096, "Unsafe progress pointer")
        doc = json.loads(marker.read_bytes())
        require(isinstance(doc, dict), "Malformed progress")
        signature = doc.pop("checksum", None)
        require(signature == digest(doc) and doc["schema"] == RESUME and
                doc["contract"] == digest(expected), "Changed checkpoint")
        prefix = "queue-" + expected["dataset"] + "-"
        require(re.fullmatch(re.escape(prefix) + r"[a-z0-9_]{8}\.part", doc["part"]), "Unexpected staging name")
        stage = marker.parent / doc["part"]
        require(not stage.is_symlink() and not stage.is_junction() and stage.is_file()
                and stage.stat().st_nlink == 1 and stage.stat().st_size <= 220_000_000
                and all(not Path(str(stage)+s).exists() and not Path(str(stage)+s).is_symlink()
                        for s in ("-journal", "-wal", "-shm"))
                and sha(stage) == doc["sha256"], "Interrupted or changed stage")
        offset, days, tasks = doc["completed"], doc["days"], doc["tasks"]
        require(all(type(v) is int for v in (offset, days, tasks)) and 0 < offset <= len(stores)
                and days == sum(r[3] for r in stores[:offset])
                and 0 <= tasks <= sum(r[2]*r[3] for r in stores[:offset]), "Unexpected progress")
        with closing(sqlite3.connect(stage.as_uri()+"?mode=ro&immutable=1", uri=True)) as db:
            db.execute("PRAGMA trusted_schema=OFF")
            require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)]
                    and db.execute("SELECT name,type FROM sqlite_schema ORDER BY name").fetchall()
                    == [("frames", "table"), ("metadata", "table")]
                    and not db.execute("SELECT 1 FROM metadata").fetchone(), "Invalid queue stage")
            rows = db.execute("SELECT store,min(day),max(day),count(*) FROM frames GROUP BY store ORDER BY store")
            require(rows.fetchall() == [(k, d, last.isoformat(), n) for k, d, _, n in stores[:offset]],
                    "Unexpected committed stores")
        return stage, offset, days, tasks
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        return None


def materialize(folder, expected, src):
    dataset = expected["dataset"]
    stores, last, count = plan(src, expected)
    marker = folder / ("queue-" + dataset + "-progress.json")
    checkpoint = resume(marker, expected, stores, last)
    if checkpoint:
        stage, offset, days, tasks = checkpoint
    else:
        with tempfile.NamedTemporaryFile(dir=folder, prefix="queue-"+dataset+"-", suffix=".part", delete=False) as tmp:
            stage = Path(tmp.name)
        offset = days = tasks = 0
    prior_days, prior_tasks = days, tasks
    with closing(sqlite3.connect(stage.as_uri()+"?mode=rw", uri=True)) as db:
        db.executescript("PRAGMA trusted_schema=OFF; PRAGMA max_page_count=52000;")
        if not checkpoint:
            db.executescript(SCHEMA)
        with subprocess.Popen([*RUN, dataset, "build", str(offset)], cwd=REPO, stdout=subprocess.PIPE) as job:
            try:
                require(json.loads(job.stdout.readline(16_384)) == expected, "Source changed")
                for ordinal, (store, _, products, size) in enumerate(stores[offset:], offset+1):
                    with db:
                        for i in range(size):
                            guard()
                            key, day, payload = job.stdout.readline(1_500_000).strip().split(b" ")
                            require(key == store.encode() and day == (last-dt.timedelta(days=i)).isoformat().encode(),
                                    "Unexpected store or day order")
                            blob = base64.b64decode(payload, validate=True)
                            require(0 < len(blob) <= 1_000_000, "Unexpected frame size")
                            db.execute("INSERT INTO frames VALUES(?,?,?)", (store, day.decode(), blob))
                        summary = json.loads(job.stdout.readline(2048))
                        require(summary["store"] == store and summary["products"] == products
                                and summary["days"] == size and type(summary["tasks"]) is int
                                and 0 <= summary["tasks"] <= size*products, "Incorrect store totals")
                    days += size
                    tasks += summary["tasks"]
                    remember(marker, stage, expected, ordinal, days, tasks)
                timing = json.loads(job.stdout.readline(2048))
                require(not job.stdout.read(1) and job.wait(timeout=60) == 0 and timing["offset"] == offset and
                        timing["days"] == days-prior_days and timing["tasks"] == tasks-prior_tasks,
                        "Incomplete due-work stream")
            except BaseException:
                if job.poll() is None:
                    job.terminate()
                raise
        require(tasks <= count and days == db.execute("SELECT count(*) FROM frames").fetchone()[0],
                "Due queue cardinality")
        meta = dict(contract=expected, days=days, productDays=count, due=tasks)
        db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
        db.commit()
        require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity")
    timing.update(days=days, tasks=tasks, resumedDays=prior_days, resumedTasks=prior_tasks)
    return stage, meta, timing


def build(dataset):
    started = time.perf_counter()
    require(dataset in {"set-c", "set-d"}, "Unsupported queue")
    name, root = "queue-" + dataset, study_root()
    source, src = checked_artifact(root, dataset, {"contract": contract(dataset)})
    expected = json.loads(subprocess.check_output([*RUN, dataset, "contract"], cwd=REPO, timeout=60))
    require(expected["source"] == source["sha256"] and expected["summary"] == source["summary"],
            "Incompatible source")
    try:
        doc, path = checked_artifact(root, name, {"contract": expected})
        reused = True
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        reserve(450_000_000)  # Includes the bounded SQLite rollback journal.
        stage, meta, timing = materialize(root, expected, src)
        current, _ = checked_artifact(root, dataset, {"contract": contract(dataset)})
        require(current == source, "Source changed during projection")
        doc, path = install_database(stage, name, meta)
        elapsed = time.perf_counter()-started
        publish(root / (name+"-build.json"), dict(sha256=doc["sha256"], node=timing, wallSeconds=elapsed))
        publish(root / (name+".json"), doc)
        publish(root / (name+"-progress.json"), dict(completedIndex=doc["sha256"]))
        reused = False
    return dict(dataset=dataset, reused=reused, bytes=path.stat().st_size, sha256=doc["sha256"],
                days=doc["days"], due=doc["due"], productDays=doc["productDays"],
                source=source["sha256"], wallSeconds=time.perf_counter()-started)


if __name__ == "__main__":
    for panel in ("set-c", "set-d"):
        print(json.dumps(build(panel)), flush=True)
