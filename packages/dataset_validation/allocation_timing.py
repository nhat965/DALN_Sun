"""Review only. Diagnose timing of already scored 50K warnings without changing their outcome."""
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
from .allocation_check import ARMS, CODES, H, ISSUED, LOW, decode_trace, first_label, read_trace, selector_sha
from .allocation_summary import published

SPEC = REPO / "configs/research/retail-alert-policy-v2-timing.json"
SPEC_SHA = "67d6a61d70dd647948d9dfa97c1971438ad2a212f8979c5b064a455cb1c6cfb7"
SCRIPT = REPO / "scripts/check_allocation_timing.mjs"
CAUSES = ("NO_WINDOW", *CODES[LOW:ISSUED])
TAILS = ("NEXT_SLOT", "LATER", "TO_CLOSE", "CLOSED", "UNKNOWN")


def count_timing(stock, reasons):
    """Return [day,policy,metric]. Shift only first labels onto their actual onset."""
    days, slots, n = stock.shape
    require(slots == 16 and reasons.shape == (4, days, H, n), "Timing shape changed")
    lead = first_label(stock)
    hits = np.zeros((4, days, 16, n), dtype="u1")
    potential = np.zeros_like(hits)
    reachable = np.zeros((days, 16, n), dtype=bool)
    eligible = stock[:, :H] == 0
    require(np.array_equal(reasons >= LOW, np.broadcast_to(eligible, reasons.shape)), "Missing origin score")
    for gap in (1, 2, 3):
        target = slice(gap, H+gap)
        first = eligible & (lead == gap)
        reachable[:, target] |= first
        chosen = first & (reasons == ISSUED)
        require(not (chosen & (hits[:, :, target] > 0)).any(), "Duplicate episode credit")
        hits[:, :, target][chosen] = gap
        if gap != 1:
            # The sealed reason codes increase in attribution priority.
            potential[:, :, target] = np.maximum(potential[:, :, target], np.where(first, reasons, 0))
    require(np.array_equal(potential == ISSUED, hits >= 2), "Unexplained early hit")

    def count(mask):
        return mask.sum((2, 3)).T

    columns = [count(hits >= 2)]
    for mask in (hits == 1, reachable & (hits == 0)):
        for k in (0, *range(LOW, ISSUED)):
            columns.append(count(mask & (potential == k)))
    require(np.array_equal(np.sum(columns, axis=0), np.broadcast_to(reachable.sum((1, 2))[:, None], (days, 4))),
            "Incomplete early attribution")

    false = (reasons == ISSUED) & (lead == 0)
    after = np.full(lead.shape, TAILS.index("CLOSED"), dtype="u1")
    for h in range(H-1):
        future = stock[:, h+4:]
        any_change = (future != 0).any(axis=1)
        offset = (future != 0).argmax(axis=1)
        value = np.take_along_axis(future, offset[:, None], axis=1)[:, 0]
        after[:, h] = np.select([~any_change, value > 1, offset == 0],
                                [TAILS.index("TO_CLOSE"), TAILS.index("UNKNOWN"), TAILS.index("NEXT_SLOT")],
                                default=TAILS.index("LATER"))
    columns.extend(count(false & (after == k)) for k in range(len(TAILS)))
    return np.stack(columns, axis=2)


def weekly(root, meta, record):
    tag = "d"+str(meta["fold"])
    uri = (root / (tag+".sqlite")).as_uri()+"?mode=ro&immutable=1"
    day_counts = []
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Wrong week")
        for store, skus, *_, frozen in decode_trace(root, tag, record):
            rows = db.execute("SELECT product,slots FROM series WHERE store=? ORDER BY product", (store,)).fetchall()
            require(store == len(day_counts) and np.array_equal(skus, [row[0] for row in rows]), "Changed store catalog")
            week = np.frombuffer(b"".join(row[1] for row in rows), dtype=WEEK)
            stock = week["stock"].transpose(1, 2, 0)
            scores = week["score"].transpose(1, 2, 0)
            reasons = frozen[:4, ..., 0] % 8
            high = scores >= np.float32(meta["threshold"])
            require(np.all((reasons > LOW) == high) and np.array_equal(scores >= 0, stock[:, :H] == 0),
                    "Unmatched stock or threshold")
            day_counts.append(count_timing(stock, reasons))
    require(len(day_counts) == 898, "Store incomplete")
    return np.stack(day_counts)


