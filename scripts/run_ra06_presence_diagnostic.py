"""Train isolated CPU D2 presence heads from frozen RGB-only clip embeddings."""

import argparse
import ctypes
import hashlib
import json
import sys
import time
from ctypes import wintypes
from pathlib import Path

import numpy as np
import torch

STAGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(STAGE))

from packages.retailaction_presence_diagnostic import (
    bootstrap_auc,
    distributions,
    fit_scaler,
    fitting_policy,
    fixed_metrics,
    make_head,
    roc_auc,
    threshold_curve,
)

DEFAULT = STAGE / "reports/generated/ra-06-retailaction"
CANONICAL = Path("D:/Đồ án liên ngành")
PRIOR = CANONICAL / "reports/generated/ra-05-retailaction"
SOURCE = CANONICAL / "reports/generated/ra-01-retailaction/EVIDENCE/sample_index.jsonl"
SOURCE_SHA = "a9114ae7bf31381cb522131ecc199d2bd51886b358bb28a9b7c7ace2e4b36349"
RA05_CACHE_MANIFEST_SHA = "7dc847a280a2ff51f152d30abba0e5e3c1ea6abf5a64634d2d6b575cb8bb3adb"
COHORTS = {
    "S1": ("S1", "31eee07cab5e85510c80aae38a72df08804cf2c44f58c948979a68755975cfce", 1024, 77),
    "S2": (
        "S2_BACKGROUND_ENRICHED",
        "6c3f487da9894e2092a263760fb634a546cdc3f97abfc635c357ac3e0ba8c84a",
        2352,
        1405,
    ),
    "DEV": (
        "DEV_MODEL_SELECTION1024",
        "23c180080b8c563ff353b554ea4548dbc9de769f8f45a0bb6ae1f8026361c994",
        1024,
        108,
    ),
}
SOURCES = (
    "scripts/run_ra06_presence_diagnostic.py",
    "packages/retailaction_presence_diagnostic/__init__.py",
)
POLICY = fitting_policy()


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.write("\n")


def check(okay, message):
    if not okay:
        raise ValueError(message)


def windows_peak_ram():
    class Memory(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (key, ctypes.c_size_t)
            for key in (
                "PeakWorkingSetSize",
                "WorkingSetSize",
                "QuotaPeakPagedPoolUsage",
                "QuotaPagedPoolUsage",
                "QuotaPeakNonPagedPoolUsage",
                "QuotaNonPagedPoolUsage",
                "PagefileUsage",
                "PeakPagefileUsage",
            )
        ]

    memory = Memory()
    memory.cb = ctypes.sizeof(memory)
    process = ctypes.windll.kernel32.GetCurrentProcess
    process.restype = wintypes.HANDLE
    query = ctypes.windll.psapi.GetProcessMemoryInfo
    query.argtypes = [wintypes.HANDLE, ctypes.POINTER(Memory), wintypes.DWORD]
    if not query(process(), ctypes.byref(memory), memory.cb):
        raise RuntimeError("Windows process RAM query failed")
    return memory.PeakWorkingSetSize


def cohort_ids():
    ids = {}
    for alias, (filename, digest, n, _) in COHORTS.items():
        path = PRIOR / "TRAINING_DATA_MANIFESTS" / (filename + ".json")
        check(sha(path) == digest, f"Historical cohort hash differs: {alias}")
        scope = read(path)
        keys = scope["sample_ids"]
        check(
            scope["dataset"]["split"] == "train" and len(keys) == len(set(keys)) == n,
            f"Invalid cohort: {alias}",
        )
        ids[alias] = keys
    check(
        set(ids["S1"]) <= set(ids["S2"]) and not set(ids["S2"]) & set(ids["DEV"]),
        "Fitting/dev overlap",
    )
    return ids


def load_labels(ids):
    check(sha(SOURCE) == SOURCE_SHA, "RA01 annotation index hash differs")
    allowed = set().union(*ids.values())
    labels = {}
    with SOURCE.open(encoding="utf-8") as stream:
        for line in stream:
            row = json.loads(line)
            if row["split"] == "train" and row["sample_id"] in allowed:
                check(row["sample_id"] not in labels, "Duplicate matching annotation")
                labels[row["sample_id"]] = int(bool(row["labels"]))
    check(set(labels) == allowed, "Missing train annotations")
    arrays = {
        alias: np.array([labels[key] for key in keys], dtype=np.float32)
        for alias, keys in ids.items()
    }
    for alias, (_, _, _, negatives) in COHORTS.items():
        check(int((arrays[alias] == 0).sum()) == negatives, f"Unexpected class balance: {alias}")
    return arrays


