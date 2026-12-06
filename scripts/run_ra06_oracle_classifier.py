"""Execute registered oracle interval classifier probes; never event predictions."""
# ruff: noqa: E402

import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import numpy as np
import torch
from packages.retailaction_component_diagnostics import CLASSES, classification_metrics
from packages.retailaction_oracle_classifier import POLICY, Head, balanced_steps, fit_normalizer
from scripts.build_ra04_features import peak_memory
from torch import nn


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write(path, value):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(value, stream, indent=2, allow_nan=False)
        stream.write("\n")


def train(target, features, labels, scope, metadata):
    target.mkdir(parents=True, exist_ok=False)
    torch.set_num_threads(2)
    torch.manual_seed(POLICY["seed"])
    torch.use_deterministic_algorithms(True)
    settings = POLICY[scope]
    mean, std = fit_normalizer(features)
    x = torch.from_numpy(((features - mean) / std).astype(np.float32))
    y = torch.tensor(labels, dtype=torch.long)
    head = Head(x.shape[1])
    initial = {name: value.detach().clone() for name, value in head.state_dict().items()}
    optimizer = torch.optim.Adam(head.parameters(), lr=settings["lr"])
    order = (
        np.tile(np.arange(len(labels)), (settings["steps"], 1))
        if scope == "tiny"
        else balanced_steps(labels, settings["steps"])
    )
    start = time.perf_counter()
    losses = []
    for step, selected in enumerate(order):
        if step % 32 == 0 and (
            peak_memory() > metadata["resources"]["max_parent_ram_bytes"]
            or time.perf_counter() - start > metadata["resources"]["per_diagnostic_run_seconds"]
        ):
            raise RuntimeError("ORACLE_CLASSIFIER_RESOURCE_GUARD")
        optimizer.zero_grad(set_to_none=True)
        loss = nn.functional.cross_entropy(head(x[selected]), y[selected])
        if not torch.isfinite(loss):
            raise RuntimeError("NONFINITE_DIAGNOSTIC_LOSS")
        loss.backward()
        if not all(p.grad is not None and torch.isfinite(p.grad).all() for p in head.parameters()):
            raise RuntimeError("NONFINITE_DIAGNOSTIC_GRADIENT")
        optimizer.step()
        losses.append(float(loss.detach()))
    head.eval()
    with torch.inference_mode():
        scores = head(x).softmax(-1).numpy()
    metrics = classification_metrics(labels, scores)
    delta = max(
        float((value.detach() - initial[name]).abs().max())
        for name, value in head.state_dict().items()
    )
    if not delta:
        raise RuntimeError("NO_PARAMETER_UPDATE")
    checkpoint = target / "head.pt"
    with checkpoint.open("xb") as stream:
        torch.save(
            {"state_dict": head.state_dict(), "dimensions": x.shape[1], "metadata": metadata},
            stream,
        )
    loaded = torch.load(checkpoint, weights_only=True, map_location="cpu")
    replay = Head(loaded["dimensions"]).eval()
    replay.load_state_dict(loaded["state_dict"], strict=True)
    with torch.inference_mode():
        if not torch.equal(head(x), replay(x)):
            raise RuntimeError("CLASSIFIER_CHECKPOINT_REPLAY")
    np.savez(target / "normalizer.npz", mean=mean, std=std)
    np.savez(target / "fit-scores.npz", scores=scores, labels=labels)
    exposures = np.bincount(np.asarray(labels)[order].ravel(), minlength=3).tolist()
    result = {
        "asset_class": "real",
        "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
        "use_as_event_engine_prediction": False,
        "phase": scope,
        "metadata": metadata,
        "optimizer_updates": len(order),
        "parameter_max_delta": delta,
        "parameters_trainable": sum(p.numel() for p in head.parameters()),
        "fit_metrics": metrics,
        "class_event_exposures": dict(zip(CLASSES, exposures)),
        "distinct_fit_events": len(labels),
        "loss_first32_mean": float(np.mean(losses[:32])),
        "loss_last32_mean": float(np.mean(losses[-32:])),
        "checkpoint_sha256": sha(checkpoint),
        "normalizer_sha256": sha(target / "normalizer.npz"),
        "fit_scores_sha256": sha(target / "fit-scores.npz"),
        "checkpoint_replay_exact": True,
        "wall_s": time.perf_counter() - start,
        "peak_parent_ram_bytes": peak_memory(),
        "test_used": False,
    }
    return head, mean, std, result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    args = parser.parse_args()
    report = args.report
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    if sha(registry_path) != args.registry_sha:
        raise ValueError("REGISTRY_DRIFT")
    registry = read(registry_path)
    if registry["D1"] != POLICY:
        raise ValueError("ORACLE_POLICY_DRIFT")
    for name, digest in registry["source_hashes"].items():
        if sha(ROOT / name) != digest:
            raise ValueError(f"SOURCE_DRIFT:{name}")
    path = report / "DIAGNOSTIC_FEATURES/manifest.json"
    if sha(path) != registry["diagnostic_feature_manifest_sha256"]:
        raise ValueError("FEATURE_MANIFEST_DRIFT")
    manifest = read(path)
    if (
        manifest["test_selected"]
        or manifest["original_validation_selected"]
        or manifest["use_as_event_engine_prediction"]
    ):
        raise ValueError("DIAGNOSTIC_FEATURE_SCOPE")
    crop_path = report / "ORACLE_CROP_CACHE/manifest.json"
    if sha(crop_path) != manifest["oracle_manifest_sha256"]:
        raise ValueError("ORACLE_CROP_MANIFEST_DRIFT")
    crop = read(crop_path)
    if crop["config_sha256"] != registry["oracle_cache_config_sha256"]:
        raise ValueError("ORACLE_CROP_CONFIG_DRIFT")
    originals = {row["event_key"]: row for row in crop["events"]}
    for name, digest in registry["cohort_hashes"].items():
        if sha(report / "ORACLE_INTERVAL_DIAGNOSTIC" / f"{name}.json") != digest:
            raise ValueError(f"ORACLE_COHORT_DRIFT:{name}")
    lookup = {key: index for index, key in enumerate(manifest["event_keys"])}
    cohorts = {
        name: read(report / "ORACLE_INTERVAL_DIAGNOSTIC" / f"{name}.json")["events"]
        for name in ("S1", "DEV", "TINY_BALANCED")
    }
    for name, rows in cohorts.items():
        if any(row != originals.get(row["event_key"]) for row in rows):
            raise ValueError(f"ORACLE_TARGET_METADATA_DRIFT:{name}")
    if [row["event_key"] for row in cohorts["S1"] + cohorts["DEV"]] != manifest[
        "event_keys"
    ] or len({row["sample_id"] for row in cohorts["TINY_BALANCED"]}) != 24:
        raise ValueError("ORACLE_COHORT_EVENT_JOIN")
    output = report / "D1_DIAGNOSTIC"
    output.mkdir(exist_ok=False)
    results = {}
    names = {
        "F0": "oracle-f0.npy",
        "L1": "oracle-l1.npy",
        "L2": "oracle-l2.npy",
        "MOBILENET": "oracle-mobilenet.npy",
    }
    for representation, name in names.items():
        item = manifest["files"][name]
        path = report / "DIAGNOSTIC_FEATURES" / item["path"]
        if sha(path) != item["sha256"]:
            raise ValueError("FEATURE_ARRAY_DRIFT")
        array = np.load(path, mmap_mode="r", allow_pickle=False)
        if representation != "F0":
            array = array.mean(1).reshape(len(array), -1)
        scopes = {}
        for name, rows in cohorts.items():
            indices = [lookup[row["event_key"]] for row in rows]
            scopes[name] = (
                np.array(array[indices], copy=True),
                np.array([CLASSES.index(row["class"]) for row in rows]),
                [row["event_key"] for row in rows],
            )
        metadata = {
            "registry_sha256": args.registry_sha,
            "feature_manifest_sha256": registry["diagnostic_feature_manifest_sha256"],
            "representation": representation,
            "class_order": list(CLASSES),
            "device": "cpu",
            "seed": 1702,
            "input_prerequisite": "GT temporal interval and conditional frame mapping; RGB otherwise",
            "source_hashes": registry["source_hashes"],
            "resources": registry["resources"],
        }
        x, y, keys = scopes["TINY_BALANCED"]
        _, _, _, tiny = train(
            output / representation / "tiny", x, y, "tiny", {**metadata, "fit_event_keys": keys}
        )
        counts = tiny["fit_metrics"]["per_class"]
        opened = tiny["fit_metrics"]["correct"] >= 23 and all(
            counts[name]["tp"] >= 7 for name in CLASSES
        )
        tiny["expanded_technical_gate_open"] = bool(opened)
        write(output / representation / "tiny/result.json", tiny)
        record = {"tiny": tiny, "expanded": "NOT_RUN_TINY_GATE"}
        if opened:
            x, y, keys = scopes["S1"]
            head, mean, std, full = train(
                output / representation / "expanded",
                x,
                y,
                "expanded",
                {**metadata, "fit_event_keys": keys},
            )
            x_dev, y_dev, dev_keys = scopes["DEV"]
            with torch.inference_mode():
                dev_scores = (
                    head(torch.from_numpy(((x_dev - mean) / std).astype(np.float32)))
                    .softmax(-1)
                    .numpy()
                )
            np.savez(
                output / representation / "expanded/dev-scores.npz", scores=dev_scores, labels=y_dev
            )
            full["dev_scores_sha256"] = sha(output / representation / "expanded/dev-scores.npz")
            full["dev_event_keys"] = dev_keys
            full["dev_metrics"] = classification_metrics(y_dev, dev_scores)
            full["touch_scores"] = {
                "fit_positive": scopes["S1"][1].tolist().count(2),
                "dev_positive_scores": dev_scores[y_dev == 2, 2].tolist(),
                "dev_negative_quantiles": np.quantile(
                    dev_scores[y_dev != 2, 2], [0.25, 0.5, 0.75, 0.95]
                ).tolist(),
            }
            full["train_dev_gap_accuracy"] = (
                full["fit_metrics"]["accuracy"] - full["dev_metrics"]["accuracy"]
            )
            write(output / representation / "expanded/result.json", full)
            record["expanded"] = full
        results[representation] = record
        print(
            json.dumps(
                {
                    "representation": representation,
                    "tiny_correct": tiny["fit_metrics"]["correct"],
                    "expanded": bool(opened),
                }
            ),
            flush=True,
        )
    write(
        output / "result.json",
        {
            "asset_class": "real",
            "scope": "ORACLE_INTERVAL_DIAGNOSTIC",
            "use_as_event_engine_prediction": False,
            "registry_sha256": args.registry_sha,
            "representations": results,
            "test_used": False,
        },
    )


if __name__ == "__main__":
    main()
