"""Optional bounded index of the daily due queue. The original ledger is read-only."""
from __future__ import annotations

import base64
from contextlib import closing
import datetime as dt
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time

from packages.dataset_manifest.freshretail import REPO, require
from packages.dataset_manifest.inventory import guard, reserve, study_root
from .inventory_index import checked_artifact, contract, install_database, publish

RUN = ["node", "scripts/build_inventory_queue.mjs"]


def materialize(db, dataset, expected, src):
    db.executescript("""
    PRAGMA max_page_count=52000;
    CREATE TABLE frames(store TEXT, day TEXT, payload BLOB NOT NULL, PRIMARY KEY(store,day)) STRICT, WITHOUT ROWID;
    CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
    """)
    with closing(sqlite3.connect(src.as_uri()+"?mode=ro&immutable=1", uri=True)) as original:
        original.execute("PRAGMA trusted_schema=OFF")
        stores = original.execute("SELECT store,min(first) FROM catalog GROUP BY store ORDER BY store").fetchall()
        count, = original.execute("SELECT sum(julianday(?)-julianday(first)+1) FROM catalog",
                                  (expected["summary"]["last"],)).fetchone()
    require(len(stores) == expected["summary"]["stores"], "Store coverage")
    last = dt.date.fromisoformat(expected["summary"]["last"])
    n = 0
    with subprocess.Popen([*RUN, dataset, "build"], cwd=REPO, stdout=subprocess.PIPE) as job:
        try:
            require(json.loads(job.stdout.readline(16384)) == expected, "Source changed")
            for store, first in stores:
                size = (last-dt.date.fromisoformat(first)).days + 1
                require(1 <= size <= 1100, "Calendar bounds")
                for i in range(size):
                    guard()
                    key, day, payload = job.stdout.readline(1_500_000).strip().split(b" ")
                    require(key == store.encode() and day == (last-dt.timedelta(days=i)).isoformat().encode(),
                            "Unexpected store or day order")
                    db.execute("INSERT INTO frames VALUES(?,?,?)", (store, day.decode(),
                                                                   base64.b64decode(payload, validate=True)))
                    n += 1
            timing = json.loads(job.stdout.readline(2048))
            require(not job.stdout.read(1) and job.wait(timeout=60) == 0 and timing["days"] == n,
                    "Incomplete due-work stream")
        except BaseException:
            if job.poll() is None:
                job.terminate()
            raise
    require(timing["tasks"] <= count and n == db.execute("SELECT count(*) FROM frames").fetchone()[0],
            "Due queue cardinality")
    meta = dict(contract=expected, days=n, productDays=int(count), due=timing["tasks"])
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity")
    return meta, timing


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
        reserve(450_000_000)
        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
            staged = Path(tmp.name)
        with closing(sqlite3.connect(staged)) as db:
            meta, timing = materialize(db, dataset, expected, src)
        doc, path = install_database(staged, name, meta)
        elapsed = time.perf_counter()-started
        publish(root / (name+"-build.json"), dict(sha256=doc["sha256"], node=timing, wallSeconds=elapsed))
        publish(root / (name+".json"), doc)
        reused = False
    return dict(dataset=dataset, reused=reused, bytes=path.stat().st_size, sha256=doc["sha256"],
                days=doc["days"], due=doc["due"], productDays=doc["productDays"],
                source=source["sha256"], wallSeconds=time.perf_counter()-started)


if __name__ == "__main__":
    for panel in ("set-c", "set-d"):
        print(json.dumps(build(panel)), flush=True)
