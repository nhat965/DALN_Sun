"""Postmortem only. Separate P2 deferrals by whether this hour actually had a competing check."""
import hashlib
import json
import os
import sqlite3
import subprocess
from contextlib import closing

import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, sha, write_json
from packages.dataset_manifest.retail_study import (
    FOLDS, PROTOCOL, PROTOCOL_SHA, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from packages.retail_dashboard.allocation_forecast import WEEK
from .allocation_check import ARMS, H, HELD, ISSUED, K, LOW, decode_trace, first_label, read_trace, selector_sha
from .allocation_summary import published
from .allocation_timing import SPEC_SHA as TIMING_SHA

SPEC = REPO / "configs/research/retail-alert-policy-v2-contention.json"
SPEC_SHA = "04ffaeb7385b2c8966a62f541710b6e8dfc16ddfc951396647037d1b6ac42c43"
SCRIPT = REPO / "scripts/check_allocation_contention.mjs"
BUCKETS = ("noneIssued", "issuedAllHit", "issuedAnyFalse")


def by_origin(stock, reasons, calendar):
    """One last deferred early origin per non-early onset. Never move an actual decision."""
    require(stock.ndim == 3 and stock.shape[1] == 16 and np.isin(stock, [0, 1]).all()
            and reasons.shape == stock[:, :H].shape and (reasons <= ISSUED).all()
            and np.array_equal(reasons >= LOW, stock[:, :H] == 0), "Incomplete stock, reason or origin")
    lead = first_label(stock)
    issued = reasons == ISSUED
    used = issued.sum(axis=2)
    spent = used.cumsum(axis=1)
    false = (issued & (lead == 0)).sum(axis=2)
    held = reasons == HELD
    require(calendar.shape == (H,) and np.issubdtype(calendar.dtype, np.integer)
            and (calendar[:-1] <= calendar[1:]).all() and calendar[-1] == K and (spent <= calendar).all()
            and np.all(~held.any(axis=2) | ((spent == calendar) & (spent < K))), "Impossible P2 deferral")

    # Align the three forecasts at their first onset. +2 supersedes +3 only
    # when both were held. Any early grant removes the entire episode.
    last = np.full(stock.shape, -1, dtype=np.int8)
    credit = np.zeros(stock.shape, dtype=np.int8)
    for gap in (3, 2, 1):
        target = slice(gap, H+gap)
        match = lead == gap
        grant = match & issued
        require(not (grant & (credit[:, target] != 0)).any(), "Duplicate credit")
        credit[:, target][grant] = gap
        if gap > 1:
            day, h, sku = np.nonzero(match & held)
            last[day, h+gap, sku] = h

    day, onset, sku = np.nonzero((last >= 0) & (credit < 2))
    hour = last[day, onset, sku]
    missed = (credit[day, onset, sku] == 0).astype(int)
    active = np.zeros((*used.shape, 2), dtype=np.int64)
    np.add.at(active, (day, hour, missed), 1)
    deferred = active.sum(axis=2)
    categories = (used == 0, (used > 0) & (false == 0), false > 0)
    columns = [(active[:, :, i] * mask).sum(axis=1) for i in (0, 1) for mask in categories]
    columns += [((deferred > 0) & mask).sum(axis=1) for mask in categories]
    # An hour with five deferrals and one false check contributes only one
    # possible pair, regardless of how many SKUs had enough lead.
    columns.append(np.minimum(deferred, false).sum(axis=1))
    return np.column_stack(columns)


def days_from_trace(root, meta, record):
    tag = f"d{meta['fold']}"
    uri = (root / (tag+".sqlite")).as_uri()+"?mode=ro&immutable=1"
    rows = []
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Wrong week")
        for store, products, schedule, *_, trace in decode_trace(root, tag, record):
            panel = db.execute("SELECT product,slots FROM series WHERE store=? ORDER BY product", (store,)).fetchall()
            require(store == len(rows) and np.array_equal(products, [x[0] for x in panel]), "Wrong catalog")
            week = np.frombuffer(b"".join(x[1] for x in panel), dtype=WEEK)
            reason = trace[ARMS.index("P2"), ..., 0] % 8
            require(np.array_equal(reason > LOW, week["score"].transpose(1, 2, 0) >= np.float32(meta["threshold"])),
                    "Changed eligibility")
            rows.append(by_origin(week["stock"].transpose(1, 2, 0), reason, schedule))
    require(len(rows) == 898, "Missing stores")
    return np.stack(rows)


def compare_origins(root, fold, days):
    guard()
    node = subprocess.run(["node", str(SCRIPT), "--fold", str(fold)], cwd=REPO, check=True, timeout=90,
                          env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)}, stdout=subprocess.PIPE)
    for store, (line, expected) in enumerate(zip(node.stdout.splitlines(), days, strict=True)):
        row = json.loads(line)
        actual = np.asarray(row["days"])
        require(row["store"] == store and actual.shape == expected.shape, "Unpaired P2 review")
        if not np.array_equal(actual, expected):
            day, col = map(int, np.argwhere(actual != expected)[0])
            mismatch = dict(fold=fold, store=store, day=day, column=col,
                            python=int(expected[day, col]), node=int(actual[day, col]))
            write_json(root / f"d{fold}-contention-mismatch.json", mismatch)
            raise ValueError(f"Contention mismatch: {mismatch}")


