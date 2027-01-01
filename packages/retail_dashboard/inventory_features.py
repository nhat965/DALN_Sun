"""Causal calendar features on the qualified partitions. A weekly flag is never an on-hand count."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import sqlite3
from contextlib import closing

import numpy as np

from packages.dataset_manifest.inventory import require, sha, study_root
from packages.dataset_validation.inventory_index import contract


@dataclass
class History:
    dataset: str
    index: str
    pairs: list
    days: np.ndarray
    sales: np.ndarray
    stock: np.ndarray
    available: np.ndarray
    promotion: np.ndarray
    present: np.ndarray


def verified_partition(dataset):
    root = study_root()
    marker = root / (dataset + ".json")
    require(dataset in ("set-a", "set-c") and not marker.is_symlink() and marker.stat().st_size <= 16384,
            "Expected qualified partition")
    doc = json.loads(marker.read_bytes())
    require(doc["contract"] == contract(dataset), "Index transformation mismatch")
    sig = doc["sha256"]
    require(len(sig) == 64 and all(c in "0123456789abcdef" for c in sig), "Invalid checksum")
    path = root / (dataset + "-" + sig + ".sqlite")
    require(not path.is_symlink() and sha(path) == sig, "Changed index")
    return doc, path


def load_history(dataset, step):
    doc, path = verified_partition(dataset)
    summary = doc["summary"]
    days = np.arange(np.datetime64(summary["first"]), np.datetime64(summary["last"])+1, step)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        pairs = db.execute("SELECT store,sku,category FROM catalog ORDER BY store,sku").fetchall()
        keys = {(s, p): i for i, (s, p, _) in enumerate(pairs)}
        shape = len(pairs), len(days)
        sales, stock, avail, promo = [np.full(shape, np.nan, dtype="f4") for _ in range(4)]
        present = np.zeros(shape, bool)
        query = """SELECT store,sku,cast(julianday(day)-julianday(?) AS integer),units,returnFlag,stock,
                          available,promotion FROM activity ORDER BY store,sku,day"""
        count = 0
        for store, sku, elapsed, units, flag, value, available, promotion in db.execute(query, (summary["first"],)):
            i, d = keys[store, sku], elapsed//step
            require(elapsed % step == 0 and not present[i, d], "Clock alignment")
            present[i, d] = True
            # A return does not establish a zero sale. Mixed return-flagged net values are excluded.
            if flag != 1 and units >= 0 and (flag != -1 or units == 0):
                sales[i, d] = units
            stock[i, d] = value
            avail[i, d] = available if dataset == "set-a" else (float(value > 0) if value >= 0 else np.nan)
            promo[i, d] = promotion
            count += 1
    require(len(keys) == len(pairs) and count == present.sum(), "Catalog mismatch")
    return History(dataset, doc["sha256"], pairs, days, sales, stock, avail, promo, present)


def held(dataset, key, field):
    value = f"{dataset}/{field}/{key}".encode()
    return int.from_bytes(hashlib.sha256(value).digest()[:4], "big") % 7 == 0


def roll(a, width):
    """Count and sum supported cells in [t+1-width, t]."""
    def rolling(x):
        result = np.cumsum(x, axis=1, dtype="f8")
        result[:, width:] -= result[:, :-width].copy()
        return result.astype("f4")
    return rolling(np.isfinite(a)), rolling(np.nan_to_num(a))


def divide(a, b):
    return np.divide(a, b, out=np.full_like(a, np.nan, dtype="f4"), where=b > 0)


def lag(values, n):
    out = np.full_like(values, np.nan, dtype="f4")
    if n == 0:
        return values.copy()
    out[:, n:] = values[:, :-n]
    return out


def peer_average(pairs, field, sales):
    names = np.array([p[field] for p in pairs])
    _, inverse = np.unique(names, return_inverse=True)
    shape = (int(inverse.max())+1, sales.shape[1])
    total = np.zeros(shape, dtype="f8")
    valid = np.zeros(shape, dtype="i4")
    np.add.at(total, inverse, np.nan_to_num(sales))
    np.add.at(valid, inverse, np.isfinite(sales))
    return divide(total, valid)[inverse]


def smoothing(values, alpha=.15):
    """SES and bias-corrected Croston. Unknown periods neither decay level nor advance the interval."""
    level, croston, last = (np.full_like(values, np.nan) for _ in range(3))
    n = len(values)
    z, gap, s, prior = [np.full(n, np.nan) for _ in range(4)]
    wait = np.zeros(n)
    for t in range(values.shape[1]):
        y = values[:, t]
        known = np.isfinite(y)
        prior[known] = y[known]
        wait[known] += 1
        positive = known & (y > 0)
        for x, update, mask in [(s, y, known), (z, y, positive), (gap, wait, positive)]:
            x[mask] = np.where(np.isnan(x[mask]), update[mask], x[mask] + alpha*(update[mask]-x[mask]))
        wait[positive] = 0
        level[:, t] = s
        last[:, t] = prior
        croston[:, t] = np.where(np.isnan(z), np.where(np.isnan(s), np.nan, 0), (1-alpha/2)*z/gap)
    return level, croston, last


def age(mask):
    index = np.arange(mask.shape[1])[None, :]
    last = np.maximum.accumulate(np.where(mask, index, -1), axis=1)
    return np.where(last < 0, np.nan, index-last).astype("f4")


def features(history, season, mask=None, peer_population=None):
    def seen(values):
        return values if mask is None else np.where(mask, np.nan, values)
    y, stock, flag, promo = map(seen, (history.sales, history.stock, history.available, history.promotion))
    weekday = ((history.days.astype(int) + 3 + 1) % 7).astype("f4")
    if history.dataset == "set-a":
        weekday = ((history.days.astype(int) + 3) // 7 % 52).astype("f4")
    columns = {"now": y, "prior1": lag(y, 1), "prior6": lag(y, 6), "season": lag(y, season-1),
               "nextCalendar": np.broadcast_to(weekday, y.shape), "ageSale": age(y > 0),
               "freshness": age(np.isfinite(y)), "positiveStock": flag, "onHand": stock}
    for w in (7, 28):
        count, total = roll(y, w)
        avg = divide(total, count)
        columns[f"mean{w}"] = avg
        columns[f"count{w}"] = count
        columns[f"variance{w}"] = np.maximum(0, divide(roll(y*y, w)[1], count) - avg**2)
    columns["acceleration"] = columns["mean7"] - lag(columns["mean7"], 7)
    columns["velocity"] = columns["mean7"] - columns["mean28"]
    columns["intermittency"] = divide(roll((y > 0).astype("f4"), 28)[1], columns["count28"])
    columns["zeroAge"] = age(flag == 0)
    columns["unavailableRun"] = np.where(flag == 0, age(flag != 0), 0).astype("f4")
    coverage, n = roll(1-flag, 28)
    columns["availabilityCoverage"] = coverage
    columns["zeroRate"] = divide(n, coverage)
    columns["stockDelta"] = stock - lag(stock, 1)
    columns["cover"] = divide(stock, columns["mean28"])
    a, b = roll(promo, 28)
    columns["promotionShare"] = divide(b, a)
    # A held store/product must not change a fitting row, even through contextual averages.
    peers = y if peer_population is None else np.where(peer_population[:, None], y, np.nan)
    for field, label in enumerate(("store", "article", "category")):
        columns[label+"Mean"] = peer_average(history.pairs, field, peers)
    columns["ses"], columns["sba"], columns["last"] = smoothing(y)
    same = np.stack([lag(y, k*7-1) for k in range(1, 5)])
    columns["weekdayMean"] = divide(np.nansum(same, axis=0), np.isfinite(same).sum(axis=0))
    return columns


def future(values, h):
    """Labels only. No partial outcome window enters scoring or training."""
    count, total = roll(values, h)
    result = np.full_like(values, np.nan)
    result[:, :-h] = np.where(count[:, h:] == h, total[:, h:], np.nan)
    return result


def design(columns, i, t, names):
    return np.column_stack([columns[k][i, t] for k in names]).astype("f4", copy=False)
