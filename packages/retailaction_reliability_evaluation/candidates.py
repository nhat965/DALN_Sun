"""Independent reconstruction of RA-04 checkpoint predictions and threshold choices."""

import argparse
import hashlib
import json
import os
from pathlib import Path
from statistics import mean, stdev

os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")

import numpy as np
import torch

from packages.retailaction_evaluation import evaluate_events
from packages.retailaction_events import annotation_events, load_bundle
from packages.retailaction_model import prediction_records
from packages.retailaction_reliable_model import load, pooled
from packages.retailaction_research_model import load as load_ra03
from packages.retailaction_source import RetailActionSource

from . import compare_matches
from .bootstrap import paired_presence_bootstrap
from .thresholds import (
    gated_clip_metrics,
    gated_event_records,
    raw_presence_pr,
    select_shared_threshold,
    verify_development_scope,
)

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
ANNOTATION_SHA = "7964548097d6819b9d56d0765706d47df65b1393572022a583148201ea71af7f"
RA02_PAIR_SHA = "30e11cfd6e0a5f1a66fbac5c1b2ac43d3bc0885bf5e98814018d82e460bf3658"
BASELINE_REVISION = "6bcd9a230074d4cc790713029460fac104dfade5"


def require(condition, detail):
    if not condition:
        raise ValueError(detail)


def read(file):
    return json.loads(file.read_bytes())


