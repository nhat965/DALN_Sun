"""Read completed, independently replayed RA-05 runs into a reporting aggregate."""

import argparse
import hashlib
import json
from pathlib import Path
from statistics import mean, stdev

SEEDS = (1702, 1703, 1704)
VARIANTS = ("ungated", "fixed", "event_only_selected", "selected")


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def operating_metrics(document, sample_count):
    p = document["presence"]
    r = document["reliability"]
    require(r["sample_count"] == sample_count, "Wrong evaluation cohort")
    require(
        sum(p[key] for key in ("tp", "tn", "fp", "fn")) == sample_count,
        "Presence accounting differs",
    )
    cls = document["clip_classification"]
    summary = {
        "presence_precision": p["precision"],
        "presence_f1": p["f1"],
        **{key: p[key] for key in ("tp", "tn", "fp", "fn")},
        **{
            key: r[key]
            for key in (
                "sensitivity",
                "specificity",
                "balanced_accuracy",
                "false_positive_rate",
                "proposal_count",
                "count_bias",
                "count_mae",
                "duplicate_proposals_internal",
                "gate_removed_negative_fp",
                "gate_caused_positive_fn",
            )
        },
        "macro_f1": cls["macro"]["f1"],
        "temporal_f1": document["temporal"]["micro"]["f1"],
        "temporal_tp": document["temporal"]["micro"]["tp"],
    }
    for label, scores in cls["per_class"].items():
        for key in ("precision", "recall", "f1", "support"):
            summary[f"{label}_{key}"] = scores[key]
    return {
        "point": {"presence": r["presence_threshold"], "event": r["event_threshold"]},
        "manifest_sha256": document["prediction_manifest_sha256"],
        "metrics": summary,
    }


def summarize(values):
    return {
        key: {
            "mean": mean(points),
            "std_sample": stdev(points),
            "min": min(points),
            "max": max(points),
        }
        for key in values[0]
        if (points := [item[key] for item in values if item[key] is not None])
        and len(points) == len(values)
    }


def snapshot(path, registry_sha):
    run = read(path)
    require(
        run["test_used"] is False and run["metadata"]["registry_sha256"] == registry_sha,
        f"Invalid run provenance: {path}",
    )
    require(run["status"] == "PASS" and run["checkpoint_exact"], f"Unqualified checkpoint: {path}")
    require(
        sha(path.parent / "model.pt") == run["checkpoint_sha256"],
        f"Checkpoint hash mismatch: {path}",
    )
    return {key: value for key, value in run.items() if key != "history"}


def one_run(folder, family, seed, decision, registry_sha):
    run = snapshot(folder / "result.json", registry_sha)
    require(run["seed"] == seed and run["family"] == family, f"Unexpected run key: {folder}")
    trials = {}
    selected = decision["selected"]
    for scope, count in (("development", 1024), ("validation", 1277)):
        inf = run["inference"][scope]
        require(len(set(inf["sample_ids"])) == count, f"Invalid inference scope in {folder}")
        require(
            sha(folder / f"{scope}-raw.npz") == inf["arrays_sha256"],
            f"Changed raw predictions: {folder}",
        )
        trials[scope] = {
            variant: operating_metrics(read(folder / f"{scope}-{variant}-evaluation.json"), count)
            for variant in VARIANTS
        }
        points = trials[scope]
        gate, same_cut = points["selected"], points["event_only_selected"]
        require(
            gate["point"]
            == {
                "presence": selected["presence_threshold"],
                "event": selected["event_threshold"],
            }
            and same_cut["point"] == {"presence": None, "event": selected["event_threshold"]},
            "Wrong gate contrast",
        )
        m, off = gate["metrics"], same_cut["metrics"]
        require(
            off["fp"] - m["fp"] == m["gate_removed_negative_fp"]
            and m["fn"] - off["fn"] == m["gate_caused_positive_fn"],
            "Gate contrast accounting differs",
        )
    diagnostics = read(folder / "validation-selected-diagnostics.json")
    normalized = diagnostics["normalized"]
    normalized["retained_proposal_pr"] = {
        key: {k: v for k, v in value.items() if k != "points"}
        for key, value in normalized["retained_proposal_pr"].items()
    }
    raw_pr = {k: v for k, v in diagnostics["presence_pr_raw"].items() if k != "points"}
    return {
        "checkpoint": run["checkpoint_sha256"],
        "run_relative_directory": str(folder.relative_to(folder.parents[1])).replace("\\", "/"),
        "result": run,
        "operating_points": trials,
        "validation_diagnostics": {
            **diagnostics,
            "normalized": normalized,
            "presence_pr_raw": raw_pr,
        },
    }


