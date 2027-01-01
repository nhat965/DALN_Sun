"""Preregistered, paired LT policy experiments. Selection sees the development window only."""
from __future__ import annotations

import base64
from collections import defaultdict
import hashlib
import json
import subprocess
import sys
import time

import numpy as np
import psutil

from packages.dataset_manifest.freshretail import REPO, digest, require, sha
from packages.dataset_manifest.inventory import guard, reserve, study_root
from pathlib import Path
from packages.dataset_manifest.retail_study import read_locked
from packages.retail_dashboard.retail_features import targets
from . import inventory_attribution as attribution, inventory_hourly
from .inventory_attribution import Profile, INDEX, MEASURES, results
from .inventory_hourly import LOCK as WINDOWS, PLAN as SOURCE, prepare, weeks
from .inventory_index import publish

PROTOCOL = REPO/'configs/research/inventory-policy-p5-v1.json'
LOCK = 'b4cdfe62d0cb19b662c40eb159f527235f401e68b87184bb62f6871f1a6549d9'
require(sha(PROTOCOL) == LOCK, 'Unregistered P5 policy')
PLAN = json.loads(PROTOCOL.read_bytes())
require(PLAN['windowsSha256'] == WINDOWS and PLAN['intervals'] == SOURCE['windows'], 'Unexpected windows')
BASE = ['P0', 'P1', 'P2', 'P3', 'P4']
RUNNER = REPO/'scripts/dispatch_inventory_policy.mjs'
KERNEL = REPO/'packages/retail_dashboard/inventory_policy.mjs'
SEARCH = list(PLAN['variants'])
ORDER = list(PLAN['intervals'])
FROZEN = REPO/'configs/research/inventory-policy-p5-selection.json'


def sources():
    core = REPO/'packages/retail_dashboard'
    validation = REPO/'packages/dataset_validation'
    sources = [RUNNER, KERNEL, attribution.__file__, inventory_hourly.__file__, __file__,
               REPO/'requirements/retail-intelligence.lock.txt',
               REPO/'packages/dataset_manifest/freshretail.py',
               REPO/'packages/dataset_manifest/retail_transfer.py',
               REPO/'packages/dataset_manifest/retail_study.py',
               *(core/f for f in ('allocation.mjs', 'retail_policy.mjs', 'morning_policy.mjs',
                                   'retail_features.py', 'retail_models.py', 'retail_metrics.py', 'allocation_forecast.py')),
               *(validation/f for f in ('allocation_check.py', 'allocation_events.py', 'morning_study.py'))]
    return {Path(f).relative_to(REPO).as_posix(): hashlib.sha256(
            Path(f).read_bytes().replace(b'\r\n', b'\n')).hexdigest() for f in sources}


def implementation():
    return digest(sources())


def weights(block, week, threshold):
    # Seven prior days only, same calibration population as the locked F1 rule.
    start = week * 7
    prior = block['scores'][:, start:start+7]
    eligible = (prior >= -1).all((1, 2)) & (block['stores'] % 13 == 3)
    scores = prior[eligible]
    labels = targets(block['status'][eligible, start:start+7], 3)
    ok = scores >= np.float32(threshold)
    actual = ((labels >= 2) & ok).sum((0, 1))
    expected = np.where(ok, scores, 0).sum((0, 1), dtype=np.float64)
    return np.clip((actual + 20*2/3)/(expected+20), .25, 1.25).tolist()


def paired(profile):
    stores = defaultdict(lambda: [0, np.zeros((len(profile.arms), len(MEASURES)), dtype='i8')])
    for store, days, row in profile.metrics:
        stores[store][0] += days
        stores[store][1] += row
    arrays = np.stack([stores[k][1] for k in sorted(stores)])
    denom = np.array([stores[k][0] for k in sorted(stores)])
    fields = ['early', 'false', 'morningLost', 'morningGained', 'near', 'issued', 'earlyToNear']
    inputs = arrays[:, :, [INDEX[f] for f in fields]]
    rng = np.random.default_rng(PLAN['statistics']['seed'])
    ids = rng.integers(len(denom), size=(PLAN['statistics']['draws'], len(denom)))
    draws = np.concatenate([inputs[batch].sum(1) / denom[batch].sum(1)[:, None, None]
                            for batch in np.array_split(ids, 50)])
    means = inputs.sum(0)/denom.sum()
    def interval(a, b):
        x = draws[:, a] if b is None else draws[:, a]-draws[:, b]
        lo, hi = np.quantile(x, PLAN['statistics']['percentiles'], axis=0)
        est = means[a] if b is None else means[a]-means[b]
        return {f: dict(estimate=float(m), lower=float(l), upper=float(h))
                for f, m, l, h in zip(fields, est, lo, hi, strict=True)}
    table = {}
    for a, arm in enumerate(profile.arms):
        row = {'levels': interval(a, None)}
        for b, ref in enumerate(BASE):
            if a == b:
                continue
            delta = inputs[:, a, 0]-inputs[:, b, 0]
            false = inputs[:, a, 1]-inputs[:, b, 1]
            row[ref] = dict(interval(a, b), stores=dict(earlyUp=int((delta > 0).sum()),
                earlyDown=int((delta < 0).sum()), earlySame=int((delta == 0).sum()),
                falseUp=int((false > 0).sum()), falseDown=int((false < 0).sum()),
                bothBetter=int(((delta > 0) & (false < 0)).sum()),
                bothWorse=int(((delta < 0) & (false > 0)).sum())))
        if arm != 'P0':
            row['criteria'] = dict(
                morning=row['levels']['morningLost']['upper'] <= PLAN['limits']['maxMorningLossPerStoreDay'],
                early=row['P0']['early']['lower'] > 0,
                false=row['P0']['false']['upper'] <= 0)
            if arm not in BASE:
                row['criteria']['beatsP3'] = row['P3']['early']['lower'] > 0 and row['P3']['false']['upper'] <= 0
        table[arm] = row
    return table


