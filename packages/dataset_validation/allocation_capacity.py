"""Upper bounds under fixed calendars. Only for completed, adjudicated 50K train days."""
from contextlib import closing
import hashlib
import json
import os
import sqlite3
import subprocess

import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, sha, write_json
from packages.dataset_manifest.retail_study import (
    FOLDS, PROTOCOL, PROTOCOL_SHA, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from packages.retail_dashboard.allocation_forecast import WEEK
from .allocation_check import ARMS, H, ISSUED, K, LOW, decode_trace, first_label, read_trace, selector_sha
from .allocation_summary import published
from .allocation_timing import SPEC_SHA as TIMING_SHA

SPEC = REPO / "configs/research/retail-alert-policy-v2-capacity.json"
SPEC_SHA = "1f81d490ab7ef4f8d2588411ab22f9ffa9cf1807839ce0fe877b1716b40a0ad2"
SCRIPT = REPO / "scripts/check_allocation_capacity.mjs"
EVEN = (np.arange(1, H+1)*K+H-1)//H


def latest_origins(stock, scores, threshold):
    """One deadline per first reachable onset with a qualifying early signal."""
    require(stock.ndim == 3 and stock.shape[1] == 16 and scores.shape == stock[:, :H].shape
            and np.isin(stock, [0, 1]).all() and np.isfinite(scores).all() and np.all(scores <= 1)
            and np.array_equal(scores >= 0, stock[:, :H] == 0), "Incomplete capacity input")
    lead = first_label(stock)
    valid = (stock[:, :H] == 0) & (scores >= np.float32(threshold))
    last = valid & (lead == 2)
    earlier = valid & (lead == 3)
    # When +3 and the very next origin's +2 reach the same first onset,
    # charge only the latter. The last forecast at 18 has no later origin.
    earlier[:, :-1] &= ~last[:, 1:]
    return (earlier | last).sum(axis=2), lead, valid


def ceiling(due, calendar):
    """Every prefix must leave at least (deadlines - released) unmatched."""
    require(due.ndim == 2 and due.shape[1] == H and calendar.shape == (H,) and calendar[-1] == K
            and np.issubdtype(calendar.dtype, np.integer) and np.issubdtype(due.dtype, np.integer)
            and (due >= 0).all() and calendar[0] >= 0 and np.all(calendar[1:] >= calendar[:-1]),
            "Invalid fixed capacity")
    prefix = due.cumsum(axis=1)
    deficit = np.maximum(prefix-calendar, 0).max(axis=1)
    return prefix[:, -1]-deficit


def daily_limits(root, meta, record):
    tag = "d"+str(meta["fold"])
    uri = (root / (tag+".sqlite")).as_uri()+"?mode=ro&immutable=1"
    days, hits = [], []
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Wrong index")
        for store, skus, calendar, *_, trace in decode_trace(root, tag, record):
            rows = db.execute("SELECT product,slots FROM series WHERE store=? ORDER BY product", (store,)).fetchall()
            require(store == len(days) and np.array_equal(skus, [x[0] for x in rows]), "Incomplete store")
            week = np.frombuffer(b"".join(x[1] for x in rows), dtype=WEEK)
            due, lead, valid = latest_origins(week["stock"].transpose(1, 2, 0),
                                             week["score"].transpose(1, 2, 0), meta["threshold"])
            reason = trace[:4, ..., 0] % 8
            require(np.all((reason > LOW) == valid), "Threshold disagreement")
            actual = ((reason == ISSUED) & (lead >= 2)).sum(axis=(2, 3)).T
            budget = np.minimum(K, due.sum(axis=1))
            fixed = np.column_stack([budget, ceiling(due, EVEN), ceiling(due, calendar)])
            require((actual[:, :3] <= fixed).all() and (actual[:, 3] <= budget).all(), "Observed above bound")
            days.append(np.column_stack([due, fixed]))
            hits.append(actual)
    require(len(days) == 898, "Missing days")
    return np.stack(days), np.stack(hits).sum(axis=(0, 1))


def verify(root, fold, daily):
    guard()
    run = subprocess.run(["node", str(SCRIPT), "--fold", str(fold)], cwd=REPO, timeout=90, check=True,
                         stdout=subprocess.PIPE, env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)})
    for store, (line, expected) in enumerate(zip(run.stdout.splitlines(), daily, strict=True)):
        obj = json.loads(line)
        actual = np.asarray(obj["days"])
        require(obj["store"] == store and actual.shape == expected.shape, "Review scope mismatch")
        if not np.array_equal(actual, expected):
            day, col = map(int, np.argwhere(actual != expected)[0])
            mismatch = dict(fold=fold, store=store, day=day, column=col,
                            python=int(expected[day, col]), node=int(actual[day, col]))
            write_json(root / f"d{fold}-capacity-mismatch.json", mismatch)
            raise ValueError(f"Bound mismatch: {mismatch}")


