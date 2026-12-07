"""Evaluate sealed, already-produced RetailAction prediction tensors."""

import argparse
import hashlib
import json
import sys
from pathlib import Path
from statistics import mean

import numpy as np
import torch

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(STAGE), str(CANONICAL)]

from packages.retailaction_events import annotation_events, load_bundle, publish_bundle
from packages.retailaction_events.contract import REVISION
from packages.retailaction_learned_evaluation import (
    SEEDS,
    choose_threshold,
    evaluate_raw,
    probabilities,
)
from packages.retailaction_reliability_evaluation import compare_matches
from packages.retailaction_reliability_evaluation.bootstrap import paired_presence_bootstrap
from packages.retailaction_reliability_evaluation.thresholds import raw_presence_pr
from packages.retailaction_research_evaluation import evaluate_research
from packages.retailaction_source import RetailActionSource

BASELINE = CANONICAL / "reports/generated/ra-02-retailaction"
PRIOR = CANONICAL / "reports/generated/ra-01-retailaction"
ANNOTATION_PIN = "7964548097d6819b9d56d0765706d47df65b1393572022a583148201ea71af7f"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def publish(path, value):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(value, stream, ensure_ascii=False, indent=2, allow_nan=False)
        stream.write("\n")


def require(condition, text):
    if not condition:
        raise ValueError(text)


def baseline_dataset(split):
    return {"id": "RetailAction", "revision": REVISION, "split": split}


def development(report, expected_sha=None):
    manifest = report / "TRAINING_DATA_MANIFESTS/DEV_MODEL_SELECTION1024.json"
    digest = sha(manifest)
    if expected_sha is not None:
        require(digest == expected_sha, "Unpinned development manifest")
    cohort = read(manifest)
    require(cohort["dataset"] == baseline_dataset("train"), "Development manifest not train-only")
    ids = cohort["sample_ids"]
    require(len(ids) == len(set(ids)) == 1024, "Changed development cohort")
    source = RetailActionSource(
        Path("D:/RetailAction"),
        BASELINE / "data/retailaction.sqlite3",
        PRIOR / "VERIFIED_ARCHIVE_MANIFEST.json",
        PRIOR / "EVIDENCE/sample_index.jsonl",
    )
    truth = []
    for id_ in ids:
        raw = source.read_metadata("train", id_)
        lineage = {
            "metadata_sha256": hashlib.sha256(raw).hexdigest(),
            "archive_sha256": source.archives["train"][2],
            "member_path": f"train/{id_}/metadata.json",
        }
        truth.extend(
            annotation_events(
                raw, {"sample_id": id_, "dataset": baseline_dataset("train")}, lineage
            )
        )
    return ids, truth, digest


def validation():
    annotations = load_bundle(
        BASELINE / "cpu-baseline-v1/engine",
        "annotations-validation",
        source_type="ANNOTATION",
        expected_manifest_sha256=ANNOTATION_PIN,
    )
    return annotations


def comparators():
    historical = CANONICAL / "reports/generated"
    specs = {
        "RA02": (
            BASELINE / "cpu-baseline-v1/engine",
            "masked_mean_pair-validation",
            "30e11cfd6e0a5f1a66fbac5c1b2ac43d3bc0885bf5e98814018d82e460bf3658",
        ),
        "B1702": (
            historical / "ra-03-retailaction/TRAINING_RESULTS/b-s1-s1702-masked-mean-pair/engine",
            "validation",
            "abf4f568b1688993436ad817323ded01a3c1dd77bb076158fa3856acd56172f7",
        ),
        "E21702": (
            historical / "ra-04-retailaction/TRAINING_RESULTS/e2-s1702/engine",
            "validation-selected",
            "371e9149f2d220e8936f1fc9b41f603115504a8f986bdfae1a286d89d018a956",
        ),
    }
    return {
        key: load_bundle(path, name, source_type="PREDICTION", expected_manifest_sha256=pin)
        for key, (path, name, pin) in specs.items()
    }


def run_dir(report, family, seed):
    return report / "TRAINING_RESULTS" / f"{family.lower().replace('_', '-')}-s{seed}"


