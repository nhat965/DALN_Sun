"""CPU model comparison. Load only our checksummed numeric parameters or LightGBM text."""
import time
import lightgbm as lgb
import numpy as np
from scipy.special import expit
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from .retail_features import FEATURES, SHORT, PLAN, SEED

NAMES = PLAN['methods']
TREND = FEATURES.index('velocity')
PAIR = FEATURES.index('pairRisk')


def trend_bins(x):
    # Empirical risk for falling, stable and accelerating sales vs previous slot.
    return (x[:, TREND] > 0).astype('uint8') + (x[:, TREND] >= 0).astype('uint8')


def table(bins, y, size):
    return ((np.bincount(bins, weights=y, minlength=size)+.5) /
            (np.bincount(bins, minlength=size)+1)).tolist()


def fit_model(data, with_history=True):
    x = np.ascontiguousarray(data['x'])
    y = data['lead'] > 0
    model = {'features': list(FEATURES), 'n': len(y), 'rate': float(y.mean()),
             'hour': table(data['slot'], y, 16), 'trend': table(trend_bins(x), y, 3)}
    times = {}
    start = time.perf_counter()
    scaler = StandardScaler().fit(x)
    lr = LogisticRegression(C=.5, solver='lbfgs', max_iter=200, random_state=SEED).fit(scaler.transform(x), y)
    if lr.n_iter_[0] >= lr.max_iter:
        raise RuntimeError("Logistic regression did not converge")
    w = lr.coef_[0] / scaler.scale_
    model['logistic'] = {'weights': w.tolist(), 'offset': float(lr.intercept_[0]-scaler.mean_ @ w)}
    times['logistic'] = time.perf_counter()-start
    for key, width in [('boost', len(SHORT)), ('boost_history', len(FEATURES))]:
        if key == 'boost_history' and not with_history:
            continue
        start = time.perf_counter()
        estimator = lgb.LGBMClassifier(n_estimators=64, num_leaves=23, learning_rate=.085,
            min_child_samples=150, reg_lambda=3., n_jobs=3, verbosity=-1,
            deterministic=True, force_col_wise=True, max_bin=63, random_state=SEED)
        estimator.fit(x[:, :width], y)
        model[key] = estimator.booster_.model_to_string()
        times[key] = time.perf_counter()-start
    return model, times


class Predictor:
    def __init__(self, model):
        self.model = model
        self.trees = {k: lgb.Booster(model_str=model[k]) for k in ('boost', 'boost_history') if k in model}

    def predict(self, key, x):
        m = self.model
        if key == 'no_alert':
            return np.zeros(len(x), dtype='float32')
        if key == 'historical':
            return np.full(len(x), m['rate'], dtype='float32')
        if key == 'hour':
            return np.array(m['hour'], dtype='float32')[x[:, 0].astype(int)]
        if key == 'pair':
            return x[:, PAIR].copy()
        if key == 'trend':
            return np.array(m['trend'], dtype='float32')[trend_bins(x)]
        if key == 'logistic':
            return expit(x @ np.asarray(m[key]['weights']) + m[key]['offset']).astype('float32')
        tree = self.trees[key]
        return tree.predict(x[:, :tree.num_feature()], num_threads=3).astype('float32')

    def gains(self, key):
        if key not in self.trees:
            return {}
        tree = self.trees[key]
        v = tree.feature_importance(importance_type='gain')
        return {FEATURES[i]: float(v[i]/v.sum()) for i in np.argsort(-v)[:8]}