def capacity(root, fold):
    require(fold in FOLDS and sha(SPEC) == SPEC_SHA and read_locked(SPEC)["parent"] == PROTOCOL_SHA,
            "Wrong capacity protocol")
    group = "development" if fold in PROTOCOL["folds"]["development"] else "retrospective"
    result, source = published(root, group)
    week = next(w for w in result["weeks"] if w["fold"] == fold)
    meta = read_fold(root, fold)
    record = read_trace(root, f"d{fold}", meta)
    timing = read_locked(root / f"d{fold}-timing.json")
    sig = timing.pop("checksum")
    require(digest(timing) == sig and timing["analysisSha256"] == TIMING_SHA and
            timing["source"] == source and timing["mismatches"] == week["mismatches"] == 0
            and timing["foldSha256"] == week["foldSha256"] == meta["foldSha256"]
            and timing["traceSha256"] == week["traceSha256"] == record["traceSha256"]
            and timing["modelSha256"] == week["modelSha256"] == meta["modelSha256"]
            and meta["split"] == "train", "Unpaired timing or model")
    fields = dict(schemaVersion="retail.allocation.capacity.v1", scope="EXPLORATORY_RETROSPECTIVE_ONLY",
                  source=source, analysisSha256=SPEC_SHA, protocolSha256=PROTOCOL_SHA, selectorSha256=selector_sha(),
                  fold=fold, foldSha256=meta["foldSha256"], traceSha256=record["traceSha256"],
                  timingChecksum=sig, modelSha256=meta["modelSha256"],
                  codeSha256=code_sha(__file__, SCRIPT, REPO / "packages/retail_dashboard/allocation_capacity.mjs"))
    dest = root / f"d{fold}-capacity.json"
    guard()
    if dest.exists():
        saved = read_locked(dest, digest(fields))
        checksum = saved.pop("checksum")
        require(digest(saved) == checksum and all(saved[k] == v for k, v in fields.items()), "Changed bounds")
        return file_ref(dest)
    check_disk(root, 20_000)
    daily, hits = daily_limits(root, meta, record)
    n = daily[:, :, :H].sum(axis=2)
    budget = daily[:, :, H]
    totals = dict(days=int(n.size), qualified=int(n.sum()), noSignalDays=int((n == 0).sum()),
                  competingDays=int((n > K).sum()), budgetBound=int(budget.sum()), budgetLoss=int((n-budget).sum()))
    for i, (key, actual) in enumerate(zip(ARMS[:4], hits, strict=True)):
        row = timing["policies"][key]
        high = sum(row[k][code] for k in ("near", "missed") for code in ("DEFERRED", "COOLDOWN", "EXHAUSTED"))
        require(actual == row["early"] == week["policies"][key]["early"] and high+actual == totals["qualified"],
                "Changed early coverage")
        if i in (1, 2):
            limit = daily[:, :, H+i]
            totals[key] = dict(ceiling=int(limit.sum()), additionalLoss=int((budget-limit).sum()),
                               affectedDays=int((budget > limit).sum()))
    verify(root, fold, daily)
    report = dict(fields, inputSha256=digest(fields), compared=int(daily.size), mismatches=0, totals=totals,
                  dailySha256=hashlib.sha256(daily.astype("<i4").tobytes()).hexdigest())
    write_json(dest, dict(report, checksum=digest(report)))
    return file_ref(dest)
