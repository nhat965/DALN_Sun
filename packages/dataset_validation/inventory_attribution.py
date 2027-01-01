"""Post-decision attribution. Pair identical onsets, not just counts of alerts."""
from __future__ import annotations

import base64
from collections import defaultdict
import json
import subprocess
import time

import numpy as np

from packages.dataset_manifest.freshretail import REPO, require
from packages.dataset_manifest.inventory import study_root
from .allocation_check import first_label, HELD, EXHAUSTED, COOL, ISSUED, LOW
from .allocation_events import adjudicate, FIELDS
from .inventory_hourly import prepare, weeks
from .inventory_index import publish


MEASURES = ('issued', 'early', 'near', 'false', 'episodes', 'modelBelow', 'cooldownOnly', 'exhausted',
            'deferred', 'lostEarly', 'gainedEarly', 'morningLost', 'morningGained', 'earlyToNear',
            'nearToEarly', 'referenceOnlyHit', 'armOnlyHit', 'heldPastClose', 'lead2', 'lead3',
            'morningEarly', 'morningNear', 'distinctIssued', 'repeatedIssues', 'earlyOpportunity',
            'earlyModelBelow', 'earlyPolicyMiss', 'nearNoEarlySignal', 'nearWithEarlySignal')
HOURS = ('scored', 'signals', 'issued', 'early', 'near', 'false', 'held', 'spent', 'cooldown', 'exhaustedHere')
INDEX = {f: i for i, f in enumerate(MEASURES)}
EXAMPLES = ('referenceOnlyHit', 'armOnlyHit', 'earlyToNear', 'heldPastClose', 'exhausted', 'modelBelow')


def evaluate(job, trace, budget):
    """Variable-capacity extension. The unchanged v2 evaluator is the parity reference at K=10."""
    lead = first_label(job.status)
    reason = trace % 8
    selected = reason == ISSUED
    good = job.values >= 0
    signals = job.values >= np.float32(job.threshold)
    require(np.array_equal(reason > LOW, np.broadcast_to(signals, reason.shape)), 'Signal mismatch')
    require(not (selected & (lead < 0)).any(), 'Missing follow-up for issued work')
    count = selected.sum(3).cumsum(2)
    require((count <= budget).all(), 'Over capacity')
    shape = job.status.shape
    reachable, above, early_possible, early_above = (np.zeros(shape, bool) for _ in range(4))
    hits, delayed, spent, cooldown = (np.zeros((len(trace), *shape), 'u1') for _ in range(4))
    for L in (1, 2, 3):
        start = good & (lead == L)
        area = np.s_[:, L:L+13]
        reachable[area] |= start
        above[area] |= start & signals
        if L >= 2:
            early_possible[area] |= start
            early_above[area] |= start & signals
        section = np.s_[:, :, L:L+13]
        record = (selected & start)
        require(not (record & (hits[section] > 0)).any(), 'Repeated credit')
        hits[section] += record.astype('u1') * L
        for m, code in [(delayed, HELD), (spent, EXHAUSTED), (cooldown, COOL)]:
            m[section] |= (reason == code) & start
    deferred = delayed.astype(bool)
    exhausted = spent.astype(bool) & ~deferred
    miss = reachable & (hits == 0)
    causes = dict(below=miss & ~above, deferred=miss & deferred,
                  exhausted=miss & exhausted, cooldown=miss & cooldown.astype(bool) & ~deferred & ~exhausted)
    require(np.array_equal(sum(c.astype(int) for c in causes.values()), miss.astype(int)), 'Lost cause')
    if budget == 10:
        locked = adjudicate(job.status, lead, trace)
        require(np.array_equal(hits, locked.lead_at_episode) and np.array_equal(reachable, locked.reachable)
                and all(np.array_equal(locked.miss[k], m) for k, m in causes.items()), 'Locked scoring mismatch')
    early = hits >= 2
    near = hits == 1
    morning = early & (np.arange(16)[None, None, :, None]-hits < 6)
    idle = count[:, :, -1, None, None] < budget
    hit_count = selected.sum(2)
    def cell(m):
        return m.sum(2)
    fields = [
        hit_count, cell(early), cell(near), cell(selected & (lead == 0)),
        np.broadcast_to(reachable.sum(1), hit_count.shape), cell(causes['below']),
        cell(causes['cooldown']), cell(causes['exhausted']), cell(causes['deferred']),
        cell(early[0] & ~early), cell(early & ~early[0]), cell(morning[0] & ~early),
        cell(morning & ~early[0]), cell(early[0] & near), cell(near[0] & early),
        cell((hits[0] > 0) & miss), cell((hits > 0) & (hits[0] == 0)), cell(causes['deferred'] & idle),
        cell(hits == 2), cell(hits == 3), cell(morning), cell(selected[:, :, :6] & (lead[:, :6] == 1)),
        (hit_count > 0), np.maximum(hit_count-1, 0),
        np.broadcast_to(early_possible.sum(1), hit_count.shape),
        np.broadcast_to((early_possible & ~early_above).sum(1), hit_count.shape),
        cell(early_above & ~early), cell(near & ~early_above), cell(near & early_above),
    ]
    per_sku = np.stack(fields, axis=-1).astype(np.int32)
    daily = per_sku.sum(2)
    require(daily.shape[2] == len(MEASURES) and np.array_equal(daily[:, :, 0], daily[:, :, 1:4].sum(2)),
            'Issued partition')
    require(np.array_equal(daily[:, :, 4], daily[:, :, 1:3].sum(2)+daily[:, :, 5:9].sum(2)) and
            np.array_equal(daily[:, :, 24], daily[:, :, [1, 25, 26]].sum(2)), 'Episode partition')
    if budget == 10:
        pairs = (('issued', 'issued'), ('early', 'early'), ('near', 'near'), ('false', 'false'), ('episodes', 'reachable'))
        require(all(np.array_equal(daily[:, :, INDEX[a]], locked.daily[:, :, FIELDS.index(b)]) for a, b in pairs),
                'Daily parity')
    by_hour = np.stack([
        np.broadcast_to(good.sum((0, 2)), (len(trace), 13)),
        np.broadcast_to(signals.sum((0, 2)), (len(trace), 13)),
        *(m.sum((1, 3)) for m in (selected, selected & (lead >= 2), selected & (lead == 1),
                                  selected & (lead == 0), reason == HELD, reason == EXHAUSTED, reason == COOL)),
        ((count == budget) & (np.diff(count, axis=2, prepend=0) != 0)).sum(1)
    ], axis=-1)
    return per_sku, daily, by_hour, hits, count, lead


