"""Real 50K catalogs with controlled changes after t. No new fit, scorecard or on-disk index."""
import json
import os
import subprocess

import numpy as np

from packages.dataset_manifest.freshretail import HOURS, REPO, batches, public_root, require
from packages.dataset_manifest.retail_study import FOLDS, guard, read_fold, read_locked
from packages.retail_dashboard.allocation_forecast import Panel, RollingPredictor, input_signature, series_block

# Outside fit and calibration, then the largest catalog. The pinned publisher
# order puts both entire catalogs in the first 1024 series. Node checks every ID.
CATALOGS = {0: 74, 18: 164}
CUTS = ((0, 6), (3, 12), (6, 18))


def intervention(panel, model, fold, day, cut, before):
    guard()
    changed = Panel(panel.ordinal, panel.keys, panel.values.copy())
    at = fold + day
    for key in [(slice(None), at, slice(cut+1, 22)), (slice(None), slice(at+1, fold+7), HOURS)]:
        changed.values["stock"][key] ^= 1
        changed.values["sale"][key] += 3
    changed.values["activity"][:, at:] ^= 1
    after = series_block(changed, model, fold)
    through = cut - 5
    for field in ("stock", "sale", "score", "early"):
        np.testing.assert_array_equal(after[field][:, :day], before[field][:, :day])
        np.testing.assert_array_equal(after[field][:, day, :through], before[field][:, day, :through])
    require(np.all(after["stock"][:, day, through:] != before["stock"][:, day, through:]) and
            np.all(after["sale"][:, day, through:] != before["sale"][:, day, through:]),
            "Intervention did not change the later observations")
    # All origins through the cut and all earlier days are held fixed. For
    # the last cut at 18 there is no later forecast origin on the same day.
    if cut < 18:
        require(np.all(after["score"][:, day, through:] != before["score"][:, day, through:]),
                "Intervention did not change the later forecast coverage")
    history, _ = model.predict(changed, fold-7, history=True)
    return after, history


def check_prefix(root, fold):
    require(fold in FOLDS, "Train folds only")
    meta = read_fold(root, fold)
    require(input_signature(fold) == meta["inputSha256"], "Different forecast implementation or runtime")
    saved = read_locked(root / f"d{fold}-model.json", meta["inputSha256"])
    model = RollingPredictor(saved["parameters"])
    offset, keys, (values,), _ = next(batches(public_root(), include_eval=False, size=1024))
    use = np.flatnonzero(np.isin(keys[:, 1], list(CATALOGS)))
    panel = Panel(offset+use, keys[use], values[use])
    before = series_block(panel, model, fold)
    prior, _ = model.predict(panel, fold-7, history=True)
    packets = []
    for store, expected in CATALOGS.items():
        pick = np.flatnonzero(panel.keys[:, 1] == store)
        require(len(pick) == expected, "Unexpected store size")
        pick = pick[np.argsort(panel.keys[pick, 6])]
        packets.append(dict(store=store, products=panel.keys[pick, 6].tolist(), ordinals=panel.ordinal[pick].tolist(),
                            prior=prior[pick].reshape(expected, -1).tolist(), trials=[]))
    for day, cut in CUTS:
        after, history = intervention(panel, model, fold, day, cut, before)
        np.testing.assert_array_equal(prior, history)
        for packet in packets:
            pick = np.searchsorted(panel.ordinal, packet["ordinals"])
            packet["trials"].append(dict(day=day, cut=cut, **{
                name: after[name][pick, day].tolist() for name in ("stock", "sale", "score", "early")}))
    # A bounded, private test pipe. No per-row files or browser responses.
    data = json.dumps(dict(fold=fold, foldSha256=meta["foldSha256"], packets=packets),
                      separators=(",", ":"), allow_nan=False).encode("ascii")
    require(len(data) <= 2_000_000, "Probe too large")
    guard()
    run = subprocess.run(["node", "scripts/check_allocation_prefix.mjs"], input=data,
                         env={**os.environ, "SMARTSTORE_POLICY_ROOT": str(root)}, cwd=REPO,
                         stdout=subprocess.PIPE, check=True, timeout=100)
    result = json.loads(run.stdout)
    require(result["foldSha256"] == meta["foldSha256"] and len(result["cases"]) == len(CATALOGS)*len(CUTS)
            and result["futureReads"] == 0, "Incomplete probe")
    return result
