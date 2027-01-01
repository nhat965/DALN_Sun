"""Causal, rolling LT train backtest. All hourly dispatches use the product Node kernel."""
import base64
import hashlib
import json
import subprocess
import sys

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from packages.dataset_manifest.freshretail import DAY, REPO, digest, require, sha
from packages.dataset_manifest.retail_study import TRANSFER, download, guard, lt_root, prepare_train, study_root
from packages.dataset_manifest.retail_transfer import LT_TYPES, TRAIN_LT, START
from packages.retail_dashboard.allocation_forecast import input_signature, train_fold
from packages.retail_dashboard.retail_features import Panel, examples, targets
from packages.retail_dashboard.retail_metrics import choose_threshold
from packages.retail_dashboard.retail_models import Predictor
from .allocation_check import first_label, independent_day, prior_tables
from .allocation_events import FIELDS, adjudicate

PROTOCOL = REPO / "configs/research/retail-morning-v3.json"
LOCK = "9e3e1cce433a8c9cf42cbafa3533d4bf3442e538b33269ca1871ba2cbe2571f8"
require(sha(PROTOCOL) == LOCK, "Unregistered policy")
PLAN = json.loads(PROTOCOL.read_bytes())
ARMS = PLAN["policies"]
DATES = np.arange(np.datetime64(PLAN["historyStart"]), np.datetime64(PLAN["endInclusive"])+1)
require(len(DATES) == 91 and str(DATES[35]) == PLAN["start"] and DATES[-1] < START, "v2 overlap")
COLUMNS = ["store_id", "product_id", "dt", "hours_stock_status", "hours_sale", "stock_hour6_22_cnt"]


def panel():
    path = download(lt_root(), TRANSFER["id"], TRANSFER["revision"], TRAIN_LT)
    src = pq.ParquetFile(path)
    require(src.metadata.num_rows == TRAIN_LT["rows"] and all(
        src.schema_arrow.field(k).type == LT_TYPES[k] for k in COLUMNS), "LT schema drift")
    chunks = []
    for batch in src.iter_batches(batch_size=32768, columns=COLUMNS, use_threads=False):
        guard()
        require(not any(col.null_count for col in batch.columns), "Unexpected LT null")
        dates = pc.cast(batch["dt"], pa.date32()).to_numpy(zero_copy_only=False)
        keep = (dates >= DATES[0]) & (dates <= DATES[-1])
        if not keep.any():
            continue
        ids = np.column_stack([batch[k].to_numpy()[keep] for k in COLUMNS[:2]]).astype(np.int64)
        require(ids.min() >= 0 and ids.max() < 32768, "Unexpected key")
        block = np.zeros(len(ids), dtype=DAY)
        for src_key, dst in (("hours_stock_status", "stock"), ("hours_sale", "sale")):
            col = batch[src_key]
            require(not col.values.null_count and (np.diff(col.offsets.to_numpy()) == 24).all(), "LT clock")
            values = col.values.to_numpy().reshape(-1, 24)[keep]
            require(np.isfinite(values).all() and values.min() >= 0, "Invalid value")
            if dst == "stock":
                require(values.max() <= 1 and np.array_equal(values[:, 6:22].sum(1),
                        batch["stock_hour6_22_cnt"].to_numpy()[keep]), "LT status")
            block[dst] = values
        chunks.append((ids[:, 0]*32768 + ids[:, 1], (dates[keep]-DATES[0]).astype(int), block))
    keys = np.unique(np.concatenate([c[0] for c in chunks]))
    matrix = np.zeros((len(keys), len(DATES)), dtype=DAY)
    present = np.zeros(matrix.shape, bool)
    for packed, d, data in chunks:
        i = np.searchsorted(keys, packed)
        matrix[i, d] = data
        present[i, d] = True
    require(present.sum() == sum(len(c[0]) for c in chunks) and present.any(0).all(), "Duplicate or absent day")
    return keys//32768, keys % 32768, matrix, present


