"""One frozen holdout. Bounded panel blocks in, compact per-SKU score vectors out."""
import os
import sqlite3
import tempfile
import time
from collections import Counter
from pathlib import Path

import numpy as np
import psutil

from packages.dataset_manifest.freshretail import (
    DAYS, EVAL, HOURS, PAIRS, REV, RISK_FORMAT, TRAIN_DAYS, batches, require, reserve, sha, write_json,
)
from .retail_features import FEATURES, HORIZONS, PLAN, Panel, examples
from .retail_metrics import clustered_ci, slices, summarize
from .retail_models import NAMES, Predictor
from .retail_training import load_locked

SCORE = np.dtype([('ordinal', '<i4'), ('store', '<i2'), ('sku', '<i2'), ('category', '<i2'),
                  ('day', 'u1'), ('slot', 'u1'), ('lead', 'i1'), ('activity', 'u1'),
                  ('speed', '<f4'), ('zero', '?'), ('accelerating', '?'), ('recovered', '?'),
                  ('discounted', '?'), ('p', '<f4', len(NAMES))])


def transfer(rows, predictions, panel, start):
    q = np.empty(len(rows), dtype=SCORE)
    for k in ('ordinal', 'store', 'sku', 'category', 'day', 'slot', 'lead', 'activity'):
        q[k] = rows[k]
    x = rows['x']
    q['p'] = predictions
    q['speed'] = x[:, FEATURES.index('priorMean7')]
    q['zero'] = x[:, FEATURES.index('sale')] == 0
    q['accelerating'] = (x[:, FEATURES.index('velocity')] > 0) & (x[:, FEATURES.index('acceleration')] > 0)
    q['recovered'] = x[:, FEATURES.index('sinceOut')] == 1
    q['discounted'] = panel.values['discount'][rows['ordinal']-start, rows['day']] < 1
    return q


def episode_scope(status, h):
    """Count all runs, any preceding valid origin, and left-censored starts independently."""
    events = (status == 1)
    events[:, :, 1:] &= status[:, :, :-1] == 0
    any_origin = np.zeros_like(events)
    if h == 16:
        any_origin[:, 1:, :] = (status[:, :-1, -1:] == 0)
    else:
        for step in range(1, h+1):
            any_origin[:, :, step:16-h+step] |= status[:, :, :16-h] == 0
    return Counter(allEpisodes=int(events.sum()), leftCensored=int(events[:, :, 0].sum()),
                   anyOrigin=int((events & any_origin).sum()))


def predict_block(panel, h, predictor, lock, timings):
    rows = examples(panel, h, TRAIN_DAYS, DAYS)
    x = np.ascontiguousarray(rows['x'])
    predictions = np.empty((len(rows), len(NAMES)), dtype=np.float32)
    for j, name in enumerate(NAMES):
        start = time.perf_counter()
        predictions[:, j] = predictor.predict(name, x)
        timings[name].append([len(rows), time.perf_counter()-start])
    require(np.all((predictions >= 0.) & (predictions <= 1.)), "Invalid forecast")
    # Keep scores for the last unlabelled next-day horizon, exclude only from metrics.
    pair = rows['ordinal']-panel.ordinal[0]
    day = rows['day']-TRAIN_DAYS
    scores = np.full((len(panel.ordinal), EVAL['days'], 16), -1., dtype='<f4')
    scores[pair, day, rows['slot']] = predictions[:, NAMES.index(lock['name'])]
    out = transfer(rows, predictions, panel, panel.ordinal[0])
    return scores, out[out['lead'] >= 0]