def sha(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def sigmoid(logits):
    return 1 / (1 + np.exp(-np.clip(np.asarray(logits, dtype=np.float64), -700, 700)))


def scope(split):
    return {"id": "RetailAction", "revision": REVISION, "split": split}


def load_truth(canonical, data, dev):
    reports = canonical / "reports/generated"
    old = reports / "ra-02-retailaction"
    prior = reports / "ra-01-retailaction"
    source = RetailActionSource(
        data,
        old / "data/retailaction.sqlite3",
        prior / "VERIFIED_ARCHIVE_MANIFEST.json",
        prior / "EVIDENCE/sample_index.jsonl",
    )
    truth = []
    for sample in dev:
        raw = source.read_metadata("train", sample)
        lineage = {
            "metadata_sha256": hashlib.sha256(raw).hexdigest(),
            "archive_sha256": source.archives["train"][2],
            "member_path": f"train/{sample}/metadata.json",
        }
        truth.extend(
            annotation_events(raw, {"dataset": scope("train"), "sample_id": sample}, lineage)
        )
    baseline_engine = old / "cpu-baseline-v1/engine"
    annotations = load_bundle(
        baseline_engine,
        "annotations-validation",
        source_type="ANNOTATION",
        expected_manifest_sha256=ANNOTATION_SHA,
    )
    baseline = load_bundle(
        baseline_engine,
        "masked_mean_pair-validation",
        source_type="PREDICTION",
        expected_manifest_sha256=RA02_PAIR_SHA,
    )
    return truth, annotations, baseline


def labels(annotations, ids):
    grouped = {id_: set() for id_ in ids}
    for row in annotations:
        grouped[row["sample_id"]].add(row["action_class"])
    return list(grouped.values())


def forward(model, data, offsets, device, batch, video):
    model.eval()
    chunks = []
    with torch.inference_mode():
        for start in range(0, len(offsets), batch):
            observed = data[offsets[start : start + batch]]
            observed = np.array(observed, copy=True) if video else pooled(observed)
            prediction = model(torch.from_numpy(observed).to(device))
            chunks.append(
                {
                    key: value.detach().to(dtype=torch.float32, device="cpu").numpy()
                    for key, value in prediction.items()
                }
            )
    return {key: np.concatenate([chunk[key] for chunk in chunks]) for key in chunks[0]}


def load_predictions(path, name, result, model, cache, positions, ids):
    meta = result["inference"][name]
    saved = path / f"{name}-raw.npz"
    require(
        meta["sample_ids"] == ids
        and meta["arrays_sha256"] == sha(saved)
        and meta["precision"] == "FP32",
        "Unpinned prediction array scope",
    )
    batch_size = 2 if result["kind"] == "video" else 32
    require(meta["inference_batch_size"] == batch_size, "Unexpected inference batch")
    replay = forward(
        model, cache, positions, result["device"], batch_size, result["kind"] == "video"
    )
    with np.load(saved, allow_pickle=False) as reference:
        require(
            set(reference.files) == set(replay)
            and all(np.array_equal(reference[key], value) for key, value in replay.items()),
            "Checkpoint raw replay differs",
        )
    require(all(np.isfinite(value).all() for value in replay.values()), "Nonfinite replay")
    return replay


def before_cut(raw, ids, model_ref, dataset_split):
    events, _ = prediction_records(raw, ids, "masked_mean_pair", model_ref, 0.0)
    for row in events:
        row["dataset"]["split"] = dataset_split
    return events


def scores(raw, ids):
    prob = torch.softmax(torch.from_numpy(raw["logits"]), dim=-1).numpy().astype(np.float64)
    gate = sigmoid(raw["presence_logits"]) if "presence_logits" in raw else np.ones(len(ids))
    return prob, gate


def score_events(records, truth, ids, dataset_split):
    return evaluate_events(
        records,
        truth,
        scope(dataset_split),
        sample_ids=ids,
        tiou_threshold=0.5,
        point_threshold=None,
    )


def _proximity(gate, event):
    value = gate if gate is not None else -1.0
    return -abs(value - 0.5), -abs(event - 0.3), -value, -event


def _check_metrics(ours, recorded):
    left, right = ours["presence"], recorded["presence"]
    for key in ("tp", "tn", "fp", "fn", "balanced_accuracy", "f1", "recall", "specificity"):
        require(
            np.isclose(left[key], right[key], atol=1e-12, rtol=0.0), f"Clip metrics differ: {key}"
        )
    require(
        np.isclose(ours["macro_f1"], recorded["macro_f1"], atol=1e-12, rtol=0.0), "Macro-F1 differs"
    )
    for label, meta in ours["per_class"].items():
        for key in ("tp", "fp", "fn", "precision", "recall", "f1"):
            require(
                (meta[key] or 0.0) == recorded["per_class"][label][key],
                f"Action-class metric differs: {label}/{key}",
            )


def _load_run(
    path,
    family,
    seed,
    report,
    registry,
    registry_sha,
    cache_sha,
    ids,
    arrays,
    positions,
    historical,
):
    result = read(path / "result.json")
    meta = result["metadata"]
    features = {"E1": "F1.npy", "E2": "F0.npy", "E3": "F1.npy", "E4": "rgb16.npy"}
    kind = {"E1": "event", "E2": "gated", "E3": "gated", "E4": "video"}[family]
    device = "cuda" if kind == "video" else "cpu"
    require(
        result["seed"] == seed
        and result["family"] == family
        and result["feature"] == features[family]
        and result["kind"] == kind
        and result["device"] == device
        and result["fitting_samples"] == 1024
        and not result["test_used"]
        and result["augmentation"] == "NONE"
        and meta["registry_sha256"] == registry_sha
        and meta["feature_manifest_sha256"] == cache_sha
        and meta["fit_manifest_sha256"] == registry["cohorts"]["S1"]
        and meta["source_hashes"] == registry["source_hashes"]
        and meta["family"] == family
        and meta["seed"] == seed
        and meta["kind"] == kind,
        "Candidate source/split/feature lineage mismatch",
    )
    heads, checkpoint = load(path / "model.pt", result["checkpoint_sha256"], device)
    require(
        checkpoint["metadata"] == meta and checkpoint["kind"] == kind,
        "Saved checkpoint provenance differs",
    )
    origin = meta["event_origin"]
    if kind == "gated":
        if family == "E2":
            expected = historical / f"b-s1-s{seed}-masked-mean-pair"
            pin = read(expected / "result.json")["checkpoint_sha256"]
            bundle, _ = load_ra03(expected / "head.pt", pin)
        else:
            expected = report / f"TRAINING_RESULTS/e1-s{seed}"
            pin = read(expected / "result.json")["checkpoint_sha256"]
            bundle, _ = load(expected / "model.pt", pin)
        require(
            origin["sha256"] == pin
            and not any(weight.requires_grad for weight in heads.event.parameters())
            and all(
                torch.equal(value, bundle.state_dict()[key])
                for key, value in heads.event.state_dict().items()
            ),
            "Frozen event head diverged",
        )
    else:
        require(origin is None, "Unexpected external weight origin")
    refs = {
        "revision": f"ra04-{family.lower()}-s{seed}",
        "checkpoint_sha256": result["checkpoint_sha256"],
        "preprocess_sha256": registry["feature_config_sha256"],
        "output_capabilities": ["ACTION_CLASS", "TEMPORAL_INTERVAL", "CONTACT_POINTS"],
    }
    evidence = {}
    for name, split in [("development", "train"), ("validation", "validation")]:
        raw = load_predictions(
            path, name, result, heads, arrays[result["feature"]], positions[name], ids[name]
        )
        evidence[name] = {
            "scores": scores(raw, ids[name]),
            "before_cut": before_cut(raw, ids[name], refs, split),
        }
        if family == "E2":
            old_raw = historical / f"b-s1-s{seed}-masked-mean-pair" / f"{name}-arrays.npz"
            with np.load(old_raw, allow_pickle=False) as original:
                deltas = {
                    key: float(np.max(np.abs(value - raw[key]))) for key, value in original.items()
                }
                require(max(deltas.values()) < 1e-5, "Frozen B effective event outputs differ")
                old_rows = before_cut(dict(original), ids[name], refs, split)
                both = [
                    gated_event_records(
                        rows, ids[name], evidence[name]["scores"][1], None, event_threshold=0.30
                    )
                    for rows in (old_rows, evidence[name]["before_cut"])
                ]
                require(
                    [(row["sample_id"], row["event_id"], row["action_class"]) for row in both[0]]
                    == [
                        (row["sample_id"], row["event_id"], row["action_class"]) for row in both[1]
                    ],
                    "Frozen B proposal selection changed at 0.30",
                )
                evidence[name]["archived_b_max_absolute_delta"] = deltas
    return path, result, refs, evidence


def _family(
    report, family, registry, runs, ids, dev_annotations, val_annotations, baseline, historical
):
    development = labels(dev_annotations, ids["development"])
    validation_annotations = val_annotations.records
    validation = labels(validation_annotations, ids["validation"])
    rule = registry["thresholds"]
    no_gate = family == "E1"
    grid_gates, grid_events = ([None], [0.3]) if no_gate else (rule["presence"], rule["event"])

    def temporal(gate, cutoff):
        results = []
        for _, _, _, predictions in runs:
            train = predictions["development"]
            rows = gated_event_records(
                train["before_cut"],
                ids["development"],
                train["scores"][1],
                gate,
                event_threshold=cutoff,
            )
            results.append(
                score_events(rows, dev_annotations, ids["development"], "train")["temporal"][
                    "micro"
                ]["f1"]
            )
        return results

    scan = select_shared_threshold(
        [predictions["development"]["scores"] for _, _, _, predictions in runs],
        development,
        gates=grid_gates,
        events=grid_events,
        min_mean_recall=rule["mean_sensitivity_floor"],
        min_seed_recall=rule["each_seed_sensitivity_floor"],
        temporal_scores=temporal,
        proximity=_proximity,
    )
    operating_gate = None if no_gate else 0.5
    winner = scan["winner"]
    picked = (winner["gate"], winner["event"]) if winner is not None else (operating_gate, 0.3)
    prior = read(report / "VALIDATION_RESULTS" / f"{family.lower()}-selection.json")
    require(
        prior["selection_scope"] == "train/DEV_MODEL_SELECTION1024"
        and not prior["used_validation"]
        and len(prior["grid"]) == len(scan["grid"])
        and picked
        == (prior["selected"]["presence_threshold"], prior["selected"]["event_threshold"]),
        f"Selected cuts differ: {family}",
    )
    for our, their in zip(scan["grid"], prior["grid"], strict=True):
        require(
            (our["gate"], our["event"], our["eligible"])
            == (their["presence_threshold"], their["event_threshold"], their["eligible"]),
            "Frozen grid row definition or recall-eligibility differs",
        )
        require(
            np.allclose(our["score"], their["key_prefix"], atol=1e-12, rtol=0.0),
            "Frozen grid rank score differs",
        )
        for computed, recorded in zip(our["seeds"], their["metrics"], strict=True):
            _check_metrics(computed, recorded)
    policies = {
        "ungated": (None, 0.3),
        "fixed": (operating_gate, 0.3),
        "event_only_selected": (None, picked[1]),
        "selected": picked,
    }
    details = []
    for path, result, ref, raw in runs:
        checks = {}
        final_bundle = None
        same_cut_bundle = None
        for name, split, actual, annotations in [
            ("development", "train", development, dev_annotations),
            ("validation", "validation", validation, validation_annotations),
        ]:
            checks[name] = {}
            for policy, (gate, event) in policies.items():
                rows = gated_event_records(
                    raw[name]["before_cut"],
                    ids[name],
                    raw[name]["scores"][1],
                    gate,
                    event_threshold=event,
                )
                artifact = load_bundle(
                    path / "engine", name + "-" + policy, source_type="PREDICTION"
                )
                require(
                    artifact.manifest["dataset"] == scope(split)
                    and artifact.manifest["sample_ids"] == ids[name]
                    and set(artifact.manifest["coverage"].values()) == {"PROCESSED"}
                    and artifact.manifest["model"] == ref
                    and rows == list(artifact.records),
                    "Prediction bundle drift",
                )
                observed = read(path / f"{name}-{policy}-evaluation.json")
                expected = score_events(rows, annotations, ids[name], split)
                require(
                    expected
                    == {key: value for key, value in observed.items() if key != "reliability"},
                    "Historical metrics differ",
                )
                independent = gated_clip_metrics(
                    *raw[name]["scores"], actual, event_threshold=event, gate_threshold=gate
                )
                policy_metrics = observed["reliability"]
                _check_metrics(independent, policy_metrics)
                require(
                    independent["coverage"]["positive_fn_introduced_by_gate"]
                    == policy_metrics["gate_caused_positive_fn"]
                    and independent["coverage"]["negative_fp_removed_by_gate"]
                    == policy_metrics["gate_removed_negative_fp"]
                    and policy_metrics["proposal_count"] == len(rows),
                    "Gate coverage accounting differs",
                )
                checks[name][policy] = {
                    **independent,
                    "proposal_count": len(rows),
                    "temporal_f1": expected["temporal"]["micro"]["f1"],
                    "prediction_manifest_sha256": artifact.manifest_sha256,
                    "scope": split,
                }
                if name == "validation" and policy == "selected":
                    final_bundle = artifact
                if name == "validation" and policy == "event_only_selected":
                    same_cut_bundle = artifact
                if "archived_b_max_absolute_delta" in raw[name]:
                    checks[name][policy]["archived_b_max_absolute_delta"] = raw[name][
                        "archived_b_max_absolute_delta"
                    ]
        old_run = historical / f"b-s1-s{result['seed']}-masked-mean-pair"
        historical_b = load_bundle(
            old_run / "engine",
            "validation",
            source_type="PREDICTION",
            expected_manifest_sha256=read(old_run / "result.json")["evaluations"]["validation"][
                "manifest_sha256"
            ],
        )
        details.append(
            {
                "seed": result["seed"],
                "trainable_parameters": result["parameters_trainable"],
                "replay_exact": True,
                "operating_points": checks,
                "common_contact_vs_ra02": compare_matches(baseline, final_bundle, val_annotations),
                "common_contact_vs_b_same_seed": compare_matches(
                    historical_b, final_bundle, val_annotations
                ),
                "paired_presence_vs_ra02": paired_presence_bootstrap(
                    baseline, final_bundle, val_annotations, seed=result["seed"]
                ),
                "paired_presence_vs_b_same_seed": paired_presence_bootstrap(
                    historical_b,
                    final_bundle,
                    val_annotations,
                    seed=result["seed"],
                ),
                "paired_presence_vs_ungated_same_event_cut": paired_presence_bootstrap(
                    same_cut_bundle,
                    final_bundle,
                    val_annotations,
                    seed=result["seed"],
                ),
                "raw_presence_pr": raw_presence_pr(
                    ids["validation"], raw["validation"]["scores"][1], validation
                )
                if result["kind"] != "event"
                else None,
            }
        )
    aggregate = {}
    for policy in policies:
        cohort = [result["operating_points"]["validation"][policy] for result in details]
        metrics = {
            metric: [result["presence"][metric] for result in cohort]
            for metric in ("recall", "specificity", "balanced_accuracy", "f1")
        }
        for metric in ("macro_f1", "temporal_f1", "proposal_count"):
            metrics[metric] = [result[metric] for result in cohort]
        for label in ("take", "put", "touch"):
            for metric in ("precision", "recall", "f1"):
                metrics[f"{label}_{metric}"] = [
                    result["per_class"][label][metric] or 0.0 for result in cohort
                ]
        aggregate[policy] = {
            name: {"mean": mean(values), "sample_stddev": stdev(values)}
            for name, values in metrics.items()
        }
    return {
        "selected": picked,
        "feasible": winner is not None,
        "grid_rows": len(scan["grid"]),
        "seeds": details,
        "validation_aggregate": aggregate,
    }


def _development_ranking(results, registry):
    keys = {}
    for family in registry["model_selection"]["families"]:
        if family not in results or not results[family]["feasible"]:
            continue
        items = results[family]["seeds"]
        metrics = [item["operating_points"]["development"]["selected"] for item in items]
        put_recall = mean(row["per_class"]["put"]["recall"] or 0.0 for row in metrics)
        keys[family] = [
            mean(row["presence"]["balanced_accuracy"] for row in metrics),
            mean(row["per_class"]["put"]["precision"] or 0.0 for row in metrics)
            if put_recall > 0
            else 0.0,
            mean(row["macro_f1"] for row in metrics),
            mean(row["temporal_f1"] for row in metrics),
            -mean(item["trainable_parameters"] for item in items),
        ]
    return {
        "scope": "train-only development; eligible registered families in this replay",
        "keys": keys,
        "candidate": max(sorted(keys), key=keys.get) if keys else None,
        "export_seed": registry["model_selection"]["export_seed"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", type=Path, required=True)
    parser.add_argument("--data-root", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--feature-manifest-sha", required=True)
    parser.add_argument("--source-review", type=Path)
    parser.add_argument("--source-review-sha")
    parser.add_argument("--families", nargs="+", choices=["E1", "E2", "E3", "E4"], required=True)
    parser.add_argument("--require-selection", action="store_true")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    report = args.report.resolve(strict=True)
    canonical = args.canonical.resolve(strict=True)
    if args.out.exists() or not args.out.resolve().is_relative_to(report / "EVIDENCE"):
        parser.error("Use a fresh path under the QA evidence directory")
    require(len(set(args.families)) == len(args.families), "Duplicate candidate family")
    registry_file = report / "EXPERIMENT_REGISTRY.json"
    require(sha(registry_file) == args.registry_sha, "Unpinned registry")
    registry = read(registry_file)
    require(
        registry["dataset_revision"] == REVISION and registry["seeds"] == [1702, 1703, 1704],
        "Wrong registry scope",
    )
    stage = Path(__file__).resolve().parents[2]
    expected_source = registry["source_hashes"]
    if args.source_review is not None:
        require(
            args.source_review_sha is not None
            and sha(args.source_review) == args.source_review_sha,
            "Source review digest mismatch",
        )
        review = read(args.source_review)
        require(
            review["parent_registry_sha256"] == args.registry_sha,
            "Source review parent does not match",
        )
        expected_source = review["source_hashes"]
    for relative, digest in expected_source.items():
        require(sha(stage / relative) == digest, "Generator pinned source changed")
    for name, digest in registry["cohorts"].items():
        require(sha(report / "TRAINING_MANIFESTS" / f"{name}.json") == digest, "Cohort changed")
    cache_root = report / "features-v1"
    feature_manifest = cache_root / "manifest.json"
    require(
        sha(feature_manifest) == args.feature_manifest_sha == registry["feature_manifest_sha256"],
        "Unpinned features",
    )
    feature = read(feature_manifest)
    require(
        not feature["test_selected"]
        and feature["dataset_revision"] == REVISION
        and feature["preprocess_sha256"] == registry["feature_config_sha256"],
        "Feature policy changed",
    )
    arrays = {}
    for name in {
        "F1.npy" if family in ("E1", "E3") else "F0.npy" if family == "E2" else "rgb16.npy"
        for family in args.families
    }:
        source = cache_root / name
        require(sha(source) == feature["files"][name]["sha256"], "Feature payload changed")
        arrays[name] = np.load(source, mmap_mode="r", allow_pickle=False)
    dev = read(report / "TRAINING_MANIFESTS/DEV_MODEL_SELECTION1024.json")
    fitting = read(report / "TRAINING_MANIFESTS/S1.json")
    historical = canonical / "reports/generated/ra-03-retailaction/TRAINING_RESULTS"
    verify_development_scope(
        dev, dev["sample_ids"], fitting["sample_ids"], expected_revision=REVISION
    )
    train_truth, annotations, baseline = load_truth(
        canonical, args.data_root.resolve(strict=True), dev["sample_ids"]
    )
    ids = {"development": dev["sample_ids"], "validation": annotations.manifest["sample_ids"]}
    require(
        len(ids["development"]) == 1024 and len(ids["validation"]) == 1277, "Wrong sample count"
    )
    coordinates = {tuple(key): offset for offset, key in enumerate(feature["keys"])}
    require(
        len(coordinates) == 3325
        and all(split in ("train", "validation") for split, _ in coordinates),
        "Dirty feature scope",
    )
    positions = {
        section: np.array(
            [
                coordinates["train" if section == "development" else "validation", key]
                for key in keys
            ]
        )
        for section, keys in ids.items()
    }
    torch.set_num_threads(2)
    torch.use_deterministic_algorithms(True)
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    results = {}
    for family in args.families:
        seal = read(report / "TRAINING_RESULTS" / f"{family.lower()}-training-seal.json")
        require(
            seal["family"] == family
            and seal["registry_sha256"] == args.registry_sha
            and set(seal["runs"]) == {str(seed) for seed in registry["seeds"]},
            "Wrong training seal",
        )
        for seed in registry["seeds"]:
            path = report / "TRAINING_RESULTS" / f"{family.lower()}-s{seed}"
            entry = seal["runs"][str(seed)]
            require(
                entry["result_sha256"] == sha(path / "result.json")
                and entry["checkpoint_sha256"] == sha(path / "model.pt"),
                "Run differs from training seal",
            )
        runs = [
            _load_run(
                report / "TRAINING_RESULTS" / f"{family.lower()}-s{seed}",
                family,
                seed,
                report,
                registry,
                args.registry_sha,
                args.feature_manifest_sha,
                ids,
                arrays,
                positions,
                historical,
            )
            for seed in registry["seeds"]
        ]
        results[family] = _family(
            report, family, registry, runs, ids, train_truth, annotations, baseline, historical
        )
        print(f"Independent QA passed {family} scores, bundles and thresholds", flush=True)
    rank = _development_ranking(results, registry)
    if args.require_selection:
        declaration = read(report / "MODEL_SELECTION.json")
        require(
            declaration["family"] == rank["candidate"]
            and declaration["export_seed"] == rank["export_seed"]
            and declaration["used_validation"] is False
            and set(rank["keys"]) == set(declaration["development_keys"])
            and all(
                np.allclose(rank["keys"][family], values, atol=1e-12, rtol=0)
                for family, values in declaration["development_keys"].items()
            ),
            "Frozen model selection diverges from independent train-development scores",
        )
    with args.out.open("x", encoding="utf-8") as stream:
        json.dump(
            {
                "status": "PASS",
                "asset_class": "real",
                "implementation_author": "/root/front",
                "runtime_executor": os.environ.get("SMARTSTORE_EXECUTOR", "local_operator"),
                "scope": "Independent research QA prompt role",
                "baseline_commit": BASELINE_REVISION,
                "registry_sha256": args.registry_sha,
                "feature_manifest_sha256": args.feature_manifest_sha,
                "source_review_sha256": args.source_review_sha,
                "test_used": False,
                "families": results,
                "recomputed_development_ranking": rank,
                "model_selection_record_checked": args.require_selection,
            },
            stream,
            indent=2,
            allow_nan=False,
        )
        stream.write("\n")


if __name__ == "__main__":
    main()