def predict(stores, skus, data, present, model):
    scores = np.full((*present.shape, 13), -2, dtype="<f4")
    for d in range(28, len(DATES)):
        guard()
        ids = np.flatnonzero(present[:, d-28:d+1].all(1))
        for start in range(0, len(ids), 2048):
            idx = ids[start:start+2048]
            keys = np.zeros((len(idx), 7), dtype=np.int64)
            keys[:, 1], keys[:, 6] = stores[idx], skus[idx]
            rows = examples(Panel(idx, keys, data[idx, d-28:d+1]), 3, 28, 29)
            scores[idx, d] = -1
            if len(rows):
                rows["x"][:, 1] = d % 7  # Monday zero, using the actual LT calendar
                scores[rows["ordinal"], d, rows["slot"]] = model.predict("boost_history", rows["x"])
        values = scores[ids, d]
        require(np.isfinite(values).all() and (values <= 1).all() and np.array_equal(
            values >= 0, data["stock"][ids, d, 6:19] == 0), "Origin coverage")
    return scores


def pack(array):
    return base64.b64encode(array.astype("<f4", copy=False).tobytes()).decode("ascii")


def week_inputs(d, stores, skus, stock, scores):
    prior = scores[:, d-7:d]
    complete = (prior >= -1).all((1, 2))
    cal = complete & (stores % 13 == 3)
    valid = prior[cal] >= 0
    require(valid.any(), "Empty calibration")
    cut = choose_threshold(targets(stock[cal, d-7:d], 3)[valid], prior[cal][valid])
    current = scores[:, d:d+7]
    active = (current[:, :, 0] != -2).any(1)
    jobs, messages = [], []
    for key in np.unique(stores[active]):
        ids = (stores == key) & active
        history = prior[(stores == key) & complete]
        values = current[ids].transpose(1, 2, 0)
        labels = stock[ids, d:d+7].transpose(1, 2, 0)
        labels = np.where(values[:, :1] == -2, 2, labels)
        jobs.append((int(key), history, values, labels))
        messages.append(json.dumps(dict(store=int(key), keys=skus[ids].tolist(), threshold=cut,
                                        days=DATES[d:d+7].astype(str).tolist(), prior=pack(history),
                                        scores=pack(values), nPrior=len(history))))
    return cut, jobs, "\n".join(messages)+"\n"


def verify(job, result, threshold):
    key, prior, scores, stock = job
    schedules, reserve, _, pairs = prior_tables(prior, threshold)
    floor = 10 if pairs <= 70 else 4 if pairs <= 140 else 2
    schedules.append(np.maximum(floor, schedules[2]))
    plan = result["plan"]
    require(result["store"] == key and result["daySkus"] == pairs and plan["opening"] == floor
            and plan["schedule"] == schedules[4].tolist(), "Wrong opening plan")
    raw = base64.b64decode(result["trace"], validate=True)
    trace = np.frombuffer(raw, dtype=np.uint8).reshape(7, 13, 5, -1).transpose(2, 0, 1, 3)
    for i, arm in enumerate(ARMS):
        expected = independent_day(stock, scores, None, threshold, arm, schedules, reserve)
        require(np.array_equal(trace[i], expected), f"Dispatch mismatch {key} {arm}")
    events = adjudicate(stock, first_label(stock), trace)
    active = (scores[:, 0] != -2).any(1)
    totals = events.daily[:, active].sum(1)
    require(not any(totals[:, FIELDS.index(k)].any() for k in ("duplicates", "overBudget", "incompleteWork")),
            "Invalid dispatch")
    lost, gained = morning_changes(events.lead_at_episode)
    group = "fallback" if plan["fallback"] else "floor"+str(floor)
    return totals, lost, gained, group, raw


def morning_changes(lead):
    early = lead >= 2
    origin = np.arange(16)[None, None, :, None] - lead.astype(int)
    morning = early & (origin >= 0) & (origin < 6)
    return int((morning[0] & ~early[4]).sum()), int((morning[4] & ~early[0]).sum())