def load_features(report, registry, ids):
    root = report / "DIAGNOSTIC_FEATURES"
    path = root / "manifest.json"
    pin = registry["diagnostic_feature_manifest_sha256"]
    check(sha(path) == pin, "Diagnostic feature manifest hash differs")
    manifest = read(path)
    cache_path = PRIOR / "video-rgb8-112-v1/manifest.json"
    check(sha(cache_path) == RA05_CACHE_MANIFEST_SHA, "RA05 cache manifest hash differs")
    keys = manifest["whole_keys"]
    allowed = set(ids["S2"]) | set(ids["DEV"])
    expected = [key for key in read(cache_path)["keys"] if key[0] == "train" and key[1] in allowed]
    check(
        keys == expected and len(keys) == len(set(map(tuple, keys))) == len(allowed),
        "Whole-clip train-only keys differ",
    )
    filename = root / "whole-l1.npy"
    artifact = manifest["files"]["whole-l1.npy"]
    check(sha(filename) == artifact["sha256"], "Whole-clip feature bytes differ")
    features = np.load(filename, mmap_mode="r", allow_pickle=False)
    check(
        features.shape == (len(keys), POLICY["width"]) and features.dtype == np.float32,
        "Whole-clip feature shape differs",
    )
    return features, {tuple(key): idx for idx, key in enumerate(keys)}, pin


def normalized_arrays(features, positions, fitting_ids, development_ids):
    # Only these qualified train keys are read into CPU model arrays.
    fit = np.array(features[[positions[("train", key)] for key in fitting_ids]], copy=True)
    dev = np.array(features[[positions[("train", key)] for key in development_ids]], copy=True)
    check(np.isfinite(fit).all() and np.isfinite(dev).all(), "Nonfinite train-only features")
    for array in (fit, dev):
        check(
            np.all(array[:, -2:] == 1),
            "Registered full paired scope unexpectedly has a missing view",
        )
    mean, scale = fit_scaler(fit)
    return (fit - mean) / scale, (dev - mean) / scale, mean, scale


def predict(model, values):
    model.eval()
    with torch.inference_mode():
        logits = model(torch.from_numpy(values)).squeeze(-1)
        return torch.sigmoid(logits).numpy()


def support(values):
    return {"positive": int((values == 1).sum()), "negative": int((values == 0).sum())}


