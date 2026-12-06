"""Replay learned checkpoints against pinned arrays in their original device profile."""

import argparse
import json
import math
import os
import sys
from collections import Counter
from pathlib import Path
from statistics import mean

import numpy as np

os.environ["CUBLAS_WORKSPACE_CONFIG"] = ":4096:8"

import torch

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(CANONICAL), str(STAGE)]

from packages.retailaction_events import load_bundle
from packages.retailaction_learned_evaluation import (
    SEEDS,
    choose_threshold,
    evaluate_raw,
    objective,
    probabilities,
)
from packages.retailaction_learned_model import VideoEventModel, load_checkpoint, state_digest
from packages.retailaction_reliability_evaluation import compare_matches
from packages.retailaction_reliability_evaluation.bootstrap import paired_presence_bootstrap
from packages.retailaction_reliability_evaluation.thresholds import raw_presence_pr
from packages.retailaction_research_evaluation import evaluate_research
from scripts.evaluate_ra05_learned import (
    _load_scope,
    comparators,
    development,
    read,
    require,
    run_dir,
    sha,
    validation,
)


def verify_cache(report, registry):
    manifest_path = report / "video-rgb8-112-v1/manifest.json"
    digest = sha(manifest_path)
    require(digest == registry["cache_manifest_sha256"], "Unpinned cache manifest")
    manifest = read(manifest_path)
    require(
        manifest["dataset_revision"] == registry["dataset_revision"]
        and manifest["test_selected"] is False
        and manifest["input_modalities"] == ["RGB"],
        "RGB cache lineage differs",
    )
    spec = manifest["file"]
    file = manifest_path.parent / spec["path"]
    require(
        file.name == "rgb.npy"
        and file.parent == manifest_path.parent
        and sha(file) == spec["sha256"],
        "Unpinned RGB file",
    )
    rgb = np.load(file, mmap_mode="r", allow_pickle=False)
    keys = [tuple(key) for key in manifest["keys"]]
    lookup = {key: i for i, key in enumerate(keys)}
    require(
        rgb.dtype == np.uint8
        and rgb.shape == (len(keys), 2, 8, 112, 112, 3)
        and len(lookup) == len(keys) == 4653
        and {key[0] for key in lookup} == {"train", "validation"},
        "Invalid RGB cache dimensions/split",
    )
    return rgb, lookup, digest


def forward(model, rgb, indices, device, batch_size):
    model.eval()
    result = []
    with torch.inference_mode():
        for begin in range(0, len(indices), batch_size):
            source = np.asarray(rgb[indices[begin : begin + batch_size]])
            pred = model(torch.from_numpy(source).to(device))
            result.append(
                {key: value.detach().float().cpu().numpy() for key, value in pred.items()}
            )
    return {key: np.concatenate([entry[key] for entry in result]) for key in result[0]}


def verify_count_math(predictions, annotations, ids, declared):
    actual = Counter(row["sample_id"] for row in annotations)
    output = Counter(row["sample_id"] for row in predictions)
    offsets = [output[sid] - actual[sid] for sid in ids]
    expected = {
        "sample_count": len(ids),
        "count_mae": sum(map(abs, offsets)) / len(ids),
        "count_bias": sum(offsets) / len(ids),
        "proposal_count": sum(output.values()),
    }
    for name, value in expected.items():
        require(declared["reliability"][name] == value, f"Independent count metric differs: {name}")
    tp = len(actual.keys() & output.keys())
    fp = len(output.keys() - actual.keys())
    fn = len(actual.keys() - output.keys())
    tn = len(ids) - tp - fp - fn
    expected_presence = {"tp": tp, "tn": tn, "fp": fp, "fn": fn}
    require(
        all(declared["presence"][key] == value for key, value in expected_presence.items()),
        "Independent full-cohort TP/FP/FN/TN differ",
    )


