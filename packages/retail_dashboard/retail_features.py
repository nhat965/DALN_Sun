"""Historical features for publisher stockout risk. No timestamps from the host clock."""
import json
from dataclasses import dataclass

import numpy as np

from packages.dataset_manifest.freshretail import (
    DAY, HOURS, PAIRS, REPO, REV, TRAIN, TRAIN_DAYS, batches, require, verify_file,
)

PROTOCOL = REPO / 'configs/research/freshretailnet-risk-1.json'
PLAN = json.loads(PROTOCOL.read_text('utf8'))
require(PLAN['datasetRevision'] == REV, 'Protocol revision')
HORIZONS = tuple(PLAN['horizons'])
SEED = PLAN['seed']
SHORT = ('slot', 'weekday', 'sale', 'lag1', 'lag2', 'velocity', 'acceleration', 'mean3',
         'std3', 'sinceSale', 'sinceOut', 'salesToDate', 'priorOutToday')
FEATURES = SHORT + ('priorMean7', 'sameSlotSale7', 'sameSlotOut7', 'stockoutRate7',
                    'priorMean28', 'sameSlotOut28', 'stockoutRate28', 'priorDayOut',
                    'sameSlotSaleYesterday', 'salesVsUsual', 'stockoutStarts7', 'pairRisk', 'slotRisk')
ROW = np.dtype([('ordinal', '<i4'), ('store', '<i2'), ('sku', '<i2'), ('category', '<i2'),
                ('day', 'u1'), ('slot', 'u1'), ('lead', 'i1'), ('activity', 'u1'),
                ('x', '<f4', len(FEATURES))])


@dataclass
class Panel:
    ordinal: np.ndarray
    keys: np.ndarray
    values: np.ndarray

    def select(self, mask):
        return Panel(self.ordinal[mask], self.keys[mask], self.values[mask])


def partitions(root):
    """Use only train IDs, before loading an outcome. No random time split."""
    f = verify_file(root, TRAIN)
    ids = np.concatenate([np.column_stack([b[k].to_numpy()[::TRAIN_DAYS] for k in ('store_id', 'product_id')])
                         for b in f.iter_batches(batch_size=500*TRAIN_DAYS, columns=['store_id', 'product_id'])])
    require(ids.shape == (PAIRS, 2), 'Unexpected training cardinality')
    stores, skus = ids.T
    pool = np.flatnonzero((stores % 11 != 0) & (skus % 11 != 0))
    fit = np.sort(np.random.default_rng(SEED).choice(pool, PLAN['fitPairs'], replace=False))
    validation = np.flatnonzero(stores % 13 == 3)
    return fit, validation


def training_data(root):
    fit, validation = partitions(root)
    use = np.union1d(fit, validation)
    data = np.empty((len(use), TRAIN_DAYS), dtype=DAY)
    keys = np.empty((len(use), 7), dtype=np.int64)
    for off, scope, (values,), _ in batches(root, include_eval=False):
        lo, hi = np.searchsorted(use, [off, off+len(scope)])
        idx = use[lo:hi] - off
        keys[lo:hi] = scope[idx]
        data[lo:hi] = values[idx]
    panel = Panel(use, keys, data)
    return panel.select(np.searchsorted(use, fit)), panel.select(np.searchsorted(use, validation))


def targets(status, horizon):
    """Lead to the first positive future bucket. -1 denotes incomplete follow-up.

    X is assembled separately. Known target counts for history are shifted by
    complete days, never by the index of an overlapping forecast origin.
    """
    require(horizon in HORIZONS, 'Unknown horizon')
    n, days, slots = status.shape
    shape = (n, days, 16 - horizon if horizon != 16 else 1)
    lead = np.zeros(shape, dtype=np.int8)
    if horizon == 16:
        lead[:, -1] = -1
        later = status[:, 1:]
        lead[:, :-1, 0] = np.where(later.any(2), later.argmax(2) + 1, 0)
        lead[:, :-1, 0][np.any(later > 1, axis=2)] = -1
    else:
        for step in range(horizon, 0, -1):
            future = status[:, :, step:slots-horizon+step]
            lead[(future == 1) & (lead != -1)] = step
            lead[future > 1] = -1
    return lead


def _lag_sum(array, i, d, length, slot=None):
    # Leading zero is important. All bounds exclude d, including at day zero.
    sums = np.cumsum(array, axis=1, dtype=np.float64)
    sums = np.pad(sums, [(0, 0), (1, 0)] + [(0, 0)] * (array.ndim-2))
    extra = () if slot is None else (slot,)
    return sums[(i, d, *extra)] - sums[(i, np.maximum(0, d-length), *extra)]


