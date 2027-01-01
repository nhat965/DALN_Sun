"""Secondary 50K breakdown, using only the previous week's qualifying SKU-days for membership."""
from contextlib import closing
import sqlite3

import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, sha, write_json
from packages.dataset_manifest.retail_study import (
    PROTOCOL, PROTOCOL_SHA, check_disk, file_ref, guard, read_fold, read_locked,
)
from .allocation_check import ARMS, H, K, decode_trace, read_trace, selector_sha
from .allocation_events import FIELDS
from .allocation_rollup import totals
from .allocation_summary import published

SPEC = REPO / "configs/research/retail-alert-policy-v2-pressure.json"
SPEC_SHA = "e8e7e51547f8ad1ef41b658f5c96f35f9524770e72f444c8a2d1ade8d6af4673"
STORES = 898
NAMES = ("atMostK", "oneToTwoK", "overTwoK")
METRICS = ("early", "false")


def prior_load(scores, threshold):
    """Do not count a SKU multiple times on a single day or classify missing scores as low."""
    require(scores.ndim == 3 and scores.shape[1:] == (7, H) and len(scores) > 0 and
            ((scores == -1) | ((scores >= 0) & (scores <= 1))).all(), "Incomplete week of prior scores")
    above = scores >= np.float32(threshold)
    pairs = int(above.any(axis=2).sum())
    return int(above.sum()), pairs, int(pairs > 7*K) + int(pairs > 14*K)


def membership(root, week):
    d = week["fold"]
    require(d in (*PROTOCOL["folds"]["development"], *PROTOCOL["folds"]["retrospective"]), "50K only")
    meta = read_fold(root, d)
    tag = f"d{d}"
    trace = read_trace(root, tag, meta)
    require(meta["foldSha256"] == week["foldSha256"] and trace["traceSha256"] == week["traceSha256"]
            and week["mismatches"] == 0 and week["selectorSha256"] == selector_sha()
            and meta["threshold"] == week["threshold"], "Unverified week")
    bins = np.full(STORES, -1, dtype=np.int8)
    identities = []
    uri = (root / (tag + ".sqlite")).as_uri() + "?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Wrong binding")
        # Use only the SKU list and prior counters from the sealed trace header.
        # Current outcomes and admissions are excluded from the classification.
        for store, skus, _, _, _, signals, pairs, _ in decode_trace(root, tag, trace):
            require(store == len(identities) < STORES, "Unordered store identifiers")
            records = db.execute("SELECT product, scores FROM prior WHERE store=? ORDER BY product", (store,)).fetchall()
            require(np.array_equal([r[0] for r in records], skus), "Incomplete catalog")
            scores = np.frombuffer(b"".join(r[1] for r in records), dtype="<f4").reshape(len(skus), 7, H)
            n, count, group = prior_load(scores, meta["threshold"])
            require((n, count) == (signals, pairs), "Node prior disagrees with observed weekly demand signals")
            bins[store] = group
            identities.append([store, count])
    require(np.all(bins >= 0) and len(identities) == STORES, "Store missing")
    return bins, digest(identities)


def weekly_counts(root, week):
    path = root / f"d{week['fold']}-counts.npz"
    require(file_ref(path) == week["counts"], "Changed receipt")
    with np.load(path, allow_pickle=False) as src:
        daily = src["daily"]
        require(daily.shape == (STORES, len(ARMS), 7, len(FIELDS)) and
                np.array_equal(src["stores"], np.arange(STORES)) and
                np.all(daily[:, :, :, FIELDS.index("storeDays")] == 1) and
                totals(daily.sum(2), ARMS) == week["policies"], "Unpaired daily counts")
        return daily[:, :4].sum(axis=2, dtype=np.int64)


def contrasts(matrix):
    base = matrix[:, 0]
    fields = [base[:, FIELDS.index("fullDays")]]
    for i in range(1, 4):
        for name in METRICS:
            fields.append(matrix[:, i, FIELDS.index(name)] - base[:, FIELDS.index(name)])
    return np.column_stack(fields)


def values_by_arm(values):
    return {"P0Full": values[0], **{arm+"-P0": dict(zip(METRICS, values[i:i+2], strict=True))
                                    for i, arm in zip((1, 3, 5), ARMS[1:4], strict=True)}}


