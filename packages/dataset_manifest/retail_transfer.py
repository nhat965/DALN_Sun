"""Pinned FreshRetailNet-LT transfer adapter. Only LT-local rows enter the panel."""
from __future__ import annotations

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from packages.retail_dashboard.retail_features import Panel
from .freshretail import DAY, HOURS, IDENTITY, TYPES, digest, require
from .retail_study import TRANSFER, download, guard, lt_root

TRAIN_LT, EVAL_LT = TRANSFER["files"]
START = np.datetime64("2025-06-09")  # Monday
BOUNDARY = np.datetime64(EVAL_LT["start"])
require(START > np.datetime64("2024-07-02") and (BOUNDARY-START).astype(int) == 35, "Non-overlap")
LT_TYPES = {**TYPES, "hours_stock_status": pa.list_(pa.int32())}
ROW = np.dtype([("keys", "<i8", len(IDENTITY)), ("date", "i2"), ("position", "<i4"), ("day", DAY)])


def read_window(item):
    """Check keys and counters, then retain only the independent time window.

    Each 35-day history is chosen using train alone. The evaluation panel
    is not consulted to omit discontinued items from the prior schedule.
    """
    require(item in [TRAIN_LT, EVAL_LT], "Unknown LT file")
    path = download(lt_root(), TRANSFER["id"], TRANSFER["revision"], item)
    file = pq.ParquetFile(path)
    schema = file.schema_arrow.remove_metadata()
    require(file.metadata.num_rows == item["rows"] and set(schema.names) == set(LT_TYPES) and
            all(schema.field(k).type == t for k, t in LT_TYPES.items()), "Changed LT schema")
    train = item["split"] == "train"
    start, width = (START, 35) if train else (BOUNDARY, 7)
    lo = np.datetime64(item["start"])
    hi = np.datetime64(item["end"])
    offset = 0
    retained = []
    dates = set()
    pair_days = {}
    for batch in file.iter_batches(batch_size=20_000, use_threads=False):
        guard()
        require(not any(batch[k].null_count for k in (*IDENTITY, "dt", "hours_stock_status",
                                                       "stock_hour6_22_cnt", "hours_sale")), "Missing LT value")
        date = pc.cast(batch["dt"], pa.date32()).to_numpy(zero_copy_only=False)
        require(lo <= date.min() <= date.max() <= hi, "LT split clock")
        day = (date-lo).astype(int)
        dates.update(map(int, np.unique(day)))
        store, sku = (batch[k].to_numpy() for k in ("store_id", "product_id"))
        require(0 <= min(store.min(), sku.min()) and max(store.max(), sku.max()) < 32768, "LT scope")
        pair = store*32768 + sku
        changes = np.r_[0, np.flatnonzero(pair[1:] != pair[:-1])+1, len(pair)]
        for a, b in zip(changes, changes[1:]):
            key = int(pair[a])
            if key not in pair_days:
                pair_days[key] = np.zeros(int((hi-lo).astype(int))+1, dtype=bool)
            require(np.all(np.diff(day[a:b]) > 0) and not pair_days[key][day[a:b]].any(), "Duplicate LT key")
            pair_days[key][day[a:b]] = True
        for k in ("hours_stock_status", "hours_sale"):
            col = batch[k]
            require((np.diff(col.offsets.to_numpy()) == 24).all() and not col.values.null_count, "LT list length")
        status = batch["hours_stock_status"].values.to_numpy().reshape(-1, 24)
        require(status.min() >= 0 and status.max() <= 1 and
                np.array_equal(status[:, HOURS].sum(1), batch["stock_hour6_22_cnt"].to_numpy()),
                "LT status or [06,22) convention changed")
        keep = date >= start
        if keep.any():
            block = np.empty(int(keep.sum()), dtype=ROW)
            block["keys"] = np.column_stack([batch[k].to_numpy()[keep] for k in IDENTITY])
            block["date"] = (date[keep]-start).astype(int)
            block["position"] = offset + np.flatnonzero(keep)
            block["day"]["stock"] = status[keep]
            sale = batch["hours_sale"].values.to_numpy().reshape(-1, 24)[keep]
            require(np.isfinite(sale).all() and sale.min() >= 0, "LT sales not usable")
            block["day"]["sale"] = sale
            for k, field in [("activity_flag", "activity"), ("discount", "discount"), ("holiday_flag", "holiday")]:
                v = batch[k].to_numpy(zero_copy_only=False)[keep]
                require(np.isfinite(v).all() and v.min() >= 0 and (field == "discount" or v.max() <= 1),
                        "Invalid LT context")
                block["day"][field] = v
            retained.append(block)
        offset += len(date)
    require(offset == item["rows"] and len(dates) == int((hi-lo).astype(int))+1, "LT missing date")
    data = np.concatenate(retained)
    del retained
    pair = data["keys"][:, 1]*32768 + data["keys"][:, 6]
    ids, pos, counts = np.unique(pair, return_inverse=True, return_counts=True)
    complete = counts[pos] == width
    order = np.lexsort((data["date"], pair))
    selected = data[order[complete[order]]].reshape(-1, width)
    require((selected["date"] == np.arange(width)).all() and
            (selected["keys"] == selected["keys"][:, :1]).all(), "Within-window LT category or date changed")
    if not train:
        # The release groups each pair for seven days but does not sort
        # products numerically. Preserve the publisher's zero-based ordinal.
        selected = selected[np.argsort(selected["position"][:, 0])]
        require(len(selected) == 10_000 and (selected["position"] == np.arange(70_000).reshape(-1, 7)).all(),
                "LT evaluation must include the entire released catalog in verified row order")
    usable = set(map(int, ids[counts == width]))
    require((len(usable) == 10005 if train else len(usable) == 10000), "LT population changed")
    panel = Panel(np.arange(len(selected)), selected["keys"][:, 0].copy(), selected["day"].copy())
    summary = {"split": item["split"], "rowsChecked": offset, "days": len(dates), "pairs": len(pair_days),
               "clock": "[06,22)", "counterMismatches": 0, "duplicateKeys": 0,
               "windowStart": str(start), "windowPairs": len(ids), "complete": len(usable),
               "stores": int(np.unique(panel.keys[:, 1]).size), "products": int(np.unique(panel.keys[:, 6]).size),
               "panelSha256": digest(sorted(usable)), "sha256": item["sha256"]}
    return panel, set(map(int, ids)), usable, summary


def qualify_transfer():
    prior, all_keys, complete, before = read_window(TRAIN_LT)
    current, _, ids, after = read_window(EVAL_LT)
    require(ids.issubset(complete) and after["stores"] == 982, "Missing LT history for a published pair")
    prior_by_id = prior.keys[:, 1]*32768 + prior.keys[:, 6]
    match = np.searchsorted(prior_by_id, current.keys[:, 1]*32768 + current.keys[:, 6])
    require(np.array_equal(prior.keys[match], current.keys), "LT cross-split context changed")
    stable = set(map(int, current.keys[:, 1])) - {int(k//32768) for k in all_keys-ids}
    report = {"train": before, "eval": after, "priorOnlyCompletePairs": len(complete-ids),
              "incompletePriorPairs": len(all_keys-complete), "matchedPanelStores": len(stable),
              "labelMeaning": "0 available, 1 out, all publisher counters agree",
              "stableStores": sorted(stable), "outcomesScored": False}
    return prior, current, match, report