def replay_checkpoint(target, result, device, rgb, indices, scope, raw):
    require(result["device"] == device, f"Use saved inference device: {target.name}")
    environment = result["environment"]
    require(
        environment["dtype"] == "FP32"
        and environment["cublas_workspace_config"] == os.environ["CUBLAS_WORKSPACE_CONFIG"]
        and environment["torch"] == torch.__version__
        and (device != "cuda" or environment["device"] == torch.cuda.get_device_name()),
        f"Inference profile differs: {target.name}",
    )
    model, state = load_checkpoint(target / "model.pt", result["checkpoint_sha256"], device)
    require(
        state["metadata"] == result["metadata"]
        and state["kind"] == result["kind"]
        and sum(parameter.numel() for parameter in model.parameters() if parameter.requires_grad)
        == result["parameters_trainable"],
        "Checkpoint metadata or parameter count differs",
    )
    torch.manual_seed(result["seed"])
    initial_digest = state_digest(VideoEventModel(result["kind"]))
    require(
        state_digest(model) == result["state_sha256"]
        and initial_digest == result["initial_state_sha256"]
        and initial_digest != result["state_sha256"],
        "Missing semantic update lineage",
    )
    batch_size = result["inference"][scope]["batch_size"]
    require(
        batch_size == (2 if scope == "validation" else environment["batch_size"]),
        f"Inference batch size differs: {target.name}/{scope}",
    )
    replay = forward(model, rgb, indices, device, batch_size)
    require(
        replay.keys() == raw.keys()
        and all(np.array_equal(value, raw[key]) for key, value in replay.items()),
        f"Raw checkpoint replay differs: {target.name}/{scope}",
    )
    return replay


def verify_preliminary(report, registry, pin, family, rgb, lookup, cache_sha, ids, truth, device):
    seed = registry["export_seed"]
    target = run_dir(report, family, seed)
    result = read(target / "result.json")
    specification = registry["families"][family]
    cohort = specification["cohort"]
    manifest = report / "TRAINING_DATA_MANIFESTS" / f"{cohort}.json"
    require(sha(manifest) == registry["cohorts"][cohort], "Unpinned fitting manifest")
    fitting = read(manifest)["sample_ids"]
    metadata = result["metadata"]
    require(
        result["phase"] == "train"
        and result["status"] == "PASS"
        and result["test_used"] is False
        and result["family"] == family
        and result["seed"] == seed
        and result["kind"] == specification["kind"]
        and result["cohort"] == cohort
        and result["optimizer_updates"] > 0
        and result["parameter_max_delta"] > 0
        and metadata["registry_sha256"] == pin
        and metadata["cache_manifest_sha256"] == cache_sha
        and metadata["source_hashes"] == registry["source_hashes"]
        and metadata["fitting_ids"] == fitting
        and set(fitting).isdisjoint(ids)
        and metadata["input_modalities"] == ["RGB"]
        and all(
            metadata[key] == result[key] for key in ("family", "kind", "cohort", "seed", "phase")
        ),
        f"Preliminary checkpoint lineage differs: {target.name}",
    )
    scopes = {}
    for scope, sample_ids in (("fitting", fitting), ("development", ids)):
        arrays = target / f"{scope}-raw.npz"
        info = result["inference"][scope]
        require(
            info["sample_ids"] == sample_ids and sha(arrays) == info["arrays_sha256"],
            f"Raw array drift: {scope}",
        )
        with np.load(arrays, allow_pickle=False) as archive:
            raw = dict(archive)
        indices = [lookup["train", sid] for sid in sample_ids]
        replay = replay_checkpoint(target, result, device, rgb, indices, scope, raw)
        scopes[scope] = {"clips": len(sample_ids), "arrays_sha256": info["arrays_sha256"]}
    reference = {
        "revision": f"ra05-{target.name}",
        "checkpoint_sha256": result["checkpoint_sha256"],
        "preprocess_sha256": registry["cache_config_sha256"],
        "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
    }
    scores, records = evaluate_raw(
        replay, ids, truth, reference, split="train", gate=None, event_cut=0.3
    )
    screen_path = target / "development-screen.json"
    screen = read(screen_path)
    verify_count_math(records, truth, ids, screen["metrics"])
    require(
        screen["used_validation"] is False
        and screen["scope"] == "train/DEV_MODEL_SELECTION1024"
        and screen["operating_point"] == {"presence": None, "event": 0.3}
        and screen["metrics"] == scores
        and screen["objective"] == objective(scores)
        and screen["useful_for_confirmation"]
        == (
            scores["clip_classification"]["macro"]["f1"] > 0.15
            and scores["temporal"]["micro"]["f1"] > 0.10
        ),
        f"Preliminary development screen differs: {target.name}",
    )
    return {
        "scope": "train/DEV_MODEL_SELECTION1024",
        "cache_manifest_sha256": cache_sha,
        "seed": seed,
        "checkpoint_sha256": result["checkpoint_sha256"],
        "screen_sha256": sha(screen_path),
        "scopes": scopes,
        "raw_arrays_exact": True,
        "state_update_digest_distinct": True,
    }


