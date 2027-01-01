"""Build one verified score block at a time. Only the locked d77 parameters cross releases."""
from __future__ import annotations

from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import tempfile
import time

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

from packages.dataset_manifest.freshretail import DAY, REPO, TRAIN, public_root, digest, require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from packages.dataset_manifest.retail_study import (TRANSFER, code_sha, lt_root, read_locked,
                                                    study_root as allocation_root)
from packages.dataset_manifest.retail_transfer import LT_TYPES, TRAIN_LT
from packages.retail_dashboard.allocation_forecast import input_signature, train_fold
from packages.retail_dashboard.retail_features import Panel, examples, targets
from packages.retail_dashboard.retail_metrics import choose_threshold
from packages.retail_dashboard.retail_models import Predictor
from .inventory_index import publish
from .morning_study import COLUMNS, pack

PLAN_PATH = REPO / 'configs/research/inventory-hourly-windows-v1.json'
LOCK = '992b56f0ac027be52908f4376847478a137071163eecc80f425cf6b413b19392'
require(sha(PLAN_PATH) == LOCK, 'Unregistered hourly windows')
PLAN = json.loads(PLAN_PATH.read_bytes())
require(TRANSFER['revision'] == PLAN['revision'] and TRAIN_LT['sha256'] == PLAN['trainSha256']
        and TRAIN['sha256'] == PLAN['source50K'], 'Input release')
CONTEXT = 28


def hourly_sources():
    path = lt_root() / 'train.parquet'
    for src, ref in [(path, TRAIN_LT), (public_root() / 'train.parquet', TRAIN)]:
        require(not src.is_symlink() and src.is_file() and src.stat().st_size == ref['bytes']
                and sha(src) == ref['sha256'], 'Pinned training partition missing or changed')
    return path


def load_model():
    previous = allocation_root()
    signature = input_signature(77)
    if (previous / 'd77-model.json').exists():
        model = read_locked(previous / 'd77-model.json', signature)
    else:
        # Do not write to a v2 checkout to recreate a missing checkpoint.
        model = train_fold(study_root(), 77, signature)
    primary = model['parameters']['primary']
    require(digest(primary) == PLAN['d77'], 'Unexpected d77')
    return Predictor(primary)


def dates(name):
    a, b = map(np.datetime64, PLAN['windows'][name])
    require((int(a.astype(int))+3) % 7 == 0 and (int((b-a).astype(int))+1) % 7 == 0, 'Incomplete week')
    return np.arange(a-35, b+1)


def panel(path, days):
    file = pq.ParquetFile(path)
    fields = COLUMNS + ['third_category_id']
    require(file.metadata.num_rows == TRAIN_LT['rows'] and
            all(file.schema_arrow.field(k).type == LT_TYPES[k] for k in fields), 'LT schema drift')
    chunks = []
    # Only these date rows are admitted into the score block. Do not read either eval file.
    for batch in file.iter_batches(batch_size=32768, columns=fields, use_threads=False):
        guard()
        require(not any(arr.null_count for arr in batch.columns), 'Null source field')
        dt = pc.cast(batch['dt'], pa.date32()).to_numpy(zero_copy_only=False)
        keep = (dt >= days[0]) & (dt <= days[-1])
        if not keep.any():
            continue
        ids = np.column_stack([batch[k].to_numpy()[keep] for k in ('store_id', 'product_id', 'third_category_id')])
        require(0 <= ids.min() <= ids.max() < 32768, 'Identifier range')
        block = np.zeros(len(ids), dtype=DAY)
        for field, target in [('hours_stock_status', 'stock'), ('hours_sale', 'sale')]:
            col = batch[field]
            require(not col.values.null_count and (np.diff(col.offsets.to_numpy()) == 24).all(), 'LT clock')
            values = col.values.to_numpy().reshape(-1, 24)[keep]
            require(np.isfinite(values).all() and values.min() >= 0, 'Invalid source value')
            if target == 'stock':
                require(values.max() <= 1 and np.array_equal(values[:, 6:22].sum(1),
                        batch['stock_hour6_22_cnt'].to_numpy()[keep]), 'Invalid hourly stock')
            block[target] = values
        chunks.append((ids[:, 0]*32768 + ids[:, 1], (dt[keep]-days[0]).astype(int), ids[:, 2], block))
    packed = np.unique(np.concatenate([c[0] for c in chunks]))
    matrix = np.zeros((len(packed), len(days)), dtype=DAY)
    category = np.full(matrix.shape, -1, dtype='i2')
    for keys, d, cat, rows in chunks:
        i = np.searchsorted(packed, keys)
        matrix[i, d], category[i, d] = rows, cat
    present = category >= 0
    require(present.sum() == sum(len(c[0]) for c in chunks) and present.any(0).all(), 'Duplicate or absent day')
    return packed//32768, packed % 32768, matrix, category


