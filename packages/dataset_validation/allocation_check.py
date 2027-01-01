"""Independent NumPy allocation, first-onset matching and cell-by-cell Node parity.

The selector only sees a running day prefix. Label matching consumes the frozen
trace afterwards. No Python call uses Node's reasons to decide what to issue.
"""
import hashlib
import os
import sqlite3
import subprocess
import time
from contextlib import closing

import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, sha, write_json
from packages.dataset_manifest.retail_study import check_disk, guard, read_fold, read_locked
from packages.retail_dashboard.allocation_forecast import WEEK

ARMS = ("P0", "P1", "P2", "P3", "P0_EARLY", "P2_EARLY")
CODES = ("MISSING", "UNAVAILABLE", "NO_SCORE", "BELOW_THRESHOLD", "COOLDOWN", "EXHAUSTED", "DEFERRED", "ISSUED")
MISSING, UNAVAILABLE, NO_SCORE, LOW, COOL, EXHAUSTED, HELD, ISSUED = range(8)
K, H = 10, 13


def selector_sha():
    return digest([hashlib.sha256((REPO / "packages/retail_dashboard" / name).read_bytes()
                   .replace(b"\r\n", b"\n")).hexdigest() for name in ("allocation.mjs", "retail_policy.mjs")])


def prior_tables(prior, threshold):
    """A second implementation, by suffix maxima and vectorized order statistics."""
    eligible = prior >= np.float32(threshold)
    mass = 1 + np.where(eligible, prior, 0.).sum(axis=(0, 1), dtype=np.float64)
    even = (K*np.arange(1, H+1)+H-1)//H
    sparse = bool(np.any(prior == -2) or not np.any(prior >= 0))
    weighted = even if sparse else np.ceil(K*(mass.cumsum()/mass.sum())).astype(int)
    suffix = np.maximum.accumulate(np.where(eligible, prior, -1)[:, :, ::-1], axis=2)[:, :, ::-1]
    pairs = int((suffix[:, :, 0] >= 0).sum())
    fallback = sparse or pairs < K
    reserve = np.zeros((H, K), dtype=np.float32)
    if not fallback:
        reserve[:] = threshold
        for h in range(H-1):
            candidates = suffix[:, :, h+1].ravel()
            desc = np.sort(candidates[candidates >= 0])[::-1][6::7][:K]
            reserve[h, :len(desc)] = desc
    schedules = [np.full(H, K), even, weighted, even if fallback else None]
    return schedules, reserve, int(eligible.sum()), pairs


def independent_day(stock, scores, early, threshold, policy, schedules, reserve):
    """Seven independent days in parallel, one time index at a time.

    Rank all candidates stably by SKU input order and descending priority.
    Evaluate eligibility against the original scores even in the auxiliary arm.
    """
    days, _, products = scores.shape
    order_by_day = np.arange(days)[:, None]
    trace = np.empty(scores.shape, dtype=np.uint8)
    next_free = np.zeros((days, products), dtype=np.int16)
    spent = np.zeros((days, 1), dtype=np.int16)
    calendar = schedules[int(policy[1])]
    for h in range(H):
        stock_now, score = stock[:, h], scores[:, h]
        next_free[stock_now == 1] = 0
        blocked = next_free > h
        valid = (stock_now == 0) & (score >= 0)
        above = valid & (score >= np.float32(threshold))
        candidates = above & ~blocked
        weight = (score + early[:, h]) * np.float32(.5) if policy.endswith("_EARLY") else score
        ordered = np.argsort(-weight, axis=1, kind="stable")
        mask = candidates[order_by_day, ordered]
        rank = np.cumsum(mask, axis=1)
        if calendar is not None:
            pick = mask & (rank <= calendar[h]-spent)
        else:
            # Consecutive candidates must each be worth the next remaining slot.
            # A rejected candidate cannot be leapfrogged in descending risk order.
            after = K-spent-rank
            cut = reserve[h, np.clip(after, 0, K-1)]
            acceptable = (after >= 0) & (score[order_by_day, ordered] >= cut)
            pick = mask & np.logical_and.accumulate(~mask | acceptable, axis=1)
        before = np.empty_like(next_free)
        before[order_by_day, ordered] = spent + np.cumsum(pick, axis=1) - pick
        before = np.where(valid, before, spent)
        chosen = np.zeros_like(valid)
        chosen[order_by_day, ordered] = pick
        reason = np.select([stock_now > 1, stock_now == 1, ~valid, ~above, blocked, before >= K, chosen],
                           [MISSING, UNAVAILABLE, NO_SCORE, LOW, COOL, EXHAUSTED, ISSUED], HELD)
        trace[:, h] = before*8 + reason
        next_free[chosen] = h+3
        spent += chosen.sum(axis=1, keepdims=True).astype(np.int16)
        require(np.all(spent <= K), "Exceeded daily budget")
    return trace


def first_label(stock):
    """Zero is a complete non-event. -1 means an incomplete observation window."""
    lead = np.zeros((stock.shape[0], H, stock.shape[2]), dtype=np.int8)
    for step in range(1, 4):
        future = stock[:, step:step+H]
        lead[(lead == 0) & (future > 1)] = -1
        lead[(lead == 0) & (future == 1)] = step
    return lead


def run_node(root, fold):
    check_disk(root, 65_000_000)
    guard()
    subprocess.run(["node", "scripts/dispatch_allocation.mjs", "--fold", str(fold)],
                   cwd=REPO, env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)}, check=True, timeout=300)