def summarize_bins(matrix, groups, weights=None):
    """Each store contributes all of its weeks belonging to a bin in every draw."""
    out, estimates, draws = {}, {}, {}
    for index, key in enumerate(NAMES):
        local = np.where((groups == index)[:, :, None, None], matrix, 0).sum(0)
        days = local[:, 0, FIELDS.index("storeDays")]
        stores = int(np.count_nonzero(days))
        n = int(days.sum())
        counts = contrasts(local)
        estimates[key] = counts.sum(0)/n if n else None
        out[key] = {"stores": stores, "storeDays": n, "counts": values_by_arm(counts.sum(0).tolist()),
                    "rates": values_by_arm(estimates[key].tolist()) if n else None, "ci95": None}
        if weights is not None and stores >= 30:
            den = weights @ days
            if np.all(den > 0):
                draws[key] = (weights @ counts) / den[:, None]
                out[key]["ci95"] = values_by_arm(np.quantile(draws[key], [.025,.975], axis=0).T.tolist())
    require(sum(v["storeDays"] for v in out.values()) == len(matrix)*STORES*7, "Unbalanced bins")
    change = interval = None
    low, _, high = NAMES
    if estimates[high] is not None and estimates[low] is not None:
        change = values_by_arm((estimates[high] - estimates[low]).tolist())
    if high in draws and low in draws:
        interval = values_by_arm(np.quantile(draws[high]-draws[low], [.025,.975], axis=0).T.tolist())
    return {"bins": out, "highMinusLow": {"rates": change, "ci95": interval},
            "switchingStores": int(np.count_nonzero((groups != groups[0]).any(axis=0)))}


def pressure(root, group):
    require(group in ("development", "retrospective") and sha(SPEC) == SPEC_SHA, "Wrong analysis definition")
    spec = read_locked(SPEC)
    require(spec["parent"] == PROTOCOL_SHA and spec["budget"] == K and tuple(spec["policies"]) == ARMS[:4],
            "Policy mismatch")
    result, ref = published(root, group)
    weeks = result["weeks"]
    group_ids = [membership(root, week) for week in weeks]
    guard()
    bins = np.stack([v for v, _ in group_ids])
    values = np.stack([weekly_counts(root, week) for week in weeks])
    expected = {p: result["combined"]["policies"][p] for p in (*ARMS[:4], "SILENT")}
    require(totals(values.sum(axis=0), ARMS[:4]) == expected, "Incomplete pooled counts")
    seed, repetitions = PROTOCOL["seed"], PROTOCOL["metrics"]["resamples"]
    sample = np.random.default_rng(seed).integers(STORES, size=(repetitions, STORES))
    weights = np.stack([np.bincount(s, minlength=STORES) for s in sample])
    summary = {"schemaVersion": spec["schemaVersion"], "scope": spec["purpose"],
               "group": group, "source": ref, "protocolSha256": PROTOCOL_SHA,
               "analysisSha256": SPEC_SHA, "selectorSha256": selector_sha(),
               "stores": STORES, "seed": seed, "samples": repetitions,
               "units": "Counts and changes per store-day. P0Full is the fraction of days at 10 checks.",
               "weeks": [dict(fold=w["fold"], foldSha256=w["foldSha256"], priorSha256=group_ids[i][1],
                              **summarize_bins(values[i:i+1], bins[i:i+1])) for i, w in enumerate(weeks)],
               "combined": summarize_bins(values, bins, weights)}
    dest = root / (group + "-prior-load.json")
    if dest.exists():
        require(read_locked(dest) == summary, "Changed load breakdown. Use a separate study root.")
    else:
        check_disk(root, 100_000)
        write_json(dest, summary)
    # Publish the reference last. A partial export must not appear as a valid
    # supplement, and an old reference cannot be redirected to another study.
    fields = {"analysisSha256": SPEC_SHA, "source": ref, "summary": file_ref(dest)}
    locked = dict(fields, checksum=digest(fields))
    header = root / (group + "-prior-load-ref.json")
    if header.exists():
        require(read_locked(header) == locked, "Changed load reference. Use a separate study root.")
    else:
        check_disk(root, 4096)
        write_json(header, locked)
    return locked["summary"]
