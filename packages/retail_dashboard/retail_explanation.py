"""Local TreeSHAP explanations for above-threshold three-hour forecast origins.

Include all threshold crossings before overlap suppression or daily capacity.
Contributions add in LightGBM raw margin (log odds). They neither estimate
causal effects nor change a threshold, a forecast, or a decision.
"""
import json
import os
import sqlite3
import tempfile
import time
from pathlib import Path

import numpy as np
from scipy.special import expit

from packages.dataset_manifest.freshretail import (
    DAYS, EVAL, REV, TRAIN_DAYS, batches, require, reserve, sha, write_json,
)
from .retail_features import FEATURES, PLAN, Panel, examples
from .retail_models import Predictor
from .retail_training import load_locked

SCHEMA = 'freshretailnet.contributions.v1'


def pack(values, contributions, scores):
    require(contributions.shape == (len(scores), len(FEATURES)+1) and np.isfinite(contributions).all(),
            'Invalid tree attribution')
    delta = contributions[:, :-1]
    top = np.argsort(-np.abs(delta), axis=1, kind='stable')[:, :3]
    important = np.take_along_axis(delta, top, axis=1)
    record = np.empty((len(scores), 12), dtype='<f4')
    record[:, 0] = scores
    record[:, 1] = contributions[:, -1]
    record[:, 2] = delta.sum(1)-important.sum(1)
    record[:, 3::3] = top
    record[:, 4::3] = np.take_along_axis(values, top, axis=1)
    record[:, 5::3] = important
    require(np.isfinite(record).all(), 'Non-finite local explanation')
    reconstructed = expit(record[:, [1, 2, 5, 8, 11]].sum(1, dtype=np.float64))
    error = float(np.max(np.abs(reconstructed-scores), initial=0.))
    require(error < 1e-6, 'Local contribution sum disagrees with frozen score')
    return record, error


def explain(root: Path):
    reserve(root, 95_000_000)
    start = time.perf_counter()
    report, model = load_locked(root)
    study = json.loads((root/'evaluation.json').read_text('utf8'))
    file = root / 'risk.sqlite'
    require(study['revision'] == REV and PLAN['primaryHorizon'] == 3 and
            study['artifactSha256'] == report['artifactSha256'] and
            study['protocolSha256'] == report['protocolSha256'] and
            study['index']['horizons'] == [1, 3, 6, 16] and
            not file.is_symlink() and sha(file) == study['index']['sha256'], 'Unverified score input')
    primary = study['horizons']['3']
    lock = report['selection']['3']
    method = lock['name']
    require(primary['chosen'] == method == 'boost_history', 'Attribution requires the locked historical tree')
    threshold = lock['thresholds'][method]
    require(primary['scores'][method]['threshold'] == threshold, 'Threshold mismatch')
    tree = Predictor(model['horizons']['3']).trees[method]
    with tempfile.NamedTemporaryFile(dir=root, suffix='.part', delete=False) as f:
        partial = Path(f.name)
    source = sqlite3.connect(file.as_uri() + '?mode=ro', uri=True)
    output = sqlite3.connect(partial)
    rows = 0
    max_error = seconds = 0.
    top = np.zeros(len(FEATURES), dtype=np.int64)
    try:
        source.execute("PRAGMA trusted_schema=OFF")
        output.execute('CREATE TABLE explanations (ordinal INTEGER, slot INTEGER, payload BLOB NOT NULL, '
                       'PRIMARY KEY(ordinal,slot)) WITHOUT ROWID')
        with output:
            for off, ids, blocks, _ in batches(root):
                series = Panel(off+np.arange(len(ids)), ids, np.concatenate(blocks, axis=1))
                data = examples(series, 3, TRAIN_DAYS, DAYS)
                blobs = source.execute('SELECT ordinal, scores FROM risk WHERE ordinal>=? AND ordinal<? ORDER BY ordinal',
                                       (off, off+len(ids))).fetchall()
                require([k for k, _ in blobs] == list(range(off, off+len(ids))), 'Missing score vector')
                scores = np.frombuffer(b''.join(v for _, v in blobs), '<f4').reshape(len(ids), EVAL['days'], 16, 4)
                day = data['day']-TRAIN_DAYS
                p = scores[data['ordinal']-off, day, data['slot'], 1]
                require(np.all((p >= 0) & (p <= 1)), 'Expected valid three-hour scores')
                keep = p >= np.float32(threshold)
                if not keep.any():
                    continue
                features = data['x'][keep]
                t0 = time.perf_counter()
                contributions = tree.predict(features, pred_contrib=True, num_threads=3)
                seconds += time.perf_counter()-t0
                packed, err = pack(features, contributions, p[keep])
                max_error = max(max_error, err)
                rows += len(packed)
                top += np.bincount(packed[:, 3].astype(int), minlength=len(FEATURES))
                slots = day[keep]*16+data['slot'][keep]
                output.executemany('INSERT INTO explanations VALUES (?,?,?)',
                                   ((int(o), int(j), v.tobytes()) for o, j, v in
                                    zip(data['ordinal'][keep], slots, packed, strict=True)))
            require(rows == primary['scores'][method]['alerts'] and rows > 0, 'Incomplete attribution')
    finally:
        source.close()
        output.close()
    path = root / 'explanations.sqlite'
    os.replace(partial, path)
    result = dict(schemaVersion=SCHEMA, mode='RESEARCH_ONLY', revision=REV, split='eval',
                  riskIndex=study['index']['sha256'], method=method, modelSha256=lock['modelSha256'],
                  threshold=threshold, horizon=3, signals=rows, features=list(FEATURES),
                  units='log_odds', algorithm='LightGBM pred_contrib, TreeSHAP',
                  scope='Top 3 absolute terms per above-threshold origin. Other terms combined. No causal interpretation.',
                  layout='<f4 [score,base,remaining,(featureIndex,value,contribution)*3]',
                  index=dict(name=path.name, bytes=path.stat().st_size, sha256=sha(path)),
                  largestTermFrequency=dict(zip(FEATURES, top.tolist(), strict=True)), maxProbabilityError=max_error,
                  attributionSeconds=seconds, seconds=time.perf_counter()-start)
    write_json(root / 'explanations.json', result)
    return result