def fit_cohort(target, alias, ids, labels, features, positions, lineage):
    start = time.perf_counter()
    torch.manual_seed(POLICY["seed"])
    rng = np.random.default_rng(POLICY["seed"])
    x, dev, center, scale = normalized_arrays(features, positions, ids[alias], ids["DEV"])
    y = labels[alias]
    model = make_head()
    optimizer = torch.optim.Adam(model.parameters(), lr=POLICY["lr"])
    pos_weight = float((y == 0).sum() / (y == 1).sum())
    objective = torch.nn.BCEWithLogitsLoss(pos_weight=torch.tensor(pos_weight))
    history, updates = [], 0
    for epoch in range(POLICY["epochs"]):
        model.train()
        order = rng.permutation(len(x))
        losses = []
        for start_idx in range(0, len(x), POLICY["batch_size"]):
            indices = order[start_idx : start_idx + POLICY["batch_size"]]
            optimizer.zero_grad(set_to_none=True)
            scores = model(torch.from_numpy(x[indices])).squeeze(-1)
            loss = objective(scores, torch.from_numpy(y[indices]))
            check(bool(torch.isfinite(loss)), "D2 nonfinite loss")
            loss.backward()
            optimizer.step()
            updates += 1
            losses.append(loss.item())
        history.append({"epoch": epoch + 1, "mean_batch_weighted_BCE": float(np.mean(losses))})
    fit_score, dev_score = predict(model, x), predict(model, dev)
    check(
        np.isfinite(fit_score).all() and np.isfinite(dev_score).all(),
        "D2 nonfinite exported scores",
    )
    target.mkdir(exist_ok=False)
    torch.save(
        {"state_dict": model.state_dict(), "metadata": lineage, "cohort": alias}, target / "head.pt"
    )
    np.savez(target / "scaler.npz", mean=center, scale=scale, fit_samples=len(x))
    for scope, keys, scores, truth in (
        ("fit", ids[alias], fit_score, y),
        ("dev", ids["DEV"], dev_score, labels["DEV"]),
    ):
        np.savez(
            target / f"{scope}-scores.npz", sample_ids=np.array(keys), score=scores, labels=truth
        )
    restored = make_head()
    artifact = torch.load(target / "head.pt", map_location="cpu", weights_only=True)
    restored.load_state_dict(artifact["state_dict"], strict=True)
    check(
        np.array_equal(fit_score, predict(restored, x))
        and np.array_equal(dev_score, predict(restored, dev)),
        "D2 checkpoint replay differs",
    )
    interval = bootstrap_auc(dev_score, labels["DEV"])
    metrics = fixed_metrics(dev_score, labels["DEV"], POLICY["threshold"])
    candidate_flag = (
        interval["percentile95"][0] > 0.5
        and metrics["sensitivity"] >= 0.75
        and metrics["specificity"] >= 0.55
        if interval["percentile95"] and None not in (metrics["sensitivity"], metrics["specificity"])
        else None
    )
    result = {
        "asset_class": "real",
        "status": "PASS",
        "task": "BINARY_PRESENCE_DIAGNOSTIC",
        "cohort": alias,
        "fit_support": support(y),
        "development_support": support(labels["DEV"]),
        "score_semantics": "Uncalibrated sigmoid score, higher means interaction. No proposal gating or event engine output.",
        "positive_weight": pos_weight,
        "optimizer_updates": updates,
        "history": history,
        "fit_score_distributions": distributions(fit_score, y),
        "development_score_distributions": distributions(dev_score, labels["DEV"]),
        "metrics_at_fixed_half": metrics,
        "development_roc_auc": roc_auc(dev_score, labels["DEV"]),
        "development_roc_auc_bootstrap95": interval,
        "development_pr_curve_all_scores": threshold_curve(dev_score, labels["DEV"]),
        "prospective_useful_condition_met": candidate_flag,
        "prospective_useful_condition": "AUC bootstrap lower >0.5 and sensitivity ≥0.75 and specificity ≥0.55 at fixed 0.5; not an integration gate by itself",
        "checkpoint_replay_exact": True,
        "cpu_only": True,
        "torch_version": torch.__version__,
        "numpy_version": np.__version__,
        "fit_only_scaler": True,
        "validation_inferred_or_scored": False,
        "test_used": False,
        "gt_interval_or_contact_input": False,
        "allowed_scope": "S1 or background-enriched S2 fitting; original train-only DEV holdout",
        "hashes": {file.name: sha(file) for file in sorted(target.iterdir())},
        "lineage": lineage,
        "parent_peak_ram_bytes": windows_peak_ram(),
        "wall_s": time.perf_counter() - start,
    }
    write(target / "result.json", result)
    return result


def run(report, registry_sha):
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    check(sha(registry_path) == registry_sha, "Registry pin mismatch")
    registry = read(registry_path)
    check(registry["D2"] == POLICY, "D2 policy differs from frozen registry")
    for key in SOURCES:
        check(
            sha(STAGE / key) == registry["source_hashes"][key], f"Frozen D2 sources changed: {key}"
        )
    ids = cohort_ids()
    features, positions, feature_pin = load_features(report, registry, ids)
    labels = load_labels(ids)
    lineage = {
        "registry_sha256": registry_sha,
        "feature_manifest_sha256": feature_pin,
        "ra01_sample_index_sha256": SOURCE_SHA,
        "cohort_sha256": {key: item[1] for key, item in COHORTS.items()},
        "source_hashes": {key: registry["source_hashes"][key] for key in SOURCES},
    }
    torch.set_num_threads(POLICY["threads"])
    torch.use_deterministic_algorithms(True)
    root = report / "D2_DIAGNOSTIC"
    root.mkdir(exist_ok=False)
    for alias in POLICY["cohorts"]:
        fit_cohort(root / alias, alias, ids, labels, features, positions, lineage)
    write(
        root / "manifest.json",
        {
            "asset_class": "real",
            "task": "BINARY_PRESENCE_DIAGNOSTIC",
            "mode": "RESEARCH",
            "lineage": lineage,
            "cohorts": {alias: sha(root / alias / "result.json") for alias in POLICY["cohorts"]},
            "no_event_artifact": True,
            "validation_used": False,
            "test_used": False,
        },
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=DEFAULT)
    parser.add_argument("--registry-sha")
    parser.add_argument("--policy", action="store_true")
    args = parser.parse_args()
    if args.policy:
        print(json.dumps(POLICY, ensure_ascii=False))
    elif not args.registry_sha:
        parser.error("--registry-sha is required for fitting")
    else:
        run(args.report, args.registry_sha)


if __name__ == "__main__":
    main()