def describe(records):
    total = np.sum([r[1] for r in records], axis=0)
    fields = ("issued", "early", "near", "false", "exhausted", "duplicates", "overBudget", "idleDays")
    return {"stores": len({r[0] for r in records}), "storeDays": int(total[0, FIELDS.index("storeDays")]),
            "episodes": int(total[0, FIELDS.index("reachable")]),
            "morningLost": sum(r[2] for r in records), "morningGained": sum(r[3] for r in records),
            "arms": {a: {f: int(row[FIELDS.index(f)]) for f in fields} for a, row in zip(ARMS, total)}}


def intervals(records):
    by_store = {}
    for key, row, lost, gained, _ in records:
        obs = [row[0, FIELDS.index("storeDays")], lost, gained]
        for j in (0, 2, 3):
            obs.extend((row[4]-row[j])[[FIELDS.index("early"), FIELDS.index("false")]])
        by_store[key] = by_store.get(key, 0) + np.array(obs, dtype=np.int64)
    data = np.stack(list(by_store.values()))
    opts = PLAN["bootstrap"]
    rng = np.random.default_rng(opts["seed"])
    draws = rng.integers(len(data), size=(opts["draws"], len(data)))
    sums = np.stack([data[chunk].sum(1) for chunk in np.array_split(draws, 40)])
    sums = sums.reshape(opts["draws"], -1)
    values = sums[:, 1:] / sums[:, :1]
    low, high = np.quantile(values, opts["interval"], axis=0)
    means = data.sum(0)[1:] / data[:, 0].sum()
    names = ["morningLost", "morningGained"] + [a+f for a in ("P4-P0", "P4-P2", "P4-P3")
                                                 for f in ("Early", "False")]
    return {k: dict(mean=float(m), lower=float(l), upper=float(h))
            for k, m, l, h in zip(names, means, low, high, strict=True)}


def decision(ci):
    return {"early": ci["P4-P0Early"]["lower"] > 0, "false": ci["P4-P0False"]["upper"] <= 0,
            "morning": ci["morningLost"]["upper"] <= PLAN["morningMaxLostPerDay"]}


def study():
    source = prepare_train()
    saved = train_fold(study_root(), 77, input_signature(77))
    primary = saved["parameters"]["primary"]
    require(digest(primary) == PLAN["primarySha256"], "Primary model drift")
    stores, skus, data, present = panel()
    print(f"Loaded {len(stores)} pairs. Scoring 63 origin days.", file=sys.stderr, flush=True)
    scores = predict(stores, skus, data, present, Predictor(primary))
    stock = data["stock"][:, :, 6:22]
    records, weeks = [], []
    trace_hash = hashlib.sha256()
    for d in range(35, 91, 7):
        guard()
        threshold, jobs, stdin = week_inputs(d, stores, skus, stock, scores)
        response = subprocess.run(["node", "scripts/dispatch_morning.mjs"], cwd=REPO, text=True,
                                  input=stdin, stdout=subprocess.PIPE, check=True, timeout=240)
        part = []
        for job, line in zip(jobs, response.stdout.splitlines(), strict=True):
            totals, lost, gained, group, raw = verify(job, json.loads(line), threshold)
            part.append((job[0], totals, lost, gained, group))
            trace_hash.update(raw)
        records.extend(part)
        weeks.append(dict(start=str(DATES[d]), threshold=threshold, **describe(part)))
        print(f"Verified {DATES[d]}", file=sys.stderr, flush=True)
    ci = intervals(records)
    checks = decision(ci)
    return dict(mode=PLAN["mode"], study=PLAN["status"], protocol=LOCK, model=digest(primary), source50K=source,
                sourceLT=TRAIN_LT["sha256"], eval="NOT_READ", traceSha256=trace_hash.hexdigest(),
                scores=int((scores[:, 35:] >= 0).sum()), eligibleSkuDays=int((scores[:, 35:, 0] >= -1).sum()),
                observedSkuDays=int(present[:, 35:].sum()), total=describe(records), weeks=weeks,
                groups={g: describe([r for r in records if r[-1] == g]) for g in sorted({r[-1] for r in records})},
                dailyIntervals=ci, gates=checks, passed=all(checks.values()), default="P0")
