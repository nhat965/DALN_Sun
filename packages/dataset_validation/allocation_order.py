"""Read-only, paired analysis of the two already-scored P2 orderings."""
import datetime as dt
import hashlib
import json
import os
import sqlite3
import subprocess
from collections import Counter
from contextlib import closing

import numpy as np

from packages.dataset_manifest.freshretail import REPO, digest, require, sha, write_json
from packages.dataset_manifest.retail_study import (
    DAY0, FOLDS, PROTOCOL, PROTOCOL_SHA, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from packages.retail_dashboard.allocation_forecast import WEEK
from .allocation_check import ARMS, H, HELD, ISSUED, LOW, decode_trace, first_label, read_trace, selector_sha
from .allocation_contention import BUCKETS, SPEC_SHA as CONTENTION_SHA
from .allocation_events import adjudicate
from .allocation_summary import published

SPEC = REPO / "configs/research/retail-alert-policy-v2-order.json"
SPEC_SHA = "a149e70976b9a35f7eeef7637673f524b293cfcd230311a4395e410fd1cbd23e"
SCRIPT = REPO / "scripts/check_allocation_order.mjs"
BASE, ALT = ARMS.index("P2"), ARMS.index("P2_EARLY")
RESULT = ("missed", "near", "early")


def review_rows(products, primary, early, codes, lead):
    """Rank *all* scored origins, then keep only the union of issued checks."""
    rank = []
    priorities = (primary, (primary + early) * np.float32(0.5))
    for priority in priorities:
        rank.append(np.argsort(np.argsort(-priority, kind="stable"), kind="stable") + 1)
    out = [[] for _ in range(len(primary))]
    for d, h, i in zip(*np.nonzero((codes % 8 == ISSUED).any(axis=0)), strict=True):
        row = [h+6, products[i], lead[d,h,i], primary[d,h,i].view("<u4"), early[d,h,i].view("<u4")]
        for side, weight in enumerate(priorities):
            row.extend([rank[side][d,h,i], codes[side,d,h,i], weight[d,h,i].view("<u4")])
        out[d].append(list(map(int, row)))
    return out


def paired_counts(events, held):
    """Track the *same* onset, even when the extra model moves the alert."""
    old, new = events.lead_at_episode[[BASE, ALT]]
    a, b = events.issue[[BASE, ALT]]
    fa, fb = (x & (events.lead == 0) for x in (a, b))
    totals = Counter(sharedFalse=int((fa & fb).sum()), falseAvoided=int((fa & ~fb).sum()),
                     falseNew=int((fb & ~fa).sum()), sharedChecks=int((a & b).sum()),
                     removedChecks=int((a & ~b).sum()), addedChecks=int((b & ~a).sum()))
    changed = (a ^ b).any(axis=(1, 2))
    diff = events.daily[ALT, :, 2:5] - events.daily[BASE, :, 2:5]
    totals.update(days=len(changed), changedDays=int(changed.sum()))
    for i, x in enumerate(RESULT):
        for j, y in enumerate(RESULT):
            totals[x+"_"+y] = int((events.reachable & (np.minimum(old, 2) == i) & (np.minimum(new, 2) == j)).sum())
    # Last held origin per onset. Only P2 determines the retrospective
    # stratum. An earlier P2_EARLY hit need not occur at the same origin.
    last = np.full(old.shape, -1, dtype=np.int8)
    for gap in (3, 2):
        day, slot, sku = np.nonzero(held & (events.lead == gap))
        last[day, slot+gap, sku] = slot
    day, onset, sku = np.nonzero((old < 2) & (last >= 0))
    h = last[day, onset, sku]
    category = (a.any(axis=2).astype(int) + fa.any(axis=2))[day, h]
    actual = new[day, onset, sku]
    for i, name in enumerate(("missed", "near")):
        for k, bucket in enumerate(BUCKETS):
            mask = (old[day, onset, sku] == i) & (category == k)
            key = name+"_"+bucket+"_"
            for j, label in enumerate(RESULT):
                totals[key+label] = int((mask & (np.minimum(actual, 2) == j)).sum())
            totals[key+"atHeldOrigin"] = int((mask & (actual == onset-h)).sum())
    return totals, diff


def measure(root, meta, trace):
    guard()
    fold = meta["fold"]
    external = subprocess.run(["node", str(SCRIPT), "--fold", str(fold)], cwd=REPO, check=True, timeout=90,
                              env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)}, stdout=subprocess.PIPE)
    tag = f"d{fold}"
    totals, cases = Counter(), {}
    uri = (root / (tag+".sqlite")).as_uri()+"?mode=ro&immutable=1"
    with closing(sqlite3.connect(uri, uri=True)) as db:
        db.executescript("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA cache_size=-4096;")
        require(db.execute("SELECT signature FROM source").fetchall() == [(meta["signature"],)], "Wrong week")
        for store, (payload, line) in enumerate(zip(decode_trace(root, tag, trace),
                                                    external.stdout.splitlines(), strict=True)):
            key, products, schedule, *_, raw = payload
            node = json.loads(line)
            panel = db.execute("SELECT product,slots FROM series WHERE store=? ORDER BY product", (store,)).fetchall()
            require(key == store == node["store"] and np.array_equal(products, [x[0] for x in panel]), "Wrong store")
            week = np.frombuffer(b"".join(x[1] for x in panel), dtype=WEEK)
            stock, score, early = (week[k].transpose(1, 2, 0) for k in ("stock", "score", "early"))
            codes = raw[..., 0]
            both = codes[[BASE, ALT]]
            require(np.array_equal(score >= 0, early >= 0) and np.isin(stock, [0, 1]).all() and
                    np.all((both % 8 > LOW) == (score >= np.float32(meta["threshold"]))), "Changed eligibility")
            lead = first_label(stock)
            expected = review_rows(products, score, early, both, lead)
            for d, (x, y) in enumerate(zip(expected, node["days"], strict=True)):
                if x != y:
                    write_json(root / (tag+"-order-mismatch.json"),
                               dict(store=store, day=d, fold=fold, python=x, node=y))
                    raise ValueError(f"Wrong order display at {fold}/{store}/{d}")
            events = adjudicate(stock, lead, codes)
            require(np.all(events.day_spend[[BASE, ALT]] <= schedule), "Changed P2 schedule")
            counts, diff = paired_counts(events, both[0] % 8 == HELD)
            totals.update(counts)
            for d, (earlier, near, false) in enumerate(diff):
                kind = "better" if earlier > 0 and false < 0 else "worse" if earlier < 0 and false > 0 else "other"
                totals[kind] += 1
                if kind == "other" or kind in cases:
                    continue
                hour, sku, *_ = next(row for row in expected[d] if (row[6] % 8 == ISSUED) != (row[9] % 8 == ISSUED))
                cases[kind] = dict(store=store, date=(DAY0 + dt.timedelta(days=fold+d)).isoformat(),
                                   hour=hour, product=sku, early=int(earlier), near=int(near), false=int(false))
    require(totals["days"] == 898*7, "Incomplete days")
    return dict(totals=totals, cases=cases, reviewSha256=hashlib.sha256(external.stdout).hexdigest())