def contention(root, fold):
    require(fold in FOLDS and sha(SPEC) == SPEC_SHA, "Only registered 50K weeks")
    spec = read_locked(SPEC)
    require(spec["parent"] == PROTOCOL_SHA and spec["timing"] == TIMING_SHA, "Parent changed")
    group = "development" if fold in PROTOCOL["folds"]["development"] else "retrospective"
    result, source = published(root, group)
    week = next(w for w in result["weeks"] if w["fold"] == fold)
    meta = read_fold(root, fold)
    record = read_trace(root, f"d{fold}", meta)
    timing = read_locked(root / f"d{fold}-timing.json")
    sig = timing.pop("checksum")
    require(digest(timing) == sig and timing["analysisSha256"] == TIMING_SHA and timing["source"] == source
            and timing["mismatches"] == week["mismatches"] == 0 and timing["fold"] == fold
            and timing["foldSha256"] == week["foldSha256"] == meta["foldSha256"]
            and timing["traceSha256"] == week["traceSha256"] == record["traceSha256"]
            and timing["modelSha256"] == week["modelSha256"] == meta["modelSha256"]
            and meta["split"] == "train", "Unpaired timing or trace")
    fields = dict(schemaVersion=spec["schemaVersion"], scope=spec["purpose"], source=source, policy="P2",
                  analysisSha256=SPEC_SHA, protocolSha256=PROTOCOL_SHA, selectorSha256=selector_sha(),
                  fold=fold, foldSha256=meta["foldSha256"], traceSha256=record["traceSha256"],
                  timingChecksum=sig, modelSha256=meta["modelSha256"],
                  codeSha256=code_sha(__file__, SCRIPT, REPO / "packages/retail_dashboard/allocation_replay.mjs",
                                      REPO / "packages/dataset_validation/allocation_check.py"))
    dest = root / f"d{fold}-contention.json"
    guard()
    if dest.exists():
        saved = read_locked(dest, digest(fields))
        checksum = saved.pop("checksum")
        require(digest(saved) == checksum and all(saved[k] == v for k, v in fields.items()), "Changed analysis")
        return file_ref(dest)
    check_disk(root, 20_000)
    days = days_from_trace(root, meta, record)
    totals = days.sum(axis=(0, 1)).tolist()
    counts = {k: dict(zip(BUCKETS, totals[i:i+3], strict=True)) for k, i in (("near", 0), ("missed", 3), ("hours", 6))}
    require(all(sum(counts[k].values()) == timing["policies"]["P2"][k]["DEFERRED"] for k in ("near", "missed"))
            and totals[8] <= totals[9] <= min(totals[2] + totals[5], week["policies"]["P2"]["false"]),
            "Unreconciled P2 deferrals")
    compare_origins(root, fold, days)
    report = dict(fields, inputSha256=digest(fields), compared=int(days.size), mismatches=0,
                  dailySha256=hashlib.sha256(days.astype("<i4").tobytes()).hexdigest(),
                  totals=dict(**counts, pairs=totals[9]))
    write_json(dest, dict(report, checksum=digest(report)))
    return file_ref(dest)
