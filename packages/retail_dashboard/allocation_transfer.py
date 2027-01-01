"""One locked transfer to a later publisher period, without ID joins or refitting."""
import hashlib
from contextlib import closing

import numpy as np

from packages.dataset_manifest import retail_transfer as lt
from packages.dataset_manifest.freshretail import HOURS, REPO, digest, require, write_json
from packages.dataset_manifest.retail_study import (
    LT_SHA, PROTOCOL_SHA, TRANSFER, check_disk, code_sha, file_ref, guard, read_fold, read_locked,
)
from packages.dataset_validation import allocation_check as audit, allocation_evaluation as evaluation
from packages.dataset_validation import allocation_events as events, allocation_rollup as rollup
from . import allocation_forecast as forecast
from .retail_features import Panel, targets
from .retail_metrics import choose_threshold

LOCK = REPO / "reports/tasks/retail_alert_policy_v2/lt_lock.json"


def implementation():
    return code_sha(__file__, lt.__file__, forecast.__file__, audit.__file__, events.__file__,
                    evaluation.__file__, rollup.__file__, REPO / "scripts/dispatch_allocation.mjs",
                    REPO / "packages/retail_dashboard/allocation_index.mjs",
                    REPO / "packages/retail_dashboard/allocation_review.mjs")


def primary(root):
    meta = read_fold(root, 77)
    model = read_locked(root / "d77-model.json", meta["inputSha256"])
    require(meta["primarySha256"] == digest(model["parameters"]["primary"])
            and meta["inputSha256"] == forecast.input_signature(77), "Wrong transfer source")
    return model


def history_tables(panel, params):
    predictor = forecast.RollingPredictor(params)
    # Day 0 is Monday. No use of the eval pair list for eligibility.
    risk, _ = predictor.predict(panel, 28, history=True, weekday0=0)
    mask = panel.keys[:, 1] % 13 == 3
    valid = risk[mask] >= 0
    y = targets(panel.values["stock"][mask, 28:35, HOURS], 3)[valid]
    require((y >= 0).all(), "Incomplete threshold week")
    cutoff = choose_threshold(y, risk[mask][valid])
    checksum = hashlib.sha256()
    for store in np.unique(panel.keys[:, 1]):
        sub = risk[panel.keys[:, 1] == store]
        schedules, floors, count, pairs = audit.prior_tables(sub, cutoff)
        checksum.update(np.array([store, count, pairs, schedules[3] is not None], dtype="<i4").tobytes())
        checksum.update(np.asarray(schedules[2], dtype="u1").tobytes())
        checksum.update(floors.astype("<f4").tobytes())
    return risk, {"threshold": cutoff, "calibrationRows": len(y), "thresholdPairs": int(mask.sum()),
                  "thresholdStores": np.unique(panel.keys[mask, 1]).tolist(),
                  "historyScoreSha256": hashlib.sha256(risk.tobytes()).hexdigest(),
                  "historyPlanSha256": checksum.hexdigest()}


def freeze_transfer(root):
    model = primary(root)
    guard()
    signature = digest([LT_SHA, PROTOCOL_SHA, model["primarySha256"], implementation(), audit.selector_sha()])
    descriptor = root / "lt-lock.json"
    if descriptor.exists():
        return read_locked(descriptor, signature)
    prior, current, match, quality = lt.qualify_transfer()
    del current, match
    params = {k: model["parameters"][k] for k in ("features", "primary")}
    risk, summary = history_tables(prior, params)
    del risk
    params["threshold"] = summary["threshold"]
    stored = {"parameters": params, "inputSha256": signature, "modelSha256": digest(params),
              "fitStores": model["fitStores"], "fitRows": model["fitRows"], "fitPairs": model["fitPairs"],
              "stablePanel": quality.pop("stableStores"), **summary}
    lock = {"schemaVersion": "retail.allocation.lt-lock.v1", "inputSha256": signature,
            "protocolSha256": PROTOCOL_SHA, "transferSha256": LT_SHA, "implementationSha256": implementation(),
            "selectorSha256": audit.selector_sha(), "sourceFold": 77, "primarySha256": model["primarySha256"],
            "modelSha256": stored["modelSha256"], "thresholdStores": len(summary["thresholdStores"]),
            "fitNamespace": "FreshRetailNet-50K", "scoreNamespace": "FreshRetailNet-LT",
            "quality": quality, **{k: v for k, v in summary.items() if k != "thresholdStores"}}
    if LOCK.exists():
        require(read_locked(LOCK) == lock, "Release differs from preregistered LT lock")
    write_json(root / "lt-model.json", stored)
    write_json(descriptor, lock)
    return lock