def verify_family(
    report, registry, pin, family, rgb, lookup, cache_sha, scope, ids, truth, device, evidence
):
    raw, refs = _load_scope(report, family, scope, ids, pin, registry)
    split = "train" if scope == "development" else "validation"
    indices = [lookup[split, sid] for sid in ids]
    selection_path = report / "VALIDATION_RESULTS" / f"{family.lower()}-selection.json"
    selection = read(selection_path)
    if scope == "development":
        verify_threshold_decision(selection, registry["thresholds"])
        independent = choose_threshold(raw, ids, truth, refs, registry["thresholds"])
        require(
            {key: selection[key] for key in independent} == json.loads(json.dumps(independent)),
            "Train-dev threshold grids or choices differ",
        )
    gate = selection["selected"]["presence_threshold"]
    event = selection["selected"]["event_threshold"]
    variants = {
        "ungated": (None, 0.3),
        "fixed": (0.5, 0.3),
        "event_only_selected": (None, event),
        "selected": (gate, event),
    }
    receipts = {}
    for seed in SEEDS:
        target = run_dir(report, family, seed)
        result = read(target / "result.json")
        replay = replay_checkpoint(target, result, device, rgb, indices, scope, raw[seed])
        rows = {}
        for variant, (gate, event) in variants.items():
            name = f"{scope}-{variant}"
            old = read(target / f"{name}-evaluation.json")
            scores, events = evaluate_raw(
                replay, ids, truth, refs[seed], split=split, gate=gate, event_cut=event
            )
            verify_count_math(events, truth, ids, old)
            require(
                {key: value for key, value in old.items() if key != "prediction_manifest_sha256"}
                == scores,
                f"Evaluation metrics differ: {target.name}/{name}",
            )
            bundle = load_bundle(
                target / "engine",
                name,
                source_type="PREDICTION",
                expected_manifest_sha256=old["prediction_manifest_sha256"],
            )
            require(
                bundle.manifest["sample_ids"] == ids
                and set(bundle.manifest["coverage"].values()) == {"PROCESSED"}
                and list(bundle.records) == events,
                f"Predictions differ: {target.name}/{name}",
            )
            rows[variant] = {
                "manifest_sha256": bundle.manifest_sha256,
                "samples": len(ids),
                "predictions_exact": True,
            }
            if scope == "validation" and variant == "selected":
                path = target / "validation-selected-diagnostics.json"
                annotation, references = evidence
                verify_validation_diagnostics(path, bundle, annotation, references, replay, seed)
                rows[variant]["diagnostics_sha256"] = sha(path)
        receipts[seed] = {
            "checkpoint_sha256": result["checkpoint_sha256"],
            "raw_arrays_exact": True,
            "state_update_digest_distinct": True,
            "variants": rows,
        }
    return {"cache_manifest_sha256": cache_sha, "seeds": receipts, "scope": split}


