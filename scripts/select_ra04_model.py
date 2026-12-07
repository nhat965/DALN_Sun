"""Execute pre-registered train-development family selection; no validation metric input."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def select(report, pin):
    registry = read(report / "EXPERIMENT_REGISTRY.json")
    if sha(report / "EXPERIMENT_REGISTRY.json") != pin:
        raise ValueError("REGISTRY_PIN_MISMATCH")
    candidates = {}
    inputs = {}
    rejected = {}
    for family in registry["model_selection"]["families"]:
        if family in registry["blocked_families"]:
            rejected[family] = registry["blocked_families"][family]
            continue
        path = report / f"VALIDATION_RESULTS/{family.lower()}-selection.json"
        if not path.exists():
            rejected[family] = "NOT_RUN under registered conditional policy"
            continue
        decision = read(path)
        if (
            decision["used_validation"] is not False
            or decision["selection_scope"] != "train/DEV_MODEL_SELECTION1024"
        ):
            raise ValueError("SELECTION_SCOPE_DRIFT")
        values = []
        for seed in registry["seeds"]:
            run = report / f"TRAINING_RESULTS/{family.lower()}-s{seed}"
            evaluation = read(run / "development-selected-evaluation.json")
            result = read(run / "result.json")
            if (
                evaluation["dataset"]["split"] != "train"
                or result["family"] != family
                or result["seed"] != seed
            ):
                raise ValueError("FAMILY_SCOPE_DRIFT")
            p = evaluation["reliability"]["presence"]
            values.append(
                {
                    "balanced_accuracy": p["balanced_accuracy"],
                    "recall": p["recall"],
                    "put_precision": evaluation["clip_classification"]["per_class"]["put"][
                        "precision"
                    ],
                    "put_recall": evaluation["clip_classification"]["per_class"]["put"]["recall"],
                    "macro": evaluation["clip_classification"]["macro"]["f1"],
                    "temporal": evaluation["temporal"]["micro"]["f1"],
                    "parameters": result["parameters_trainable"],
                }
            )
            inputs[str(run.relative_to(report) / "development-selected-evaluation.json")] = sha(
                run / "development-selected-evaluation.json"
            )
        inputs[str(path.relative_to(report))] = sha(path)
        eligible = (
            np.mean([v["recall"] for v in values])
            >= registry["thresholds"]["mean_sensitivity_floor"]
            and min(v["recall"] for v in values)
            >= registry["thresholds"]["each_seed_sensitivity_floor"]
        )
        if not eligible:
            rejected[family] = "Pre-registered development recall floors not met"
            continue
        candidates[family] = [
            float(np.mean([v["balanced_accuracy"] for v in values])),
            float(np.mean([v["put_precision"] for v in values]))
            if np.mean([v["put_recall"] for v in values]) > 0
            else 0.0,
            float(np.mean([v["macro"] for v in values])),
            float(np.mean([v["temporal"] for v in values])),
            -float(np.mean([v["parameters"] for v in values])),
        ]
    chosen = (
        max(sorted(candidates), key=lambda family: tuple(candidates[family]))
        if candidates
        else None
    )
    result = {
        "asset_class": "real",
        "family": chosen,
        "used_validation": False,
        "export_seed": 1702,
        "qualification": "BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE"
        if chosen
        else "NO_ELIGIBLE_CANDIDATE",
        "default_model": "RA02_MASKED_MEAN_PAIR",
        "default_promotion": False,
        "development_keys": candidates,
        "rejected": rejected,
        "registry_sha256": pin,
        "input_sha256": inputs,
        "selection_script_sha256": sha(Path(__file__)),
        "limitations": "Development-only selection and limited class support; no production or sealed-test claim",
    }
    with (report / "MODEL_SELECTION.json").open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(result, stream, indent=2)
    print(json.dumps(result))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    args = parser.parse_args()
    select(args.report, args.registry_sha)
