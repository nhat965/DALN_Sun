"""Independent postmortem of the locked three-hour policy. No training or selection.

Read publisher labels directly from eval Parquet and locked scores from the
exchange. No reuse of the feature code, JS state reducer, ranking or outcome
helpers. Keep only emitted signals between blocks. All times are bucket indices.
"""
import json
import sqlite3
from pathlib import Path

import numpy as np

from packages.dataset_manifest.freshretail import EVAL, HOURS, PAIRS, REV, RISK_FORMAT, require, sha, verify_file


def report(root, name):
    path = root / name
    require(path.is_file() and not path.is_symlink() and path.stat().st_size < 2_000_000, "Invalid study metadata")
    return json.loads(path.read_text("utf8"))


def counted(frame):
    return np.bincount(frame, minlength=16).tolist()


def rank_by_day(store, day, slot, score, sku):
    """Rank accepted signals by origin first. The first K are a prefix, never a hindsight sort."""
    order = np.lexsort((sku, -score, slot, day, store))
    keys = store[order].astype('int32')*EVAL['days'] + day[order]
    boundary = np.r_[True, keys[1:] != keys[:-1]]
    i = np.arange(len(order))
    rank = np.empty_like(order)
    rank[order] = i - np.maximum.accumulate(i*boundary) + 1
    return rank


def audit_block(stock, risk, threshold):
    # All labels in this pinned split are present. A missing label is a contract error.
    require(stock.shape[1:] == (7, 16) and np.isin(stock, [0, 1]).all(), "Unexpected eval stock")
    windows = np.lib.stride_tricks.sliding_window_view(stock, 4, axis=-1)
    active = windows[..., 0] == 0
    future = windows[..., 1:]
    lead = np.where(future.any(-1), future.argmax(-1)+1, 0)
    valid = risk[..., :13]
    require(np.all(risk[..., 13:] == -1) and np.all(valid[~active] == -1)
            and np.all((valid[active] >= 0) & (valid[active] <= 1)), "Misaligned risk vector")
    signal = active & (valid >= np.float32(threshold))
    # With a daily hard cap, a suppressed SKU never consumes capacity. Once
    # capacity is reached no later signal can enter the first K. Thus compute
    # cooldown by SKU first, then take the chronological K per store and day.
    issue = np.zeros_like(signal)
    until = np.zeros(stock.shape[:2], dtype='int8')
    for j in range(signal.shape[-1]):
        until[~active[..., j]] = 0
        issue[..., j] = signal[..., j] & (until <= j)
        until[issue[..., j]] = j + 3

    def hits(mask):
        row, day, h = np.nonzero(mask & (lead > 0))
        return len(np.unique((row*7 + day)*16 + h + lead[row, day, h]))

    return lead, issue, {
        'origins': int(active.sum()), 'positives': int((active & (lead > 0)).sum()),
        'rawSignals': int(signal.sum()), 'trueSignals': int((signal & (lead > 0)).sum()),
        'reachable': hits(active), 'aboveThreshold': hits(signal), 'afterCooldown': hits(issue),
        'allRuns': int(stock[..., 0].sum() + (np.diff(stock.astype('int8'), axis=2) == 1).sum()),
    }


