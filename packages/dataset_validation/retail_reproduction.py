"""Verify file identities locally and exact logical payloads against the Windows benchmark."""
import hashlib
import json
import platform
import sqlite3
import struct
import subprocess
import zlib
from contextlib import closing, contextmanager

import numpy as np

from packages.dataset_manifest.freshretail import (
    DAYS, DAY, EVAL, PAIRS, REPO, REV, TRAIN, digest, require, sha, verify_file,
)
from packages.retail_dashboard.retail_features import HORIZONS
from packages.retail_dashboard.retail_training import load_locked
from .retail_crosscheck import report

REFERENCE = REPO / "reports/tasks/real_retail_intelligence_v1/reproduction.json"


@contextmanager
def readonly(root, metadata, name):
    index = metadata["index"]
    file = root / name
    require(metadata["revision"] == REV and name == index["name"] and not file.is_symlink()
            and file.stat().st_size == index["bytes"] and sha(file) == index["sha256"],
            f"Unverified index {name}")
    with closing(sqlite3.connect(file.as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        yield db


def observation_payload(db):
    # Database headers, page layout and compression streams can be platform-specific.
    h = hashlib.sha256()
    n = 0
    for i, store, sku, category, city, block in db.execute(
            "SELECT ordinal,store,product,category,city,days FROM series ORDER BY ordinal"):
        require(i == n, "Unordered observation index")
        data = zlib.decompressobj()
        raw = data.decompress(block, DAY.itemsize*DAYS+1)
        require(len(raw) == DAY.itemsize*DAYS and data.eof and not data.unused_data, "Observation size")
        h.update(struct.pack("<5I", i, store, sku, category, city))
        h.update(raw)
        n += 1
    require(n == PAIRS, "Incomplete observation index")
    return h.hexdigest()


def score_payload(db, thresholds):
    # Exact IEEE-754 binary32 values, including -1 for every ineligible origin.
    scores = [hashlib.sha256() for _ in HORIZONS]
    decisions = hashlib.sha256()
    handle = db.execute("SELECT ordinal,scores FROM risk ORDER BY ordinal")
    n = 0
    while rows := handle.fetchmany(512):
        require(all(i == n+j and len(v) == 7*16*4*4 for j, (i, v) in enumerate(rows)), "Corrupt scores")
        p = np.frombuffer(b"".join(v for _, v in rows), dtype="<f4").reshape(-1, 4)
        require(((p == -1) | ((p >= 0) & (p <= 1))).all(), "Invalid scores")
        for j, h in enumerate(scores):
            h.update(p[:, j].tobytes())
        decisions.update((p >= np.asarray(thresholds, dtype="<f4")).tobytes())
        n += len(rows)
    require(n == PAIRS, "Incomplete risk index")
    return {str(k): h.hexdigest() for k, h in zip(HORIZONS, scores, strict=True)}, decisions.hexdigest()


def contribution_payload(db, expected):
    h = hashlib.sha256()
    n = 0
    for i, slot, row in db.execute("SELECT ordinal,slot,payload FROM explanations ORDER BY ordinal,slot"):
        require(0 <= i < PAIRS and 0 <= slot < 112 and len(row) == 48, "Invalid attribution")
        h.update(struct.pack("<2I", i, slot))
        h.update(row)
        n += 1
    require(n == expected, "Missing attributions")
    return h.hexdigest()


def measure(root):
    for item in [TRAIN, EVAL]:
        verify_file(root, item)
    training, model = load_locked(root)
    evaluation = report(root, "evaluation.json")
    explanations = report(root, "explanations.json")
    profile = report(root, "profile.json")
    policy = report(root, "policy.json")
    require(explanations["riskIndex"] == evaluation["index"]["sha256"]
            and explanations["modelSha256"] == policy["modelSha256"]
            and explanations["signals"] == policy["rawSignals"], "Attribution lineage")
    methods = {}
    for key, row in training["selection"].items():
        methods[key] = [row["name"], row["thresholds"][row["name"]]]
    with readonly(root, profile, "observations.sqlite") as db:
        observations = observation_payload(db)
    with readonly(root, evaluation, "risk.sqlite") as db:
        scores, flags = score_payload(db, [methods[str(k)][1] for k in HORIZONS])
    with readonly(root, explanations, "explanations.sqlite") as db:
        terms = contribution_payload(db, policy["rawSignals"])
    output = subprocess.check_output(["node", "scripts/retail_policy.mjs", "--verify"],
                                     cwd=REPO, timeout=180)
    work = json.loads(output)
    require(work["bundle"] == policy["top10BundleChecksum"], "Wrong bundle")
    return {"schemaVersion": "retail.reproduction.v1", "revision": REV,
            "content": {"train": TRAIN["sha256"], "eval": EVAL["sha256"], "manifest": training["manifestSha256"],
                        "protocol": training["protocolSha256"], "methods": methods, "observations": observations,
                        "scores": scores, "signals": flags, "terms": terms, "top10Decisions": work["decisions"],
                        "policyCounts": digest(policy["policies"])},
            "local": {"platform": platform.system(), "python": platform.python_version(),
                      "sqlite": sqlite3.sqlite_version, "zlib": zlib.ZLIB_RUNTIME_VERSION,
                      "modelFile": training["artifactSha256"], "threeHourModel": policy["modelSha256"],
                      "threeHourComponents": {k: digest(v) for k, v in model["horizons"]["3"].items()},
                      "top10Bundle": work["bundle"],
                      "indexes": {v["index"]["name"]: v["index"]["sha256"]
                                  for v in (profile, evaluation, explanations)}}}


def compare(root):
    observed = measure(root)
    reference = json.loads(REFERENCE.read_text("utf8"))
    print(json.dumps(observed, allow_nan=False, indent=2), flush=True)
    for key in ["schemaVersion", "revision", "content"]:
        require(reference[key] == observed[key], f"Mismatch with the reference {key}. Keep results separate.")
    return {"comparison": "EXACT_LOGICAL_MATCH", "reference": sha(REFERENCE),
            "localDetailsEqual": observed["local"] == reference["local"]}
