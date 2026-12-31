"""Independent descriptive statistics and indexed projection of verified public Parquet."""
from collections import Counter
from pathlib import Path
import math
import os
import sqlite3
import tempfile
import time
import zlib

import numpy as np

from packages.dataset_manifest.freshretail import (
    CLOSE, DAY, DAYS, EVAL, EXCHANGE, HOURS, MANIFEST, OPEN, PAIRS, REV, SOURCE,
    TRAIN, batches, reserve, sha, write_json,
)


def describe(counts):
    """Exact empirical inverse CDF for the normalized sale values."""
    keys = np.array(sorted(counts))
    sizes = np.array([counts[x] for x in keys], dtype=np.int64)
    total = int(sizes.sum())
    acc = sizes.cumsum()
    return dict(n=total, mean=float(np.dot(keys, sizes) / total),
                **{f"p{p}": float(keys[np.searchsorted(acc, max(1, math.ceil(total*p/100)))])
                   for p in (0, 25, 50, 75, 90, 95, 99, 100)})


def distribution(counter, a):
    keys, sizes = np.unique(a, return_counts=True)
    counter.update(dict(zip(keys.tolist(), sizes.tolist(), strict=True)))


def episode_counts(stock):
    """Describe daily runs, including left-censored opens. No bridging over nights."""
    m = stock.reshape(-1, CLOSE - OPEN)
    padded = np.pad(m.astype(np.int8), ((0, 0), (1, 1)))
    change = np.diff(padded, axis=1)
    begin = np.nonzero(change == 1)[1]
    end = np.nonzero(change == -1)[1]
    lengths = end - begin
    runs = len(begin)
    left = int(np.count_nonzero(begin == 0))
    right = int(np.count_nonzero(end == CLOSE-OPEN))
    return Counter(episodes=runs, starts=runs-left, leftCensored=left,
                   recoveries=runs-right, rightCensored=right, continuations=int(m.sum())-runs,
                   prolonged=int(np.count_nonzero(lengths >= 3)),
                   repeated=int(runs - np.any(m, axis=1).sum()),
                   multiEpisodeDays=int(np.count_nonzero((change == 1).sum(1) > 1))), np.bincount(lengths, minlength=17)