def crosscheck(root: Path):
    file = verify_file(root, EVAL)
    study = report(root, 'evaluation.json')
    policy = report(root, 'policy.json')
    risk_path = root / 'risk.sqlite'
    require(study['revision'] == policy['revision'] == REV and study['schemaVersion'] == RISK_FORMAT
            and policy['schemaVersion'] == 'freshretailnet.policy.v1' and policy['horizon'] == 3
            and study['modelVersion'] == policy['modelVersion'] and not risk_path.is_symlink()
            and study['index']['sha256'] == policy['inputChecksum'] == sha(risk_path)
            and study['index']['name'] == risk_path.name and study['index']['horizons'] == [1, 3, 6, 16],
            'Crosscheck requires the matching locked score index')
    locked = study['horizons']['3']
    scores = locked['scores'][locked['chosen']]
    require(policy['method'] == locked['chosen'] and policy['threshold'] == scores['threshold'],
            'Do not change the decision boundary')
    db = sqlite3.connect(risk_path.as_uri() + '?mode=ro', uri=True)
    db.execute('PRAGMA trusted_schema=OFF')
    totals = {}
    signals = []
    seen = set()
    days = EVAL['days']
    offset = 0
    try:
        for chunk in file.iter_batches(batch_size=days*256, columns=['store_id', 'product_id', 'hours_stock_status']):
            count = chunk.num_rows // days
            ids = np.stack([chunk[k].to_numpy().reshape(count, days) for k in ['store_id', 'product_id']])
            require(np.all(ids == ids[:, :, :1]), 'Mixed pair')
            label = chunk['hours_stock_status']
            require(np.all(np.diff(label.offsets.to_numpy()) == 24), 'Unexpected vector')
            stock = label.values.to_numpy().reshape(count, days, 24)[:, :, HOURS]
            records = db.execute("SELECT ordinal, scores FROM risk WHERE ordinal>=? AND ordinal<? ORDER BY ordinal",
                                 (offset, offset+count)).fetchall()
            require(len(records) == count and all(key == offset+i and len(v) == 7*16*4*4
                    for i, (key, v) in enumerate(records)), 'Score index length')
            risk = np.frombuffer(b''.join(v for _, v in records), dtype='<f4').reshape(count, days, 16, 4)[..., 1]
            lead, issue, observed = audit_block(stock, risk, policy['threshold'])
            for key, value in observed.items():
                totals[key] = totals.get(key, 0) + value
            r, d, h = np.nonzero(issue)
            signals.append((ids[0, r, 0], d, h, risk[r, d, h], ids[1, r, 0], lead[r, d, h]))
            seen.update(zip(ids[0, :, 0], ids[1, :, 0], strict=True))
            offset += count
    finally:
        db.close()
    require(offset == len(seen) == PAIRS, 'Incomplete pairs')
    ref = dict(origins=scores['n'], positives=scores['positives'], rawSignals=scores['alerts'],
               trueSignals=scores['tp'], reachable=scores['eligibleEvents'], aboveThreshold=scores['warnedEvents'],
               afterCooldown=policy['policies'][-1]['hits'], allRuns=locked['events']['allEpisodes'])
    require(totals == ref, 'Mismatch between independent eval labels and publisher benchmark')
    store, day, slot, score, sku, lead = [np.concatenate(col) for col in zip(*signals, strict=True)]
    rank = rank_by_day(store, day, slot, score, sku)
    rows = []
    n_days = len({store for store, _ in seen}) * days
    require([p['capacity'] for p in policy['policies']] == [0, 5, 10, 20, None], 'Unexpected capacity set')
    for p in policy['policies']:
        cap = p['capacity']
        take = rank <= cap if cap is not None else np.ones_like(rank, dtype=bool)
        hit = take & (lead > 0)
        ids = np.stack([store[hit], sku[hit], day[hit], slot[hit]+lead[hit]], axis=1)
        exhausted = slot[rank == cap] if cap else np.empty(0, dtype=int)
        summary = {'alerts': int(take.sum()), 'hits': len(np.unique(ids, axis=0)), 'days': n_days,
                   'falseAlerts': int((take & ~hit).sum()), 'exhaustedDays': len(exhausted),
                   **{'lead'+str(i): int((hit & (lead == i)).sum()) for i in (1, 2, 3)}}
        require(all(p[k] == n for k, n in summary.items()) and summary['hits'] == int(hit.sum()),
                'Mismatch with JS budget policy or duplicate episode')
        rows.append({'capacity': cap, **summary,
                     'originHistogram': counted(slot[take]), 'correctOriginHistogram': counted(slot[hit]),
                     'capacityReachedHistogram': counted(exhausted),
                     'medianFinalOriginHourWhenFull': float(np.median(exhausted)+6) if len(exhausted) else None,
                     'noInterveningCompleteBucket': summary['lead1'],
                     'lostToCapacity': totals['afterCooldown']-summary['hits']})
    return {'schemaVersion': 'retail.crosscheck.v1', 'mode': 'RESEARCH_ONLY', 'revision': REV,
            'source': EVAL['sha256'], 'scores': study['index']['sha256'], 'horizon': 3,
            'threshold': policy['threshold'], 'totals': totals,
            'noFirstOrigin': totals['allRuns']-totals['reachable'],
            'belowThreshold': totals['reachable']-totals['aboveThreshold'],
            'lostToCooldown': totals['aboveThreshold']-totals['afterCooldown'],
            'originHours': list(range(6, 22)), 'policies': rows,
            'scope': 'Independent arithmetic from official eval labels and already frozen predictions. No refit, tuning or independent ground truth.'}
