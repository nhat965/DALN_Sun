"""Walk-forward experiment. Final holdout access is a separate, explicit command."""
import json
import time

from packages.dataset_manifest.freshretail import (
    MANIFEST, REV, TRAIN, TRAIN_DAYS, digest, require, reserve, sha, write_json,
)
from .retail_features import FEATURES, HORIZONS, PLAN, PROTOCOL, assemble, training_data
from .retail_models import NAMES, Predictor, fit_model
from .retail_metrics import choose_threshold, summarize
import numpy as np
import psutil


def fixed_protocol():
    return digest(PLAN)


def decisions(selection):
    # Timing belongs to a run, never to the predictor's identity.
    return {key: {k: v for k, v in values.items() if k != "refitSeconds"}
            for key, values in selection.items()}


def lineage():
    return {"version": PLAN["id"], "revision": REV, "manifestSha256": sha(MANIFEST),
            "protocolSha256": fixed_protocol(), "trainSha256": TRAIN["sha256"],
            "features": list(FEATURES)}


def train(root):
    reserve(root, 25_000_000)
    started, proc = time.perf_counter(), psutil.Process()
    peak = 0
    fit, validation = training_data(root)
    val_stores = len(np.unique(validation.keys[:, 1]))
    result = {**lineage(), "split": "train", "fitPairs": len(fit.ordinal),
              "fitStores": len(np.unique(fit.keys[:, 1])), "fitProducts": len(np.unique(fit.keys[:, 6])),
              "validationPairs": len(validation.ordinal), "validationStores": val_stores,
              "fitOrdinalsSha256": digest(fit.ordinal.tolist()), "folds": {}, "selection": {}}
    final = {**lineage(), "horizons": {}, "fitKeys": fit.keys[:, [1, 6]].tolist()}
    for h in HORIZONS:
        for d in PLAN["validationOrigins"]:
            stop = d+PLAN["validationDays"]
            require(stop <= TRAIN_DAYS, "Validation crosses holdout")
            x = assemble(fit, h, 7, d, fitting=True)
            model, times = fit_model(x)
            del x
            predictor = Predictor(model)
            v = assemble(validation, h, d, stop)
            metrics = {}
            for key in NAMES:
                p = predictor.predict(key, v['x'])
                threshold = 1. if key == 'no_alert' else choose_threshold(v['lead'], p)
                metrics[key] = summarize(v, p, threshold, h, val_stores*(stop-d-int(h == 16)))
            fold = result["folds"].setdefault(str(d), {})
            fold[str(h)] = {"fitRows": model['n'], "times": times, "scores": metrics}
            peak = max(peak, proc.memory_info().rss, getattr(proc.memory_info(), 'peak_wset', 0))
            print('Validation', d, 'horizon', h, 'PR-AUC',
                  {k: round(m['prAuc'], 5) for k, m in metrics.items()}, flush=True)
            del v, p
        require(all(m['prAuc'] is not None for m in metrics.values()), "Both classes required for selection")
        winner = max(NAMES, key=lambda k: (metrics[k]['prAuc'], -metrics[k]['brier']))
        refit = assemble(fit, h, 7, TRAIN_DAYS, fitting=True)
        model, times = fit_model(refit)
        del refit
        result["selection"][str(h)] = {
            "name": winner, "thresholds": {k: m['threshold'] for k, m in metrics.items()},
            "n": model["n"], "refitSeconds": times, "gains": Predictor(model).gains(winner),
            "modelSha256": digest(model)}
        final["horizons"][str(h)] = model
    result["seconds"] = time.perf_counter()-started
    result["peakResidentBytes"] = max(peak, getattr(proc.memory_info(), 'peak_wset', proc.memory_info().rss))
    # Store numeric coefficients and locally trained LightGBM text, never pickle.
    final["selection"] = decisions(result["selection"])
    write_json(root / "models.json", final)
    result["artifactSha256"] = sha(root / "models.json")
    write_json(root / "training.json", result)
    return result


def load_locked(root):
    report = json.loads((root / "training.json").read_text("utf8"))
    file = root / "models.json"
    require(file.stat().st_size < 25_000_000 and sha(file) == report["artifactSha256"], "Model digest mismatch")
    final = json.loads(file.read_text("utf8"))
    for k, v in lineage().items():
        require(report[k] == final[k] == v, "Experiment no longer matches training")
    require(decisions(final["selection"]) == decisions(report["selection"]), "Modified selection")
    for h in HORIZONS:
        key = str(h)
        require(digest(final["horizons"][key]) == report["selection"][key]["modelSha256"], "Model mismatch")
    return report, final