def read_trace(root, tag, meta):
    record = read_locked(root / (tag+"-dispatch.json"))
    variants = ARMS if meta["auxiliary"] else ARMS[:4]
    require(record["complete"] and record["schemaVersion"] == "allocation.dispatch.v2"
            and record["selectorSha256"] == selector_sha() and record["foldSha256"] == meta["foldSha256"]
            and tuple(record["variants"]) == variants and tuple(record["reasons"]) == CODES
            and tuple(record["reasons"].values()) == tuple(range(8))
            and digest(record["chunks"]) == record["traceSha256"], "Incompatible Node trace")
    return record


def decode_trace(root, tag, record):
    for i, part in enumerate(record["chunks"]):
        guard()
        filename = root / (tag + f"-trace-{i}.bin")
        require(filename.name == part["name"] and filename.stat().st_size == part["bytes"] <= 12_000_000
                and not filename.is_symlink() and sha(filename) == part["sha256"], "Changed trace payload")
        raw = filename.read_bytes()
        pos = 0
        for _ in range(part["stores"]):
            def take(dtype, count):
                nonlocal pos
                value = np.frombuffer(raw, dtype=dtype, count=count, offset=pos)
                pos += value.nbytes
                return value

            store, n, signals, pairs = map(int, take("<u4", 4))
            require(0 < n <= 512, "Invalid store size")
            skus = take("<u4", n)
            calendar = take("u1", H)
            fallback = bool(take("u1", 1)[0])
            reserve = take("<f4", H*K).reshape(H, K)
            shape = (len(record["variants"]), 7, H, n, 2)
            trace = take("u1", int(np.prod(shape))).reshape(shape)
            yield store, skus, calendar, fallback, reserve, signals, pairs, trace
        require(pos == len(raw), "Trailing dispatch bytes")


def verified_stores(root, meta, record):
    """Yield only independently matched decisions. Quarantine the first difference."""
    tag = "lt" if meta["fold"] == "lt" else "d" + str(meta["fold"])
    uri = (root / (tag + ".sqlite")).as_uri()+"?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Index binding")
        stores = [r[0] for r in db.execute("SELECT DISTINCT store FROM series ORDER BY store")]
        require(len(stores) == meta["stores"], "Store count")
        total_pairs, origins = 0, 0
        for expected, payload in zip(stores, decode_trace(root, tag, record), strict=True):
            store, skus, calendar, fallback, reserve, signals, pairs, trace = payload
            require(store == expected, "Unpaired store")
            series = db.execute("SELECT product,category,slots FROM series WHERE store=? ORDER BY product",
                                (store,)).fetchall()
            products = np.array([x[0] for x in series])
            categories = np.array([x[1] for x in series])
            require(np.array_equal(skus, products), "Unpaired SKU")
            week = np.frombuffer(b"".join(x[2] for x in series), dtype=WEEK)
            history = b"".join(x[0] for x in db.execute("SELECT scores FROM prior WHERE store=? ORDER BY product",
                                                       (store,)))
            prior = np.frombuffer(history, dtype="<f4").reshape(-1, 7, H)
            threshold = meta["threshold"]
            plans, floors, count, days = prior_tables(prior, threshold)
            require(count == signals and pairs == days and np.array_equal(plans[2], calendar)
                    and np.array_equal(reserve, floors) and fallback == (plans[3] is not None),
                    f"History table mismatch at {store}")
            stock = week["stock"].transpose(1, 2, 0)
            scores = week["score"].transpose(1, 2, 0)
            early = week["early"].transpose(1, 2, 0)
            require(np.array_equal(scores >= 0, stock[:, :H] == 0), "Origin coverage")
            total_pairs += len(week)
            origins += int((scores >= 0).sum())
            independent = np.stack([independent_day(stock, scores, early, threshold, arm, plans, floors)
                                    for arm in record["variants"]])
            # First access to labels for adjudication after all admissions are frozen.
            lead = first_label(stock)
            matched = np.where((independent % 8 == ISSUED), np.where(lead < 0, 254, lead.astype(np.int16)), 255)
            error = (independent != trace[..., 0]) | (matched != trace[..., 1])
            if error.any():
                a, day, h, i = map(int, np.argwhere(error)[0])
                diff = {"fold": meta["fold"], "store": store, "product": int(skus[i]), "day": day,
                        "hour": h+6, "arm": record["variants"][a], "node": trace[a, day, h, i].tolist(),
                        "python": [int(independent[a, day, h, i]), int(matched[a, day, h, i])]}
                write_json(root / (tag + "-parity-error.json"), diff)
                raise ValueError(f"Node/Python divergence: {diff}")
            yield store, products, categories, signals, week, lead, independent
        require(total_pairs == meta["pairs"] and origins == meta["origins"], "Panel coverage")


def crosscheck(root, fold):
    start = time.perf_counter()
    meta = read_fold(root, fold)
    tag = "lt" if fold == "lt" else "d"+str(fold)
    record = read_trace(root, tag, meta)
    cells = 0
    totals = np.zeros((len(record["variants"]), 4), dtype=np.int64)
    for _, _, _, _, _, lead, codes in verified_stores(root, meta, record):
        cells += codes.size
        issue = codes % 8 == ISSUED
        for i, valid in enumerate([lead >= -1, lead >= 2, lead == 1, lead == 0]):
            totals[:, i] += (issue & valid).sum(axis=(1, 2, 3))
    return {"comparedCells": cells, "mismatches": 0, "elapsed": time.perf_counter()-start,
            "issuedEarlyNearFalse": dict(zip(record["variants"], totals.tolist(), strict=True))}