def describe(row):
    return dict(zip(MEASURES, map(int, row), strict=True))


def ratio(a, b):
    return float(a/b) if b else None


def results(row, days):
    item = describe(row)
    tp = item['early']+item['near']
    issued = item['issued']
    events = item['episodes']
    return dict(**item, storeDays=int(days), precision=ratio(tp, issued), recall=ratio(tp, events),
                f1=ratio(2*tp, issued+events), earlyPerDay=ratio(item['early'], days), falsePerDay=ratio(item['false'], days),
                nearRate=ratio(item['near'], issued), morningLossPerDay=ratio(item['morningLost'], days))


class Profile:
    def __init__(self, arms, budget):
        self.arms = arms
        self.budget = budget
        self.cohorts = defaultdict(dict)
        self.hour = np.zeros((len(arms), 13, len(HOURS)), np.int64)
        self.reliability = np.zeros((10, 4))
        self.metrics = []
        self.examples = {}
        self.weeks = {}

    def group(self, feature, labels, mask, values):
        target = self.cohorts[feature]
        z = values.transpose(1, 2, 0, 3)[mask] if values.ndim == 4 else values.transpose(1, 0, 2)[mask]
        unique, counts = np.unique(labels[mask], return_counts=True)
        for k, n in zip(unique, counts):
            name = str(k)
            table = target.setdefault(name, [0, np.zeros((len(self.arms), len(MEASURES)), dtype='i8')])
            table[0] += int(n)
            table[1] += z[labels[mask] == k].sum(0)

    def consume(self, job, trace):
        per_sku, daily, hourly, hits, count, lead = evaluate(job, trace, self.budget)
        self.hour += hourly
        active = job.active
        ok = active.any(1)
        store_size = active.sum(1)
        risky = (job.values >= np.float32(job.threshold)).any(1).sum(1)
        max_spend = count[:, :, -1]
        total = daily[:, ok].sum(1)
        days = int(ok.sum())
        self.metrics.append((job.store, days, total))
        week = self.weeks.setdefault(job.dates[0], [0, np.zeros_like(total), job.threshold])
        week[0] += days
        week[1] += total
        for name, labels in (
                ('weekdayMonday0', np.arange(7)),
                ('activeSkus', np.select([store_size <= 5, store_size <= 10, store_size <= 20],
                                         ['1-5', '6-10', '11-20'], '21+')),
                ('riskySkus', np.select([risky == 0, risky <= self.budget/2, risky <= self.budget],
                                        ['none', 'upToHalfK', 'upToK'], 'overK')),
                ('priorLoad', np.full(7, ((job.prior >= np.float32(job.threshold)).any(2).sum() > 7*self.budget)
                                      + int((job.prior >= np.float32(job.threshold)).any(2).sum() > 14*self.budget))),
                ('p0Exhaustion', np.where(max_spend[0] == self.budget, np.argmax(count[0] == self.budget, axis=1)+6, -1))):
            self.group(name, labels, ok, daily)
        self.group('category3', job.category, active, per_sku)
        self.group('velocity', np.digitize(job.velocity, [.01, .05, .2]), active, per_sku)
        self.group('priorOutRate', np.digitize(job.incidence, [.01, .1, .3]), active, per_sku)
        # Concentration is a description of the issued portfolio, never an allocation input.
        hits_per_sku = per_sku[0, :, :, 0]
        concentration = np.divide(hits_per_sku.max(1), max_spend[0], out=np.zeros(7), where=max_spend[0] > 0)
        self.group('p0TopSkuShare', np.digitize(concentration, [.001, .25, .5]), ok, daily)
        for i in range(1, len(self.arms)):
            for name in EXAMPLES:
                key = self.arms[i]+'_'+name
                if key in self.examples:
                    continue
                eligible = per_sku[i, :, :, INDEX[name]] > 0
                if not eligible.any():
                    continue
                day, p = np.argwhere(eligible)[0]
                self.examples[key] = dict(store=job.store, sku=int(job.keys[p]), date=job.dates[day],
                    threshold=job.threshold, scores=job.values[day, :, p].tolist(),
                    onsetLeads={arm: hits[j, day, :, p].tolist() for j, arm in enumerate(self.arms)},
                    reasons={arm: (trace[j, day, :, p] % 8).tolist() for j, arm in enumerate(self.arms)})
        valid = (job.values >= 0) & (lead >= 0)
        score, y = job.values[valid].astype('f8'), lead[valid] > 0
        bins = np.minimum(9, (score*10).astype(int))
        for j, weight in enumerate((None, score, y, (score-y)**2)):
            self.reliability[:, j] += np.bincount(bins, weights=weight, minlength=10)
        return daily, hits

    def report(self):
        days = sum(r[1] for r in self.metrics)
        total = sum(r[2] for r in self.metrics)
        def table(v, n):
            return {a: results(row, n) for a, row in zip(self.arms, v)}
        calibration = self.reliability
        return dict(budget=self.budget, stores=len(set(r[0] for r in self.metrics)),
                    total=table(total, days), weeks={k: dict(threshold=cut, arms=table(v, n)) for k, (n, v, cut) in self.weeks.items()},
                    hourly={a: {str(k+6): dict(zip(HOURS, map(int, row))) for k, row in enumerate(v)}
                            for a, v in zip(self.arms, self.hour)},
                    cohorts={f: {value: dict(n=n, arms={a: describe(row) for a, row in zip(self.arms, sums)})
                                 for value, (n, sums) in entries.items()} for f, entries in self.cohorts.items()},
                    calibration=dict(brier=float(calibration[:, 3].sum()/calibration[:, 0].sum()),
                                     ece10=float(np.abs(calibration[:, 1]-calibration[:, 2]).sum()/calibration[:, 0].sum()),
                                     bins=[dict(n=int(n), mean=ratio(s, n), rate=ratio(y, n)) for n, s, y, _ in calibration]),
                    examples=self.examples)


def diagnose():
    meta, arrays = prepare('development')
    profile = Profile(['P0', 'P1', 'P2', 'P3', 'P4'], 10)
    started = time.perf_counter()
    for tasks in weeks('development', arrays):
        wire = '\n'.join(job.message() for job in tasks)+'\n'
        proc = subprocess.run(['node', 'scripts/dispatch_morning.mjs'], cwd=REPO, text=True,
                              input=wire, stdout=subprocess.PIPE, check=True, timeout=300)
        for job, response in zip(tasks, proc.stdout.splitlines(), strict=True):
            doc = json.loads(response)
            require(doc['store'] == job.store, 'Dispatch order')
            raw = base64.b64decode(doc['trace'], validate=True)
            trace = np.frombuffer(raw, 'u1').reshape(7, 13, 5, -1).transpose(2, 0, 1, 3)
            profile.consume(job, trace)
        print('Diagnosed', tasks[0].dates[0], flush=True)
    report = profile.report()
    publish(study_root()/'development-diagnostics.json',
            dict(block=meta, analysisSeconds=time.perf_counter()-started, **report))
    print(json.dumps(report['total']))


if __name__ == '__main__':
    diagnose()
