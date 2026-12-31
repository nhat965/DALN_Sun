"""Observation and publisher episode metrics. No policy optimization on the final split."""
import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score

from .retail_features import SEED


def ratio(num, den):
    return float(num/den) if den else None


def choose_threshold(lead, scores):
    # Whole-percentage grid on validation, higher threshold on equal F1.
    y = lead > 0
    bins = np.searchsorted(np.arange(101, dtype=np.float32) / 100, scores, side='right')-1
    selected = np.bincount(bins, minlength=101)[::-1].cumsum()[::-1]
    tp = np.bincount(bins[y], minlength=101)[::-1].cumsum()[::-1]
    f = 2*tp/np.maximum(1, selected + y.sum())
    return float((100 - np.argmax(f[:0:-1])) / 100)


def confusion(y, pred):
    n, p, alerts = len(y), int(y.sum()), int(pred.sum())
    tp = int((y & pred).sum())
    fp, fn = alerts-tp, p-tp
    return dict(n=n, positives=p, alerts=alerts, tp=tp, fp=fp, fn=fn, tn=n-p-fp,
                precision=ratio(tp, alerts), recall=ratio(tp, p), f1=ratio(2*tp, alerts+p),
                fpr=ratio(fp, n-p), fnr=ratio(fn, p))


def calibration(y, scores):
    bins = np.minimum((scores*10).astype(np.int32), 9)
    n = np.bincount(bins, minlength=10)
    hits = np.bincount(bins, weights=y, minlength=10)
    total = np.bincount(bins, weights=scores, minlength=10)
    return float(np.abs(total-hits).sum()/len(scores))


def event_hits(data, pred, horizon):
    """Threshold signals can repeat. Each forecastable target event counts only once.

    D+1 asks about any outage during the next day, represented by its first flagged
    hour. Clock gap is a nominal difference of bucket starts, not physical notice.
    """
    pos = data['lead'] > 0
    lead = data['lead'][pos].astype('int16')
    if horizon == 16:
        lead += 8
    target = (data['ordinal'][pos].astype('int64')*128 + data['day'][pos])*24 + data['slot'][pos] + lead
    unique, inv = np.unique(target, return_inverse=True)
    best = np.zeros(len(unique), dtype='int16')
    triggers = pred[pos]
    np.maximum.at(best, inv, lead * triggers)
    hit = best[best > 0]
    return dict(eligibleEvents=len(unique), warnedEvents=len(hit), missedEvents=len(unique)-len(hit),
                episodeRecall=ratio(len(hit), len(unique)), medianLeadBuckets=float(np.median(hit)) if len(hit) else None,
                repeatedTrueSignals=int(triggers.sum())-len(hit))


def summarize(data, scores, threshold, horizon, store_days):
    y = data['lead'] > 0
    pred = scores >= np.float32(threshold)
    out = confusion(y, pred)
    both = 0 < out['positives'] < out['n']
    out.update(threshold=threshold,
               prAuc=float(average_precision_score(y, scores)) if both else None,
               rocAuc=float(roc_auc_score(y, scores)) if both else None,
               brier=float(np.mean((scores-y.astype('float32'))**2, dtype=np.float64)),
               ece=calibration(y, scores), storeDays=store_days,
               signalsPerStoreDay=ratio(out['alerts'], store_days),
               falseSignalsPerStoreDay=ratio(out['fp'], store_days))
    out.update(event_hits(data, pred, horizon))
    return out


def clustered_ci(data, scores, threshold):
    ids = data['store']
    y = data['lead'] > 0
    pred = scores >= np.float32(threshold)
    counts = np.bincount(ids)
    per_store = np.stack([counts, np.bincount(ids, weights=y), np.bincount(ids, weights=pred),
                          np.bincount(ids, weights=pred & y),
                          np.bincount(ids, weights=(scores-y.astype('float32'))**2)], axis=1)[counts > 0]
    rng = np.random.default_rng(SEED)
    idx = rng.integers(len(per_store), size=(200, len(per_store)))
    n, p, a, tp, squared = per_store[idx].sum(1).T
    result = {'clusters': len(per_store), 'resamples': 200}
    for k, num, den in [('precision', tp, a), ('recall', tp, p), ('f1', 2*tp, a+p), ('brier', squared, n)]:
        mask = den > 0
        result[k] = np.quantile(num[mask]/den[mask], [.025, .975]).tolist() if mask.any() else None
    return result


def slices(data, scores, threshold, fit_keys):
    """Primary (three-hour) cohort audit. Locked keys contain [store, sku] only."""
    fit_keys = np.asarray(fit_keys)
    if fit_keys.ndim != 2 or fit_keys.shape[1] != 2:
        raise ValueError("Locked training scope shape")
    y = data['lead'] > 0
    pred = scores >= np.float32(threshold)
    seen_s = np.isin(data['store'], np.unique(fit_keys[:, 0]))
    seen_p = np.isin(data['sku'], np.unique(fit_keys[:, 1]))
    out = {}

    def add(name, mask):
        out[name] = confusion(y[mask], pred[mask])
        out[name]['brier'] = float(np.mean((scores[mask]-y[mask].astype('float32'))**2,
                                           dtype=np.float64)) if np.any(mask) else None

    for k, mask in [('storeSeenInFit', seen_s), ('storeNotInFit', ~seen_s),
                    ('skuSeenInFit', seen_p), ('skuNotInFit', ~seen_p),
                    ('activity', data['activity'] == 1), ('noActivity', data['activity'] == 0),
                    ('discounted', data['discounted']), ('fullPrice', ~data['discounted']),
                    ('zeroSaleInStock', data['zero']), ('fastPrior7', data['speed'] >= .1),
                    ('slowPrior7', data['speed'] <= .025), ('recentRecovery', data['recovered']),
                    ('accelerating', data['accelerating']), ('lastEligibleHour', data['slot'] == 12)]:
        add(k, mask)
    for slot in np.unique(data['slot']):
        add(f"hour{slot+6:02}", data['slot'] == slot)
    for category in np.unique(data['category']):
        add('category'+str(category), data['category'] == category)
    return out