def score_index(root, locked):
    """Publish a forecast once. Completed batches can be verified and resumed."""
    signature = locked["inputSha256"]
    ready = forecast.published(root, "lt", signature, "lt")
    if ready:
        return ready
    require(implementation() == locked["implementationSha256"] and locked["selectorSha256"] == audit.selector_sha(),
            "Transfer code changed")
    stored = read_locked(root / "lt-model.json", signature)
    params = stored["parameters"]
    require(digest(params) == stored["modelSha256"] == locked["modelSha256"]
            and digest(params["primary"]) == locked["primarySha256"], "Unfrozen predictor")
    check_disk(root, 60_000_000)
    history, current, match, quality = lt.qualify_transfer()
    require(quality.pop("stableStores") == stored["stablePanel"] and quality == locked["quality"], "Scope drift")
    prior, tables = history_tables(history, params)
    require(all(stored[k] == v for k, v in tables.items()) and
            all(locked[k] == v for k, v in tables.items() if k != "thresholdStores"), "Schedule drift")
    predictor = forecast.RollingPredictor(params)
    binding = digest([signature, stored["modelSha256"]])
    parts = []
    with closing(forecast.open_writer(root / "lt-building.sqlite", binding)) as db:
        if not db.execute("SELECT count(*) FROM prior").fetchone()[0]:
            with db:
                forecast.insert_prior(db, history, prior)
        prior_db = b"".join(r[0] for r in db.execute("SELECT scores FROM prior ORDER BY store,product"))
        require(hashlib.sha256(prior_db).hexdigest() == locked["historyScoreSha256"], "LT prior changed")
        for off in range(0, len(current.keys), 1024):
            guard()
            take = slice(off, off+1024)
            count = len(current.keys[take])
            saved = db.execute("SELECT n,checksum,origins FROM batches WHERE start=?", (off,)).fetchone()
            if saved:
                require(saved[0] == count and saved[1] == forecast.batch_digest(db, off, count), "LT resume")
                parts.append(saved)
                continue
            panel = Panel(current.ordinal[take], current.keys[take],
                          np.column_stack([history.values[match[take]], current.values[take]]))
            week = forecast.series_block(panel, predictor, 35, weekday0=0)
            n = int((week["score"] >= 0).sum())
            with db:
                forecast.insert_series(db, panel, week)
                checksum = forecast.batch_digest(db, off, count)
                db.execute("INSERT INTO batches VALUES(?,?,?,?)", (off, count, checksum, n))
            parts.append((count, checksum, n))
            print(f"LT {off+count}/10000 series", flush=True)
        require(db.execute("PRAGMA quick_check").fetchone() == ("ok",) and sum(p[0] for p in parts) == 10000,
                "LT index integrity")
    return forecast.seal_index(root, "lt", {
        "inputSha256": signature, "fold": "lt", "transferSha256": LT_SHA, "revision": TRANSFER["revision"],
        "split": "eval", "dataSha256": lt.EVAL_LT["sha256"], "firstDate": lt.EVAL_LT["start"],
        "threshold": locked["threshold"], "modelSha256": locked["modelSha256"],
        "primarySha256": locked["primarySha256"], "stores": 982, "externalStores": 0, "pairs": 10000,
        "origins": sum(row[2] for row in parts), "blocksSha256": digest(parts),
        "signature": binding, "auxiliary": False,
    })


def evaluate_transfer(root):
    locked = read_locked(LOCK)
    require(read_locked(root / "lt-lock.json") == locked, "First reproduce the registered transfer lock")
    receipt = root / "lt-once.json"
    if receipt.exists():
        sealed = read_locked(receipt, locked["inputSha256"])
        require(file_ref(root / "transfer-results.json") == sealed["results"], "Changed LT report")
        return sealed
    require(locked["protocolSha256"] == PROTOCOL_SHA and locked["transferSha256"] == LT_SHA and
            implementation() == locked["implementationSha256"] and audit.selector_sha() == locked["selectorSha256"],
            "Non-matching transfer lock")
    meta = score_index(root, locked)
    result = evaluation.study_result(root, "transfer")
    require(result["weeks"][0]["mismatches"] == 0, "Unverified transfer")
    sealed = {"inputSha256": locked["inputSha256"], "modelSha256": meta["modelSha256"],
              "foldSha256": meta["foldSha256"], "results": file_ref(root / "transfer-results.json")}
    write_json(receipt, sealed)
    return sealed