def profile(root):
    start = time.perf_counter()
    reserve(root, 490_000_000)
    with tempfile.NamedTemporaryFile(dir=root, suffix=".part", delete=False) as f:
        partial = Path(f.name)
    # Rebuildable analytical index only. Each compressed blob holds one bounded series.
    db = sqlite3.connect(partial)
    db.execute("CREATE TABLE series(store INTEGER, product INTEGER, category INTEGER, city INTEGER,"
               "ordinal INTEGER UNIQUE, days BLOB NOT NULL, PRIMARY KEY(store,product)) WITHOUT ROWID")
    stats = [Counter(), Counter()]
    hist = [np.zeros(17, dtype=np.int64) for _ in stats]
    hourly = [Counter(), Counter()]
    daily = [Counter(), Counter()]
    context = {}
    groups = {k: {} for k in ("store", "product", "category")}
    distinct = [set() for _ in range(7)]
    calendar = [np.zeros((24, 4), dtype=np.int64) for _ in stats]
    compression = 0.
    with db:
        for off, ids, arrays, extra in batches(root):
            for col, unique in enumerate(distinct):
                unique.update(ids[:, col].tolist())
            for j, a in enumerate(arrays):
                cnt = stats[j]
                st = a["stock"][:, :, HOURS]
                sale = a["sale"][:, :, HOURS]
                counts, durations = episode_counts(st)
                cnt.update(counts)
                hist[j] += durations
                cnt.update(rows=st.shape[0]*st.shape[1], hourlyValues=a["sale"].size,
                           businessHours=st.size, out=int(st.sum()), zero=int(np.count_nonzero(sale == 0)),
                           inStockZero=int(np.count_nonzero((sale == 0) & (st == 0))),
                           salesWhileOut=int(np.count_nonzero((sale > 0) & (st == 1))),
                           outsideHoursSales=int(np.count_nonzero(a["sale"]))-int(np.count_nonzero(sale)),
                           activeDays=int(a["activity"].sum()), discountedDays=int((a["discount"] < 1).sum()),
                           holidayDays=int(a["holiday"].sum()),
                           inclusive22Mismatches=int(a["stock"][:, :, 22].sum()),
                           inverseMismatches=int((st.sum(2) * 2 != 16).sum()))
                distribution(hourly[j], sale)
                distribution(daily[j], extra[j]["sale_amount"])
                for idx, field in enumerate([np.ones_like(a["stock"]), a["stock"], a["sale"] == 0,
                                             (a["sale"] > 0) & (a["stock"] == 1)]):
                    calendar[j][:, idx] += field.sum(axis=(0, 1), dtype=np.int64)
                for key, values in {**extra[j], "discount": a["discount"]}.items():
                    v = values.ravel()
                    good = v[np.isfinite(v)]
                    target = context.setdefault(key, {"min": None, "max": None, "sum": 0., "count": 0, "invalid": 0})
                    target["invalid"] += v.size - good.size
                    if good.size:
                        target["min"] = min(float(good.min()), target["min"] if target["min"] is not None else math.inf)
                        target["max"] = max(float(good.max()), target["max"] if target["max"] is not None else -math.inf)
                        target["sum"] += float(good.sum())
                        target["count"] += good.size
            matrix = np.concatenate(arrays, axis=1)
            out = matrix["stock"][:, :, HOURS].sum((1, 2)).tolist()
            volume = matrix["sale"][:, :, HOURS].sum((1, 2)).tolist()
            items = []
            for i, identity in enumerate(ids.tolist()):
                city, store, _, _, _, category, product = identity
                for key, value in [("store", store), ("product", product), ("category", category)]:
                    g = groups[key].setdefault(value, [0, 0, 0.])
                    g[0] += 1
                    g[1] += out[i]
                    g[2] += volume[i]
                t0 = time.perf_counter()
                items.append((store, product, category, city, off+i, zlib.compress(matrix[i].tobytes(), 1)))
                compression += time.perf_counter()-t0
            db.executemany("INSERT INTO series VALUES (?,?,?,?,?,?)", items)
    db.close()
    index = root / "observations.sqlite"
    os.replace(partial, index)
    by_group = {}
    for key, g in groups.items():
        values = sorted((v[1] / (v[0] * DAYS * 16), k, v[0], v[2] / (v[0]*DAYS)) for k, v in g.items())
        by_group[key] = {"groups": len(values), "rateQuantiles": np.quantile([t[0] for t in values],
                          [0, .1, .5, .9, 1]).tolist(), "columns": ["rate", "id", "pairs", "dailyNormalizedSale"],
                          "lowest": values[:3], "highest": values[-3:]}
    for g in context.values():
        g["mean"] = g.pop("sum") / g["count"] if g["count"] else None
    summary = {}
    for k, cnt, duration, hc, dc, by_hour in zip(
            ("train", "eval", "all"), stats+[stats[0]+stats[1]], hist+[hist[0]+hist[1]],
            hourly+[hourly[0]+hourly[1]], daily+[daily[0]+daily[1]], calendar+[calendar[0]+calendar[1]], strict=True):
        summary[k] = {**cnt, "stockoutRate": cnt["out"]/cnt["businessHours"],
                      "zeroRate": cnt["zero"]/cnt["businessHours"],
                      "transitionRate": (cnt["starts"]+cnt["recoveries"])/(cnt["rows"]*15),
                      "inWindowRecoveryRate": cnt["recoveries"]/cnt["episodes"],
                      "runHours1To16": duration[1:].tolist(), "hourlySale": describe(hc), "dailySale": describe(dc),
                      "byHour": by_hour.tolist()}
    report = {
        "schemaVersion": EXCHANGE, "revision": REV, "manifestSha256": sha(MANIFEST),
        "series": PAIRS, "days": DAYS, "stores": len(distinct[1]), "products": len(distinct[6]),
        "categories": len(distinct[5]), "cities": len(distinct[0]), "hierarchyCardinality": list(map(len, distinct)),
        "start": TRAIN["start"], "end": str(np.datetime64(EVAL["start"])+EVAL["days"]-1),
        "quality": {"method": "Full strict scan. Any structural error aborts publication.",
                    "vectorLength": 24, "duplicates": 0, "missingDays": 0, "missingHours": 0, "unknownStock": 0,
                    "nullFields": 0, "counterMismatches": 0, "salesSumMismatches": 0, "unorderedWithinSeries": 0,
                    "overlapSeries": PAIRS, "overlapDates": 0, "overlapKeys": 0, "validFraction": 1.0},
        "byHourColumns": ["total", "out", "zeroSale", "positiveSaleWithOutLabel"],
        "splits": summary, "covariates": context, "differences": by_group,
        "durationConvention": "Split daily at 06 and 22. Open-at-06 is left censored. Closed-at-22 is right censored.",
        "index": {"name": index.name, "sha256": sha(index), "bytes": index.stat().st_size, "dayBytes": DAY.itemsize},
        "seconds": time.perf_counter()-start, "compressionSeconds": compression,
    }
    write_json(root / "profile.json", report)
    return report