def reconcile(root, fold, counts):
    guard()
    run = subprocess.run(["node", str(SCRIPT), "--fold", str(fold)], cwd=REPO, timeout=180, check=True,
                         stdout=subprocess.PIPE, env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)})
    for store, (line, expected) in enumerate(zip(run.stdout.splitlines(), counts, strict=True)):
        obj = json.loads(line)
        actual = np.asarray(obj["days"])
        require(obj["store"] == store and actual.shape == expected.shape, "Timing scope mismatch")
        if not np.array_equal(actual, expected):
            day, policy, col = map(int, np.argwhere(actual != expected)[0])
            mismatch = dict(fold=fold, store=store, day=day, policy=ARMS[policy], column=col,
                            python=int(expected[day, policy, col]), node=int(actual[day, policy, col]))
            write_json(root / f"d{fold}-timing-mismatch.json", mismatch)
            raise ValueError(f"Timing mismatch: {mismatch}")


def summarize(values, locked):
    early, *rest = map(int, values)
    near = dict(zip(CAUSES, rest[:5], strict=True))
    missed = dict(zip(CAUSES, rest[5:10], strict=True))
    false = dict(zip(TAILS, rest[10:], strict=True))
    require(early == locked["early"] and sum(near.values()) == locked["near"] and sum(false.values()) == locked["false"]
            and early+sum(near.values())+sum(missed.values()) == locked["reachable"], "Timing changed outcomes")
    return dict(early=early, near=near, missed=missed, false=false)


def timing(root, fold):
    require(fold in FOLDS and sha(SPEC) == SPEC_SHA, "Only published 50K weeks")
    spec = read_locked(SPEC)
    require(spec["parent"] == PROTOCOL_SHA, "Protocol changed")
    group = "development" if fold in PROTOCOL["folds"]["development"] else "retrospective"
    result, source = published(root, group)
    week = next(w for w in result["weeks"] if w["fold"] == fold)
    meta = read_fold(root, fold)
    record = read_trace(root, f"d{fold}", meta)
    require(week["mismatches"] == 0 and week["foldSha256"] == meta["foldSha256"] and
            week["traceSha256"] == record["traceSha256"] and week["modelSha256"] == meta["modelSha256"]
            and meta["split"] == "train", "Unverified index")
    fields = dict(schemaVersion=spec["schemaVersion"], scope=spec["purpose"], source=source, fold=fold,
                  group=group, protocolSha256=PROTOCOL_SHA, analysisSha256=SPEC_SHA, selectorSha256=selector_sha(),
                  foldSha256=meta["foldSha256"], traceSha256=record["traceSha256"], modelSha256=meta["modelSha256"],
                  codeSha256=code_sha(__file__, SCRIPT, REPO / "packages/retail_dashboard/allocation_replay.mjs"))
    dest = root / f"d{fold}-timing.json"
    guard()
    if dest.exists():
        data = read_locked(dest, digest(fields))
        checksum = data.pop("checksum")
        require(digest(data) == checksum and all(data[k] == v for k, v in fields.items()), "Changed timing report")
        return file_ref(dest)
    check_disk(root, 50_000)
    counts = weekly(root, meta, record)
    by_policy = {p: summarize(row, week["policies"][p]) for p, row in zip(ARMS[:4], counts.sum((0, 1)), strict=True)}
    reconcile(root, fold, counts)
    daily = hashlib.sha256(counts.astype("<i4").tobytes()).hexdigest()
    report = dict(fields, inputSha256=digest(fields), measuredDays=len(counts)*7, compared=int(counts.size),
                  mismatches=0, dailySha256=daily, policies=by_policy)
    write_json(dest, dict(report, checksum=digest(report)))
    return file_ref(dest)