def evaluate(root):
    started, proc = time.perf_counter(), psutil.Process()
    cpu_start = proc.cpu_times()
    reserve(root, 195_000_000)
    training, model = load_locked(root)
    digest = training['artifactSha256']
    output = {'schemaVersion': RISK_FORMAT, 'revision': REV, 'modelVersion': PLAN['id']+'-'+digest[:12],
              'artifactSha256': digest, 'protocolSha256': training['protocolSha256'],
              'split': 'eval', 'start': EVAL['start'], 'days': EVAL['days'], 'horizons': {}}
    cube = np.empty((PAIRS, EVAL['days'], 16, len(HORIZONS)), dtype='<f4')
    peak = 0
    for column, h in enumerate(HORIZONS):
        key = str(h)
        lock = training['selection'][key]
        predictor = Predictor(model['horizons'][key])
        size = 1 if h == 16 else 16-h
        # One horizon at a time. 5.25M rows at most, no raw feature cache.
        collected = np.empty(PAIRS*EVAL['days']*size, dtype=SCORE)
        count = 0
        scope = Counter()
        timings = {k: [] for k in NAMES}
        for off, ids, blocks, _ in batches(root):
            panel = Panel(off+np.arange(len(ids)), ids, np.concatenate(blocks, axis=1))
            scores, outcomes = predict_block(panel, h, predictor, lock, timings)
            cube[off:off+len(ids), :, :, column] = scores
            collected[count:count+len(outcomes)] = outcomes
            count += len(outcomes)
            scope.update(episode_scope(blocks[1]['stock'][:, :, HOURS], h))
        collected = collected[:count]
        selected = lock['name']
        results, performance = {}, {}
        store_days = int(len(np.unique(collected['store'])))*(EVAL['days']-int(h == 16))
        for j, name in enumerate(NAMES):
            times = np.asarray(timings[name])
            performance[name] = {'batches': len(times), 'rows': int(times[:, 0].sum()),
                                 'seconds': float(times[:, 1].sum()), 'millisecondsP50P95P99':
                                     np.quantile(times[:, 1]*1000, [.5, .95, .99]).tolist()}
            p = collected['p'][:, j].copy()
            th = lock['thresholds'][name]
            m = summarize(collected, p, th, h, store_days)
            m['coverageOfAnyOrigin'] = m['warnedEvents']/scope['anyOrigin']
            m['coverageOfAllRuns'] = m['warnedEvents']/scope['allEpisodes']
            if name == selected:
                m['storeBootstrap95'] = clustered_ci(collected, p, th)
                if h == PLAN['primaryHorizon']:
                    output['cohorts'] = slices(collected, p, th, model['fitKeys'])
            results[name] = m
            peak = max(peak, proc.memory_info().rss, getattr(proc.memory_info(), 'peak_wset', 0))
            print('Final', h, name, m['n'], 'AP', round(m['prAuc'], 6), 'F1', round(m['f1'], 6), flush=True)
        eligible = results[selected]['eligibleEvents']
        require(eligible <= scope['anyOrigin'] <= scope['allEpisodes'], 'Inconsistent episode denominator')
        scope.update(firstReachable=eligible, additionalEvents=scope['anyOrigin']-eligible,
                     noEligibleOrigin=scope['allEpisodes']-scope['anyOrigin'])
        output['horizons'][key] = {'chosen': selected, 'scores': results, 'inference': performance, 'events': dict(scope)}
        del collected, predictor, p
    with tempfile.NamedTemporaryFile(dir=root, suffix='.part', delete=False) as f:
        partial = Path(f.name)
    db = sqlite3.connect(partial)
    with db:
        db.execute("CREATE TABLE risk(ordinal INTEGER PRIMARY KEY, scores BLOB NOT NULL)")
        db.executemany("INSERT INTO risk VALUES (?,?)", ((i, v.tobytes()) for i, v in enumerate(cube)))
    db.close()
    path = root / "risk.sqlite"
    os.replace(partial, path)
    cpu = proc.cpu_times()
    output.update(index={'name': path.name, 'sha256': sha(path), 'bytes': path.stat().st_size,
                         'layout': '<f4 [7,16,4]', 'horizons': list(HORIZONS), 'missing': -1},
                  seconds=time.perf_counter()-started, peakResidentBytes=peak,
                  cpuSeconds=cpu.user+cpu.system-cpu_start.user-cpu_start.system)
    write_json(root / 'evaluation.json', output)
    return output