def _load_scope(report, family, scope, ids, pin, registry):
    raw_by_seed, refs = {}, {}
    specification = registry["families"][family]
    config_sha = sha(report / "VIDEO_CACHE_CONFIG.json")
    require(config_sha == registry["cache_config_sha256"], "Unpinned cache configuration")
    cohort = specification["cohort"]
    fitting_manifest = report / "TRAINING_DATA_MANIFESTS" / f"{cohort}.json"
    require(sha(fitting_manifest) == registry["cohorts"][cohort], "Unpinned fitting manifest")
    fitting = read(fitting_manifest)
    require(
        fitting["dataset"] == baseline_dataset("train")
        and (scope != "development" or set(fitting["sample_ids"]).isdisjoint(ids)),
        "Invalid fitting cohort provenance",
    )
    for seed in SEEDS:
        target = run_dir(report, family, seed)
        result = read(target / "result.json")
        metadata = result["metadata"]
        require(
            result["status"] == "PASS"
            and result["family"] == family
            and result["seed"] == seed
            and result["test_used"] is False
            and result["phase"] == "train"
            and result["optimizer_updates"] > 0
            and result["parameter_max_delta"] > 0
            and metadata["registry_sha256"] == pin
            and metadata["cache_manifest_sha256"] == registry["cache_manifest_sha256"]
            and metadata["source_hashes"] == registry["source_hashes"]
            and metadata["fitting_ids"] == fitting["sample_ids"]
            and metadata["input_modalities"] == ["RGB"]
            and all(metadata[key] == result[key] for key in ("family", "kind", "cohort", "seed", "phase"))
            and result["kind"] == specification["kind"]
            and result["cohort"] == specification["cohort"]
            and sha(target / "model.pt") == result["checkpoint_sha256"],
            f"Checkpoint lineage differs: {target.name}",
        )
        info = result["inference"][scope]
        if scope == "validation":
            original = read(target / "result-before-validation.json")
            require(
                info["selection_sha256"] == sha(report / "MODEL_SELECTION.json")
                and info["test_used"] is False
                and "validation" not in original["inference"]
                and result == {
                    **original,
                    "inference": {**original["inference"], "validation": info},
                },
                f"Validation receipt lineage differs: {target.name}",
            )
        path = target / f"{scope}-raw.npz"
        require(
            info["sample_ids"] == ids and sha(path) == info["arrays_sha256"],
            f"Unpinned raw arrays or mismatched scope: {target.name}/{scope}",
        )
        with np.load(path, allow_pickle=False) as archive:
            raw_by_seed[seed] = dict(archive)
        refs[seed] = {
            "revision": f"ra05-{target.name}",
            "checkpoint_sha256": result["checkpoint_sha256"],
            "preprocess_sha256": config_sha,
            "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
        }
    return raw_by_seed, refs


def _scope_variants(report, family, scope, ids, truth, raw, refs, selected, annotation_bundle=None):
    gate, cut = selected["presence_threshold"], selected["event_threshold"]
    variants = {
        "ungated": (None, 0.3),
        "fixed": (0.5, 0.3),
        "event_only_selected": (None, cut),
        "selected": (gate, cut),
    }
    split = "train" if scope == "development" else "validation"
    references = comparators() if annotation_bundle is not None else {}
    labels = {id_: set() for id_ in ids}
    for row in truth:
        labels[row["sample_id"]].add(row["action_class"])
    for seed in SEEDS:
        target = run_dir(report, family, seed)
        for variant, (gate, cut) in variants.items():
            run = f"{scope}-{variant}"
            result, events = evaluate_raw(
                raw[seed], ids, truth, refs[seed], split=split, gate=gate, event_cut=cut
            )
            bundle = publish_bundle(
                target / "engine",
                run,
                events,
                dataset=baseline_dataset(split),
                sample_ids=ids,
                source_type="PREDICTION",
                coverage=dict.fromkeys(ids, "PROCESSED"),
                model=refs[seed],
            )
            result["prediction_manifest_sha256"] = bundle.manifest_sha256
            publish(target / f"{run}-evaluation.json", result)
            if variant == "selected" and annotation_bundle is not None:
                publish(
                    target / "validation-selected-diagnostics.json",
                    {
                        "asset_class": "real",
                        "protocol": "ra05-selected-reliability-diagnostics-1.0",
                        "presence_pr_raw": raw_presence_pr(
                            ids, probabilities(raw[seed]), list(labels.values())
                        ),
                        "normalized": evaluate_research(bundle, annotation_bundle),
                        "common_contact": {
                            key: compare_matches(baseline, bundle, annotation_bundle)
                            for key, baseline in references.items()
                        },
                        "paired_presence": {
                            key: paired_presence_bootstrap(
                                baseline, bundle, annotation_bundle, seed=seed
                            )
                            for key, baseline in references.items()
                        },
                    },
                )


