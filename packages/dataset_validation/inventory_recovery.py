"""Failure injection only in new, isolated directories. Never alter a live partition or raw input."""
from __future__ import annotations

from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import time
from unittest.mock import patch

from .inventory_index import checked_artifact, contract, partition, publish
from packages.dataset_manifest.inventory import inputs, require, reserve, sha, study_root


def table_digests(path):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
        result = {}
        for name, key in (("catalog", "store,sku,channel"), ("activity", "store,sku,channel,day,line")):
            h = hashlib.sha256()
            rows = 0
            for row in db.execute(f"SELECT * FROM {name} ORDER BY {key}"):
                h.update(json.dumps(row, separators=(",", ":")).encode())
                h.update(b"\n")
                rows += 1
            result[name] = dict(rows=rows, sha256=h.hexdigest())
        return result


def recovery():
    name, root = "set-a", study_root()
    paths = inputs()
    expected = {"contract": contract(name)}
    live, live_path = checked_artifact(root, name, expected)
    reserve(950_000_000)
    work = Path(tempfile.mkdtemp(prefix="recovery-", dir=root))
    marker = work / (name + ".json")
    runs = []

    def run(action):
        start = time.perf_counter()
        record = partition(name, paths, work)
        runs.append(dict(action=action, wallSeconds=time.perf_counter()-start,
                         reused=record["reused"], sha256=record["sha256"]))
        return record

    # A real batch timeout must not publish a partial marker.
    with patch.dict(os.environ, {"RETAIL_JOB_END": "2001-01-01T00:00:00+00:00"}):
        try:
            run("time-limit")
            raise AssertionError("Expected a batch-boundary timeout")
        except TimeoutError:
            require(not marker.exists(), "Interrupted build became visible")
    parts = {p: sha(p) for p in work.glob("*.part")}
    require(parts, "Missing interruption evidence")
    # Create synthetic damage in a newly reserved name. No existing database is truncated.
    damaged = work / (name + "-" + live["sha256"] + ".sqlite")
    with damaged.open("xb") as out:
        out.write(b"isolated simulated damaged destination")
    damage_hash = sha(damaged)
    publish(marker, live)
    try:
        checked_artifact(work, name, expected)
        raise AssertionError("Corrupt index accepted")
    except ValueError:
        pass
    first = run("repair-without-overwrite")
    require(first["repaired"] and not first["reused"], "Did not exercise repair")
    require(run("verify-repair")["reused"], "Repair not reusable")
    for label, field, wrong in (("incorrect-summary", "summary", {"stores": -1}),
                                ("stale-adapter", "contract", {"adapter": "other"}),
                                ("bad-digest", "sha256", "a" * 64)):
        doc, _ = checked_artifact(work, name, expected)
        publish(marker, {**doc, field: wrong})
        record = run(label)
        require(not record["reused"] and record["sha256"] == first["sha256"], "Invalid metadata survived")
    repaired, path = checked_artifact(work, name, expected)
    expected_rows = table_digests(live_path)
    require(table_digests(path) == expected_rows, "Repaired content differs from the verified data")
    require(sha(damaged) == damage_hash and all(sha(p) == sig for p, sig in parts.items()), "Evidence overwritten")
    require(checked_artifact(root, name, expected)[0] == live, "Live index changed")
    report = dict(dataset=name, evidence="PUBLIC_RESEARCH_DATA", fault="SYNTHETIC",
                  live=live["sha256"], repaired=repaired["sha256"], logicalTableParity=expected_rows,
                  interruptionVisible=False, retainedPartialFiles=len(parts), damagedDigestPreserved=damage_hash,
                  liveUnchanged=True, runs=runs, retainedBytes=sum(p.stat().st_size for p in work.iterdir()))
    publish(root / "recovery.json", report)
    return report


if __name__ == "__main__":
    print(json.dumps(recovery(), indent=2))