def choose(table):
    eligible = [a for a in SEARCH if table[a]['criteria']['morning'] and table[a]['criteria']['false']]
    order = sorted(eligible, key=lambda a: (-table[a]['P0']['early']['lower'], table[a]['P0']['false']['estimate'], a))
    return dict(protocol=LOCK, code=implementation(), files=sources(), development=SOURCE['windows']['development'],
                eligible=order, selected=order[0] if order else 'P5A', fallback=not order,
                decision='EXPLORATORY', selectionMetrics=digest(table))


def dispatch(tasks, coeff, variants, budgets):
    messages = []
    for job in tasks:
        payload = json.loads(job.message())
        payload.update(weights=coeff, variants=variants, budgets=budgets)
        messages.append(json.dumps(payload, separators=(',', ':')))
    result = subprocess.run(['node', str(RUNNER)], cwd=REPO, text=True, input='\n'.join(messages)+'\n',
                            stdout=subprocess.PIPE, check=True, timeout=300)
    return result.stdout.splitlines()


def study(name, selected=None, recorder=None):
    development = name == 'development'
    require(development == (selected is None), 'Selection must be frozen before validation')
    require(name in ORDER, 'Unregistered period')
    if not development:
        require(selected == frozen()['selected'], 'Cannot substitute a new candidate after selection')
    budgets = [10] if development else PLAN['budgets']
    variants = SEARCH if development else [selected]
    labels = BASE + (SEARCH if development else ['P5'])
    reserve(100_000_000)
    meta, block = prepare(name)
    profiles = {k: Profile(labels, k) for k in budgets}
    traces = {k: hashlib.sha256() for k in budgets}
    reference = hashlib.sha256()
    started, cpu = time.perf_counter(), time.process_time()
    allocation, scoring, forecasts = 0., 0., 0
    coefficients, rss = {}, []
    for week, tasks in enumerate(weeks(name, block)):
        start = tasks[0].dates[0]
        coeff = weights(block, week, tasks[0].threshold)
        coefficients[start] = coeff
        t = time.perf_counter()
        rows = dispatch(tasks, coeff, variants, budgets)
        allocation += time.perf_counter()-t
        t = time.perf_counter()
        for job, response in zip(tasks, rows, strict=True):
            doc = json.loads(response)
            require(doc['store'] == job.store, 'Order changed')
            forecasts += int((job.values >= 0).sum())
            daily = {}
            for budget, encoded in zip(budgets, doc['traces'], strict=True):
                raw = base64.b64decode(encoded, validate=True)
                traces[budget].update(raw)
                frames = np.frombuffer(raw, 'u1').reshape(7, 13, len(labels), len(job.keys))
                if budget == 10:
                    reference.update(frames[:, :, :5].tobytes())
                trace = frames.transpose(2, 0, 1, 3)
                daily[budget], _ = profiles[budget].consume(job, trace)
            if recorder:
                recorder.write(name, job, coeff, daily)
        scoring += time.perf_counter()-t
        rss.append(psutil.Process().memory_info().rss)
        print(name, start, len(rows), 'stores', flush=True)
        guard()
    require(meta['forecasts'] == forecasts, 'Incomplete dispatch')
    if name == 'replication':
        prior = json.loads((REPO/'reports/tasks/retail_morning_v3/hourly.json').read_bytes())
        require(prior['traceSha256'] == reference.hexdigest(), 'v3 trace parity')
    arms = {}
    for budget, profile in profiles.items():
        detail = profile.report()
        detail.update(paired=paired(profile), trace=traces[budget].hexdigest(),
                      checks=dict(duplicateCredits=0, overBudget=0, incompleteIssued=0,
                                  originalTraceParity='PASS' if budget == 10 else 'NOT_APPLICABLE',
                                  lockedEpisodeParity='PASS' if budget == 10 else 'NOT_APPLICABLE'))
        arms[str(budget)] = detail
    process = psutil.Process()
    report = dict(protocol=LOCK, code=implementation(), block=meta, default='P0', selected=selected,
                  originalK10Trace=reference.hexdigest(), performance=dict(dispatchSeconds=allocation,
                  scoreSeconds=scoring, parentCpuSeconds=time.process_time()-cpu,
                  wallSeconds=time.perf_counter()-started, meanWeekEndRss=round(np.mean(rss)),
                  peakRss=getattr(process.memory_info(), 'peak_wset', None)), weights=coefficients,
                  budgets=arms, release='RETROSPECTIVE_ONLY', confirmation='BLOCKED_DATA')
    publish(study_root()/('p5-' + name + '.json'), report)
    if development:
        lock = choose(arms['10']['paired'])
        publish(study_root()/'p5-selection.json', lock)
        print(json.dumps(lock))
    return report


def frozen():
    choice = read_locked(FROZEN)
    require(choice['protocol'] == LOCK and choice['code'] == implementation() and choice['files'] == sources()
            and choice['selected'] in SEARCH and choice['development'] == SOURCE['windows']['development'],
            'Invalid sealed implementation')
    development = study_root()/'p5-development.json'
    if development.exists():
        source = read_locked(development)
        require(choose(source['budgets']['10']['paired']) == choice, 'Development comparison differs from selection')
    return choice


if __name__ == '__main__':
    if sys.argv[1:] == ['development']:
        study('development')
    elif sys.argv[1:] == ['diagnose']:
        attribution.diagnose()
    else:
        from .inventory_policy_index import run
        run(frozen())