def review_order(root, fold):
    require(fold in FOLDS and sha(SPEC) == SPEC_SHA, "Only registered 50K weeks")
    spec = read_locked(SPEC)
    require(spec["parent"] == PROTOCOL_SHA and spec["contention"] == CONTENTION_SHA, "Unexpected parent")
    result, source = published(root, "development" if fold in PROTOCOL["folds"]["development"] else "retrospective")
    week = next(w for w in result["weeks"] if w["fold"] == fold)
    meta = read_fold(root, fold)
    trace = read_trace(root, f"d{fold}", meta)
    origin = read_locked(root / f"d{fold}-contention.json")
    sig = origin.pop("checksum")
    require(digest(origin) == sig and origin["analysisSha256"] == CONTENTION_SHA and origin["source"] == source
            and origin["mismatches"] == week["mismatches"] == 0 and origin["fold"] == fold
            and origin["foldSha256"] == week["foldSha256"] == meta["foldSha256"] and meta["split"] == "train"
            and origin["traceSha256"] == week["traceSha256"] == trace["traceSha256"]
            and origin["modelSha256"] == week["modelSha256"] == meta["modelSha256"], "Unpaired traces")
    fields = dict(schemaVersion=spec["schemaVersion"], scope=spec["purpose"], source=source, fold=fold,
                  analysisSha256=SPEC_SHA, protocolSha256=PROTOCOL_SHA, selectorSha256=selector_sha(),
                  foldSha256=meta["foldSha256"], traceSha256=trace["traceSha256"], contentionChecksum=sig,
                  modelSha256=meta["modelSha256"], codeSha256=code_sha(__file__, SCRIPT,
                      REPO / "packages/retail_dashboard/allocation_order.mjs",
                      REPO / "packages/dataset_validation/allocation_events.py",
                      REPO / "packages/dataset_validation/allocation_check.py"))
    dest = root / f"d{fold}-order.json"
    if dest.exists():
        saved = read_locked(dest, digest(fields))
        checksum = saved.pop("checksum")
        require(digest(saved) == checksum and all(saved[k] == v for k, v in fields.items()), "Changed analysis")
        return file_ref(dest)
    check_disk(root, 20_000)
    data = measure(root, meta, trace)
    t = data["totals"]
    for i, name in enumerate(("P2", "P2_EARLY")):
        arm = week["policies"][name]
        require(arm["issued"] == t["sharedChecks"] + t[("removedChecks", "addedChecks")[i]] and
                arm["false"] == t["sharedFalse"] + t[("falseAvoided", "falseNew")[i]], "Unpaired checks")
        for k in RESULT:
            label = "missedReachable" if k == "missed" else k
            require(arm[label] == sum(t[k+"_"+j if not i else j+"_"+k] for j in RESULT), "Unpaired episodes")
    for kind in ("near", "missed"):
        for bucket in BUCKETS:
            key = kind+"_"+bucket+"_"
            require(origin["totals"][kind][bucket] == sum(t[key+k] for k in RESULT)
                    and t[key+"atHeldOrigin"] <= t[key+"early"], "Unpaired deferrals")
    report = dict(fields, inputSha256=digest(fields), **data, mismatches=0)
    write_json(dest, dict(report, checksum=digest(report)))
    return file_ref(dest)