def score_panel(stores, skus, data, categories, model):
    present = categories >= 0
    shape = (len(stores), data.shape[1]-CONTEXT)
    scores = np.full((*shape, 13), -2, dtype='<f4')
    velocity = np.full(shape, np.nan, dtype='f4')
    incidence = np.full(shape, np.nan, dtype='f4')
    for day in range(CONTEXT, data.shape[1]):
        guard()
        col = day-CONTEXT
        ids = np.flatnonzero(present[:, col:day+1].all(1))
        scores[ids, col] = -1
        for start in range(0, len(ids), 1024):
            idx = ids[start:start+1024]
            keys = np.zeros((len(idx), 7), dtype=np.int64)
            keys[:, 1], keys[:, 6] = stores[idx], skus[idx]
            series = data[idx, col:day+1]
            velocity[idx, col] = series['sale'][:, :-1, 6:22].mean((1, 2))
            incidence[idx, col] = series['stock'][:, :-1, 6:22].mean((1, 2))
            rows = examples(Panel(idx, keys, series), 3, CONTEXT, CONTEXT+1)
            if len(rows):
                rows['x'][:, 1] = day % 7
                scores[rows['ordinal'], col, rows['slot']] = model.predict('boost_history', rows['x'])
        values = scores[ids, col]
        require(np.isfinite(values).all() and (values <= 1).all() and np.array_equal(
            values >= 0, data['stock'][ids, day, 6:19] == 0), 'Score coverage')
    return dict(stores=stores, skus=skus, scores=scores, velocity=velocity, incidence=incidence,
                status=data['stock'][:, CONTEXT:, 6:22].copy(), category=categories[:, CONTEXT:].copy())


def prepare(name):
    started = time.perf_counter()
    days = dates(name)
    path = hourly_sources()
    root = study_root()
    marker = root/('hourly-' + name + '.json')
    signature = digest([LOCK, name, input_signature(77), code_sha(__file__)])
    if marker.exists():
        meta = read_locked(marker)
        sig = meta['sha256']
        require(re.fullmatch('[0-9a-f]{64}', sig), 'Invalid score block')
        data = root/('hourly-' + sig + '.npz')
        if meta['signature'] == signature and not data.is_symlink() and data.is_file() and sha(data) == sig:
            with np.load(data, allow_pickle=False) as cache:
                return meta, dict(cache)
    reserve(660_000_000)
    model = load_model()
    stores, skus, matrix, category = panel(path, days)
    duration = time.perf_counter()-started
    arrays = score_panel(stores, skus, matrix, category, model)
    scores = arrays['scores']
    meta = dict(name=name, signature=signature, first=str(days[35]), last=str(days[-1]),
                rawSkuDays=int((category[:, 35:] >= 0).sum()), eligibleSkuDays=int((scores[:, 7:, 0] >= -1).sum()),
                forecasts=int((scores[:, 7:] >= 0).sum()), prepareSeconds=duration,
                scoreSeconds=time.perf_counter()-started-duration)
    with tempfile.NamedTemporaryFile(dir=root, suffix='.part', delete=False) as f:
        np.savez_compressed(f, **arrays)
    temp = Path(f.name)
    checksum = sha(temp)
    data = root/('hourly-' + checksum + '.npz')
    if not data.exists():
        os.link(temp, data)
    require(not data.is_symlink() and sha(data) == checksum, 'Stored score block drift')
    temp.unlink()
    meta.update(sha256=checksum, bytes=data.stat().st_size)
    publish(marker, meta)
    return meta, arrays


@dataclass
class Task:
    store: int
    keys: np.ndarray
    prior: np.ndarray
    values: np.ndarray
    status: np.ndarray
    dates: list[str]
    threshold: float
    velocity: np.ndarray
    incidence: np.ndarray
    category: np.ndarray

    def message(self):
        return json.dumps(dict(store=self.store, keys=self.keys.tolist(), threshold=self.threshold,
                               days=self.dates, prior=pack(self.prior), scores=pack(self.values), nPrior=len(self.prior)))

    @property
    def active(self):
        return self.values[:, 0] != -2


def weeks(name, block):
    stores, skus, scores = (block[k] for k in ('stores', 'skus', 'scores'))
    days = dates(name)[CONTEXT:]
    stock = block['status']
    for d in range(7, len(days), 7):
        guard()
        prior = scores[:, d-7:d]
        complete = (prior >= -1).all((1, 2))
        calibration = complete & (stores % 13 == 3)
        valid = prior[calibration] >= 0
        require(valid.any(), 'Empty preceding calibration week')
        cut = choose_threshold(targets(stock[calibration, d-7:d], 3)[valid], prior[calibration][valid])
        current = scores[:, d:d+7]
        active = (current[:, :, 0] != -2).any(1)
        week = days[d:d+7].astype(str).tolist()
        tasks = []
        for key in np.unique(stores[active]):
            ids = (stores == key) & active
            history = prior[(stores == key) & complete]
            values = current[ids].transpose(1, 2, 0)
            labels = stock[ids, d:d+7].transpose(1, 2, 0)
            labels = np.where(values[:, :1] == -2, 2, labels)
            tasks.append(Task(int(key), skus[ids], history, values, labels, week, cut,
                              *(block[k][ids, d:d+7].T for k in ('velocity', 'incidence', 'category'))))
        yield tasks


if __name__ == '__main__':
    print(prepare('development')[0])