def evaluate_family(report, family, registry, pin, scope):
    result_root = report / "VALIDATION_RESULTS"
    result_root.mkdir(exist_ok=True)
    decision_file = result_root / f"{family.lower()}-selection.json"
    annotations = None
    if scope == "development":
        ids, truth, cohort_sha = development(report, registry["cohorts"]["DEV_MODEL_SELECTION1024"])
        raw, refs = _load_scope(report, family, scope, ids, pin, registry)
        decision = choose_threshold(raw, ids, truth, refs, registry["thresholds"])
        decision.update(
            {
                "asset_class": "real",
                "family": family,
                "registry_sha256": pin,
                "development_manifest_sha256": cohort_sha,
            }
        )
        publish(decision_file, decision)
    else:
        final = read(report / "MODEL_SELECTION.json")
        require(
            final["used_validation"] is False
            and final["registry_sha256"] == pin
            and family in final["completed_families"],
            "Family selection must precede validation",
        )
        require(
            final["threshold_receipt_sha256"][family] == sha(decision_file),
            "Threshold receipt differs",
        )
        decision = read(decision_file)
        annotations = validation()
        ids, truth = annotations.manifest["sample_ids"], annotations.records
        raw, refs = _load_scope(report, family, scope, ids, pin, registry)
    _scope_variants(report, family, scope, ids, truth, raw, refs, decision["selected"], annotations)
    print(
        json.dumps(
            {
                "family": family,
                "scope": scope,
                "selected": {
                    key: decision["selected"][key]
                    for key in ("presence_threshold", "event_threshold")
                },
                "status": decision["status"],
            }
        )
    )


def select_families(report, families, pin):
    keys, hashes = {}, {}
    for family in families:
        path = report / "VALIDATION_RESULTS" / f"{family.lower()}-selection.json"
        decision = read(path)
        require(
            decision["registry_sha256"] == pin
            and decision["used_validation"] is False
            and decision["selection_scope"] == "train/DEV_MODEL_SELECTION1024",
            "Unqualified family thresholds",
        )
        hashes[family] = sha(path)
        if decision["feasible"]:
            metrics = [read(run_dir(report, family, seed) / "result.json") for seed in SEEDS]
            keys[family] = [
                decision["selected"]["mean_objective"],
                decision["selected"]["mean_put_precision"],
                -mean(row["parameters_trainable"] for row in metrics),
            ]
    family = max(sorted(keys), key=keys.get) if keys else None
    result = {
        "asset_class": "real",
        "registry_sha256": pin,
        "family": family,
        "used_validation": False,
        "completed_families": sorted(families),
        "development_keys": keys,
        "threshold_receipt_sha256": hashes,
        "export_seed": 1702,
        "default_promotion": False,
        "qualification": "BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE"
        if family
        else "NO_FEASIBLE_CANDIDATE",
    }
    publish(report / "MODEL_SELECTION.json", result)
    print(json.dumps(result))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["evaluate_family", "familyselection"])
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--family")
    parser.add_argument("--completed", nargs="+")
    parser.add_argument("--scope", choices=["development", "validation"])
    args = parser.parse_args()
    path = args.report / "EXPERIMENT_REGISTRY.json"
    require(sha(path) == args.registry_sha, "Registry sha does not match")
    registry = read(path)
    torch.set_num_threads(2)
    require(
        registry["dataset_revision"] == REVISION and registry["seeds"] == list(SEEDS),
        "Unpinned dataset or seeds",
    )
    for name, digest in registry["source_hashes"].items():
        require(sha(STAGE / name) == digest, f"Frozen executable changed: {name}")
    if args.command == "familyselection":
        if not args.completed or len(args.completed) != len(set(args.completed)):
            parser.error("Supply unique completed families")
        require(set(args.completed) <= set(registry["families"]), "Unregistered candidate family")
        select_families(args.report, args.completed, args.registry_sha)
    else:
        if not args.family or not args.scope:
            parser.error("--family and --scope are required")
        require(args.family in registry["families"], "Unregistered candidate family")
        evaluate_family(args.report, args.family, registry, args.registry_sha, args.scope)


if __name__ == "__main__":
    main()