def aggregate(report, qa_paths, registry_sha, baselines):
    registry_path = report / "EXPERIMENT_REGISTRY.json"
    require(sha(registry_path) == registry_sha, "Registry hash differs")
    registry = read(registry_path)
    select = read(report / "MODEL_SELECTION.json")
    require(
        not select["used_validation"] and select["registry_sha256"] == registry_sha,
        "Invalid model selection",
    )
    qa = {}
    for scope, path in qa_paths.items():
        value = read(path)
        require(
            value["status"] == "PASS"
            and not value["test_used"]
            and value["registry_sha256"] == registry_sha
            and set(select["completed_families"]) == set(value["families"]),
            f"Missing independent replay for {scope}",
        )
        qa[scope] = {"path": "EVIDENCE/" + path.name, "sha256": sha(path)}
    families = {}
    for family in select["completed_families"]:
        require(family in registry["families"], f"Unregistered family {family}")
        path = report / f"VALIDATION_RESULTS/{family.lower()}-selection.json"
        require(
            sha(path) == select["threshold_receipt_sha256"][family],
            f"Invalid threshold receipt {family}",
        )
        dec = read(path)
        require(
            not dec["used_validation"]
            and dec["selection_scope"] == "train/DEV_MODEL_SELECTION1024",
            "Wrong threshold scope",
        )
        by_seed = {
            str(seed): one_run(
                report / "TRAINING_RESULTS" / f"{family.lower().replace('_', '-')}-s{seed}",
                family,
                seed,
                dec,
                registry_sha,
            )
            for seed in SEEDS
        }
        families[family] = {
            "selection": dec,
            "by_seed": by_seed,
            "summary": {
                scope: {
                    variant: summarize(
                        [
                            value["operating_points"][scope][variant]["metrics"]
                            for value in by_seed.values()
                        ]
                    )
                    for variant in VARIANTS
                }
                for scope in ("development", "validation")
            },
        }
    sanity = {
        path.parent.name: snapshot(path, registry_sha)
        for path in sorted(report.glob("LEARNING_SANITY_CPU/*/result.json"))
    }
    smoke = {
        str(path.parent.relative_to(report)).replace("\\", "/"): snapshot(path, registry_sha)
        for path in sorted(report.glob("ACTUAL_*_SMOKE*/**/result.json"))
    }
    failed = {
        str(path.relative_to(report)).replace("\\", "/"): read(path)
        for pattern in ("TRAINING_RESULTS", "LEARNING_SANITY*", "ACTUAL_*_SMOKE*")
        for root in sorted(report.glob(pattern))
        for path in sorted(root.rglob("RUN_FAILURE.json"))
    }
    failures_review = {}
    for name in ("qa-frozen-actual-smoke-b1-failure.json", "qa-gpu-v2-matrix.json"):
        file = report / "EVIDENCE" / name
        if file.exists():
            failures_review[name] = {"sha256": sha(file), "details": read(file)}
    preliminary = {
        path.parent.name: {
            "training": snapshot(path.parent / "result.json", registry_sha),
            "development_screen": read(path),
        }
        for path in sorted((report / "TRAINING_RESULTS").glob("*/development-screen.json"))
        if path.parent.name
        not in {
            f"{family.lower().replace('_', '-')}-s{seed}" for family in families for seed in SEEDS
        }
    }
    return {
        "asset_class": "real",
        "test_used": False,
        "qualification": "DEVELOPMENT_VALIDATION_NOT_FINAL_TEST",
        "registry_sha256": registry_sha,
        "independent_qa": qa,
        "historical_baselines": read(baselines),
        "selection": select,
        "families": families,
        "smoke": smoke,
        "sanity": sanity,
        "preliminary": preliminary,
        "failed_attempts": failed,
        "failed_attempts_independent_review": failures_review,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--registry-sha", required=True)
    parser.add_argument("--qa-development", type=Path, required=True)
    parser.add_argument("--qa-validation", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    options = parser.parse_args()
    require(not options.out.exists(), "Use a fresh aggregate output")
    result = aggregate(
        options.report,
        {"development": options.qa_development, "validation": options.qa_validation},
        options.registry_sha,
        options.report / "EVIDENCE/qa-baseline-comparators.json",
    )
    with options.out.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(result, stream, indent=2, allow_nan=False)
        stream.write("\n")


if __name__ == "__main__":
    main()