def verify_validation_diagnostics(path, candidate, annotation, references, raw, seed):
    ids = annotation.manifest["sample_ids"]
    truth = dict.fromkeys(ids, False)
    for row in annotation.records:
        truth[row["sample_id"]] = True
    expected = {
        "presence_pr_raw": raw_presence_pr(ids, probabilities(raw), list(truth.values())),
        "normalized": evaluate_research(candidate, annotation),
        "common_contact": {
            key: compare_matches(baseline, candidate, annotation)
            for key, baseline in references.items()
        },
        "paired_presence": {
            key: paired_presence_bootstrap(baseline, candidate, annotation, seed=seed)
            for key, baseline in references.items()
        },
    }
    actual = read(path)
    require(
        {key: actual[key] for key in expected} == json.loads(json.dumps(expected)),
        f"Validation diagnostics differ: {path}",
    )


def verify_threshold_decision(receipt, policy):
    grid = receipt["grid"]
    observed = [(row["presence_threshold"], row["event_threshold"]) for row in grid]
    require(
        observed == [(gate, cut) for gate in policy["presence"] for cut in policy["event"]],
        "Threshold grid differs from registry",
    )
    best, best_rank, fallback = None, None, None
    for (gate, cut), row in zip(observed, grid, strict=True):
        row_seeds = row["seeds"]
        require(set(row_seeds) == set(map(str, SEEDS)), "Threshold grid seed set differs")
        values = list(row_seeds.values())
        recall = [value["presence_recall"] for value in values]
        objectives = []
        for value in values:
            measured = [
                value[key] for key in ("balanced_accuracy", "put_f1", "macro_f1", "temporal_f1")
            ]
            calculated = (
                None if None in measured else (sum(measured) + 1 / (1 + value["count_mae"])) / 5
            )
            if calculated is None:
                require(value["objective"] is None, "Unavailable seed objective is numeric")
            else:
                require(
                    math.isclose(value["objective"], calculated, abs_tol=1e-12),
                    "Seed objective differs",
                )
                objectives.append(calculated)
        eligible = (
            len(objectives) == len(SEEDS)
            and mean(recall) >= policy["mean_sensitivity_floor"]
            and min(recall) >= policy["each_seed_sensitivity_floor"]
        )
        require(row["eligible"] is eligible, "Threshold feasibility differs")
        require(
            math.isclose(
                row["mean_put_precision"],
                mean(value["put_precision"] for value in values),
                abs_tol=1e-12,
            ),
            "Threshold Put precision differs",
        )
        if len(objectives) == len(SEEDS):
            require(
                math.isclose(row["mean_objective"], mean(objectives), abs_tol=1e-12),
                "Mean objective differs",
            )
        else:
            require(row["mean_objective"] is None, "Unavailable mean objective is numeric")
        if eligible:
            gate_value = -1 if gate is None else gate
            rank = (
                row["mean_objective"],
                row["mean_put_precision"],
                -abs(gate_value - 0.5),
                -abs(cut - 0.3),
                -gate_value,
                -cut,
            )
            if best_rank is None or rank > best_rank:
                best, best_rank = row, rank
        if (gate, cut) == (0.5, 0.3):
            fallback = row
    require(receipt["feasible"] is (best is not None), "Family threshold eligibility differs")
    require(
        receipt["selected"] == (best if best is not None else fallback),
        "Selected threshold differs",
    )


