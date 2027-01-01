"""Publish a compact optional weekly listing from the existing JavaScript reducer."""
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

RUN = ["node", "scripts/build_inventory_view.mjs"]
NAME = "view-test-shop"


def materialize(db, expected):
    db.executescript("""
    PRAGMA max_page_count=29000;
    CREATE TABLE views(day TEXT PRIMARY KEY, payload BLOB NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE metadata(doc TEXT NOT NULL) STRICT;
    """)
    meta = {"contract": expected}
    start = dt.date.fromisoformat(expected["summary"]["first"])
    last = dt.date.fromisoformat(expected["summary"]["last"])
    size = (last-start).days//7 + 1
    require(size == 143, "Unknown weekly calendar")
    with subprocess.Popen([*RUN, "build"], cwd=REPO, stdout=subprocess.PIPE) as job:
        try:
            require(json.loads(job.stdout.readline(16384)) == expected, "Source changed")
            for i in range(size):
                guard()
                day, payload = job.stdout.readline(3_000_000).strip().split(b" ")
                require(day == (start+dt.timedelta(weeks=i)).isoformat().encode(), "Unexpected view order")
                db.execute("INSERT INTO views VALUES(?,?)", (day.decode(), base64.b64decode(payload, validate=True)))
            require(not job.stdout.read(1) and job.wait(timeout=60) == 0, "Incomplete weekly materialization")
        except BaseException:
            if job.poll() is None:
                job.terminate()
            raise
    db.execute("INSERT INTO metadata VALUES(?)", (json.dumps(meta, separators=(",", ":")),))
    db.commit()
    require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "SQLite integrity")
    return meta


def run():
    started = time.perf_counter()
    root = study_root()
    source, _ = checked_artifact(root, "test-shop", {"contract": contract("test-shop")})
    expected = json.loads(subprocess.check_output([*RUN, "contract"], cwd=REPO, timeout=60))
    require(expected["source"] == source["sha256"] and expected["summary"] == source["summary"],
            "Incompatible source")
    try:
        doc, path = checked_artifact(root, NAME, {"contract": expected})
        reused = True
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, RecursionError):
        reserve(260_000_000)
        with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as tmp:
            staged = Path(tmp.name)
        with closing(sqlite3.connect(staged)) as db:
            meta = materialize(db, expected)
        doc, path = install_database(staged, NAME, meta)
        publish(root / (NAME+".json"), doc)
        reused = False
    return dict(reused=reused, bytes=path.stat().st_size, sha256=doc["sha256"],
                source=source["sha256"], wallSeconds=time.perf_counter()-started)


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
