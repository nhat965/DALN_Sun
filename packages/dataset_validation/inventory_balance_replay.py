"""Check a new Set D index against all rows of the registered sensitivity study.

A code change invalidates the SQLite artifact, even if not a single Set D value
changed. Never relabel a replacement file as the sealed one. A match requires
both exact row identity (including fitted model text, explanations and snapshots)
and the original evaluator's results on the rejoined outcomes.
"""
from __future__ import annotations

from collections import defaultdict
from contextlib import closing
import hashlib
import json
from pathlib import Path

from packages.dataset_manifest.inventory import require, reserve, sha, study_root
from . import inventory_balance_sensitivity as frozen
from .inventory_balance import INDEX, paired_rows, readonly, signature
from .inventory_balance_features import DATASET, NAME, code_hashes, feature_contract
from .inventory_index import checked_artifact, contract, publish

AUDIT = (frozen.REPO / frozen.REFERENCE).with_name("balance_sensitivity.json")
AUDIT_SHA = "c31c7551570a4781348b46d7a731a5d2ba0211cdd6eb1c7dc14ddf8ba57c4331"
KEYS = {"origins": "store,sku,channel,day", "models": "id", "scores": "store,sku,channel,day"}


def rows_digest(db, name):
    digest = hashlib.sha256()
    cursor = db.execute(f"SELECT * FROM {name} ORDER BY {KEYS[name]}")
    columns = [v[0] for v in cursor.description]
    count = 0
    for row in cursor:
        digest.update(json.dumps(row, allow_nan=False, separators=(",", ":")).encode("ascii") + b"\n")
        count += 1
    return dict(rows=count, columns=columns, sha256=digest.hexdigest())


def seals(features, scores):
    with closing(readonly(features)) as x, closing(readonly(scores)) as y:
        return {k: rows_digest(x if k == "origins" else y, k) for k in KEYS}


def reference():
    require(sha(AUDIT) == AUDIT_SHA, "Registered sensitivity audit changed")
    bounds = json.loads(AUDIT.read_bytes())
    require(bounds["implementations"] == code_hashes(frozen.FILES) and
            sha(frozen.REPO / frozen.PROTOCOL) == frozen.PIN, "Sealed evidence or evaluator changed")
    report = json.loads((frozen.REPO / frozen.REFERENCE).read_bytes())["intervalRisk"]
    require(frozen.PLAN["forecastIndex"] == bounds["index"] == report["sha256"] and
            bounds["inputs"][NAME] == report["contract"]["origins"] and
            bounds["inputs"][DATASET] == report["contract"]["inputs"]["source"], "Frozen references disagree")
    return bounds, report


def registered_tables(root):
    """Run on the original content-addressed files, independently of live pointers."""
    bounds, _ = reference()
    paths = []
    for name, key in ((NAME, bounds["inputs"][NAME]), (INDEX, bounds["index"])):
        path = root / f"{name}-{key}.sqlite"
        require(path.is_file() and not path.is_symlink() and not path.is_junction() and sha(path) == key,
                "Missing original index for reference measurement")
        paths.append(path)
    return seals(*paths)


# Obtained with registered_tables() on the two SHA-verified files from the
# first study. A fresh installation only needs the new live partitions.
ROW_PINS = {
    "origins": (72630, "31f037902df57af02239138aac4fe02f855412aba50c761952c2beb421a01ca2"),
    "models": (3, "29bc9490557a062ce2c12f61f31e5f525e9027511a0172c49c72b321d4b6d753"),
    "scores": (13398, "39bd1f1fe4b16ff5f5b68541df46fd8986e29aa620922469454e667a41480fc3"),
}


def check_rows(tables):
    require(set(tables) == ROW_PINS.keys() and all(
        (tables[k]["rows"], tables[k]["sha256"]) == pin for k, pin in ROW_PINS.items()),
        "Set D observations, features, predictions or explanations differ from the registered study")


def replay():
    from .inventory_summary import rounded

    bounds, original = reference()
    root = study_root()
    source, data = checked_artifact(root, DATASET, {"contract": contract(DATASET)})
    require(source["sha256"] == bounds["inputs"][DATASET], "Different Set D source")
    inputs, features = checked_artifact(root, NAME, {"contract": feature_contract(source["sha256"])})
    meta, scores = checked_artifact(root, INDEX, {"contract": signature(source["sha256"], inputs["sha256"])})
    tables = seals(features, scores)
    check_rows(tables)
    require(meta["models"] == original["models"] and meta["rows"] == original["rows"] == tables["scores"]["rows"]
            and inputs["rows"] == tables["origins"]["rows"], "Rebuilt model or count mismatch")

    # Rejoin verified outcomes at the full business key and compare the locked
    # evaluator's *entire* fold and pooled results, including missing-label bounds.
    with closing(readonly(scores)) as db:
        by_key = frozen.load_scores(db, original["models"])
    batches = defaultdict(list)
    for key, _, value in paired_rows(features, data, source["summary"]["last"]):
        record = by_key.pop(key[:4], None)
        if record:
            snapshot, model, predictions, cutoffs = record
            require(key[5] == snapshot, "Different as-of snapshot")
            target = -1 if value is None else -2 if value < 0 else int(value == 0)
            batches[model].append(frozen.Origin(key[:4], predictions, cutoffs, target))
    require(not by_key and set(batches) == set(original["models"]), "Unmatched risk origins")
    checks = [dict(first=f["fit"]["first"], last=f["fit"]["last"],
                   **frozen.audit(batches[f["modelId"]], f)) for f in original["folds"]]
    pooled = frozen.audit([row for b in batches.values() for row in b], original["pooled"])
    require(rounded(checks) == bounds["folds"] and rounded(pooled) == bounds["pooled"],
            "Different Set D outcomes or sensitivity estimates")
    return dict(schema="inventory.balance-replay.1", classification="RETROSPECTIVE_ONLY",
                frozen=dict(audit=AUDIT_SHA, index=bounds["index"], features=bounds["inputs"][NAME],
                            forecast=bounds["implementations"][frozen.REFERENCE], protocol=frozen.PIN),
                current=meta, tables=tables, evaluatedFolds=len(checks), pooled=rounded(pooled),
                comparison="All key-ordered columns including snapshot, vector, model text, scores and explanation. "
                           "Exact row digests. Same registered outcomes, choices and bounds at published precision.",
                verifier=sha(Path(__file__)))


if __name__ == "__main__":
    reserve(1_000_000)
    result = replay()
    publish(study_root()/"balance-replay.json", result)
    print(json.dumps(result, indent=2))