def verify_model_selection(report, pin, registry, families):
    path = report / "MODEL_SELECTION.json"
    final = read(path)
    completed = final["completed_families"]
    require(
        final["registry_sha256"] == pin
        and final["used_validation"] is False
        and set(families) <= set(completed) <= set(registry["families"])
        and completed == sorted(set(completed))
        and final["export_seed"] == registry["export_seed"]
        and final["default_promotion"] is False
        and set(final["threshold_receipt_sha256"]) == set(completed),
        "Family selection provenance differs",
    )
    ranks = {}
    for family in completed:
        receipt_path = report / "VALIDATION_RESULTS" / f"{family.lower()}-selection.json"
        require(
            sha(receipt_path) == final["threshold_receipt_sha256"][family],
            "Threshold receipt drift",
        )
        receipt = read(receipt_path)
        require(
            receipt["registry_sha256"] == pin
            and receipt["family"] == family
            and receipt["used_validation"] is False
            and receipt["development_manifest_sha256"]
            == registry["cohorts"]["DEV_MODEL_SELECTION1024"],
            "Selected threshold lineage differs",
        )
        verify_threshold_decision(receipt, registry["thresholds"])
        if receipt["feasible"]:
            selected = receipt["selected"]
            parameters = [
                read(run_dir(report, family, seed) / "result.json")["parameters_trainable"]
                for seed in SEEDS
            ]
            ranks[family] = [
                selected["mean_objective"],
                selected["mean_put_precision"],
                -mean(parameters),
            ]
    winner = max(sorted(ranks), key=ranks.get) if ranks else None
    qualification = (
        "BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE" if winner else "NO_FEASIBLE_CANDIDATE"
    )
    require(
        final["family"] == winner
        and final["qualification"] == qualification
        and final["development_keys"] == ranks,
        "Independent family ranking differs",
    )
    return sha(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--families", nargs="+", required=True)
    parser.add_argument(
        "--scope", choices=["preliminary", "development", "validation"], required=True
    )
    parser.add_argument("--device", choices=["cpu", "cuda"], required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    require(not args.out.exists(), "Use a fresh QA output")
    report = args.report
    pin = args.registry_sha
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    require(sha(registry_path) == pin, "Registry drift")
    registry = read(registry_path)
    require(set(args.families) <= set(registry["families"]), "Unregistered replay family")
    for path, digest in registry["source_hashes"].items():
        source = CANONICAL / path
        if not source.is_file():
            source = STAGE / path
        require(sha(source) == digest, f"Generator source drift: {path}")
    rgb, lookup, cache_sha = verify_cache(report, registry)
    selection_sha = None
    evidence = None
    if args.scope in ("preliminary", "development"):
        ids, truth, _ = development(report, registry["cohorts"]["DEV_MODEL_SELECTION1024"])
        if args.scope == "development" and (report / "MODEL_SELECTION.json").is_file():
            selection_sha = verify_model_selection(report, pin, registry, args.families)
    else:
        selection_sha = verify_model_selection(report, pin, registry, args.families)
        annotations = validation()
        ids, truth = annotations.manifest["sample_ids"], annotations.records
        evidence = (annotations, comparators())
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    torch.backends.cudnn.allow_tf32 = False
    torch.backends.cuda.matmul.allow_tf32 = False
    completed = {}
    for family in args.families:
        context = (report, registry, pin, family, rgb, lookup, cache_sha)
        if args.scope == "preliminary":
            completed[family] = verify_preliminary(*context, ids, truth, args.device)
        else:
            completed[family] = verify_family(
                *context, args.scope, ids, truth, args.device, evidence
            )
        print(f"Independent replay PASS {family}/{args.scope}", flush=True)
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(
            {
                "status": "PASS",
                "asset_class": "real",
                "executor": os.environ.get("SMARTSTORE_EXECUTOR", "local_operator"),
                "implementation_author": "/root/front",
                "device": args.device,
                "torch": torch.__version__,
                "inference_threads": torch.get_num_threads(),
                "test_used": False,
                "registry_sha256": pin,
                "model_selection_sha256": selection_sha,
                "families": completed,
            },
            stream,
            indent=2,
            allow_nan=False,
        )
        stream.write("\n")


if __name__ == "__main__":
    main()