def examples(panel, horizon, start, stop, fitting=False):
    """Yield origins only when current stock is known available. No future-dependent selection."""
    require(1 <= start < stop <= panel.values.shape[1], 'Invalid date interval')
    b = panel.values[:, :stop]
    status = b['stock'][:, :, HOURS]
    sales = b['sale'][:, :, HOURS]
    lead = targets(status, horizon)
    width = lead.shape[2]
    origin = status[:, :, -1:] if horizon == 16 else status[:, :, :width]
    eligible = origin[:, start:stop] == 0
    # Interleave fitting dates across pairs to stay within the CPU memory budget.
    # Retain every eligible validation and test origin.
    if fitting and horizon != 16:
        eligible &= ((np.arange(start, stop)[None, :] + panel.ordinal[:, None]) % 3 == 0)[:, :, None]
    i, d, j = np.nonzero(eligible)
    d += start
    h = (j + 15) if horizon == 16 else j
    out = np.empty(len(i), dtype=ROW)
    out['ordinal'], out['store'], out['sku'], out['category'] = (
        panel.ordinal[i], panel.keys[i, 1], panel.keys[i, 6], panel.keys[i, 5])
    out['day'], out['slot'] = d, h
    # Outcome and promotion are solely evaluation metadata.
    out['lead'], out['activity'] = lead[i, d, j], b['activity'][i, d]
    v = sales[i, d, h]
    lag1 = np.where(h >= 1, sales[i, d, np.maximum(h-1, 0)], 0.)
    lag2 = np.where(h >= 2, sales[i, d, np.maximum(h-2, 0)], 0.)
    n = np.minimum(3, h+1)
    mean = (v+lag1+lag2) / n
    sd = np.sqrt(np.maximum(0., (v*v+lag1*lag1+lag2*lag2)/n - mean*mean))
    slots = np.arange(16, dtype=np.int8)

    def since(mask):
        last = np.maximum.accumulate(np.where(mask, slots, -1), axis=2)[i, d, h]
        return np.where(last >= 0, h-last, 17)

    sofar = sales.cumsum(2)[i, d, h]
    prev_out = status.cumsum(2)[i, d, h]
    a7, a28 = np.minimum(d, 7), np.minimum(d, 28)
    per_day = sales.mean(2)
    out_rate = status.mean(2)
    mean7 = _lag_sum(per_day, i, d, 7) / a7
    mean28 = _lag_sum(per_day, i, d, 28) / a28
    starts = (status[:, :, 0] == 1) + ((status[:, :, 1:] == 1) & (status[:, :, :-1] == 0)).sum(2)
    # At the close, yesterday's next-day outcome has just matured. Use an
    # extra day of embargo for this horizon, even at that boundary.
    hist_day = d - int(horizon == 16)
    known = (origin == 0) & (lead >= 0)
    hits = known & (lead > 0)
    pair_n = _lag_sum(known.sum(2), i, hist_day, 28)
    pair_y = _lag_sum(hits.sum(2), i, hist_day, 28)
    slot_n = _lag_sum(known, i, hist_day, 28, j)
    slot_y = _lag_sum(hits, i, hist_day, 28, j)
    prior = (pair_y + .5)/(pair_n + 1)
    x = [h, (d+3) % 7, v, lag1, lag2, v-lag1, v-2*lag1+lag2, mean, sd,
         since(sales > 0), since(status == 1), sofar, prev_out, mean7,
         _lag_sum(sales, i, d, 7, h)/a7, _lag_sum(status, i, d, 7, h)/a7,
         _lag_sum(out_rate, i, d, 7)/a7, mean28, _lag_sum(status, i, d, 28, h)/a28,
         _lag_sum(out_rate, i, d, 28)/a28, out_rate[i, d-1], sales[i, d-1, h],
         sofar / ((h+1)*mean7 + .05), _lag_sum(starts, i, d, 7), prior,
         (slot_y + 4*prior)/(slot_n+4)]
    for k, col in enumerate(x):
        out['x'][:, k] = col
    require(len(x) == len(FEATURES) and np.isfinite(out['x']).all(), 'Invalid features')
    return out


def assemble(panel, horizon, start, stop, fitting=False):
    """Materialize only fit/validation subsets. Final predictions are streamed."""
    parts = []
    for offset in range(0, len(panel.ordinal), 96):
        block = panel.select(slice(offset, offset+96))
        rows = examples(block, horizon, start, stop, fitting)
        parts.append(rows[rows['lead'] >= 0])
    return np.concatenate(parts)
