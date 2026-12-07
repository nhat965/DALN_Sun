"""Verify prior seals, fitting labels and bounded historical loss gradients."""

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

STAGE = Path(__file__).resolve().parents[1]
CANONICAL = Path("D:/Đồ án liên ngành")
sys.path[:0] = [str(STAGE), str(CANONICAL)]

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
PINS = (
    "bb100be011592d55938f4891ed5a575ed7e2008955b0f8ddce3f928048a5b472",
    "e0da9d72c675356fa0a1c31b73f5e7bff479317d9a8086447bf7d90618b89b58",
    "6dabefaaff2be89df0d48527ababc881dc453c72cc025cb5be7c4c8dd39ca551",
    "8a764bb50d331ff92b86f9584cba8895b142e6a50f845440c6ea6efadbe648aa",
    "be26d847ed698fcc08b869eefa7a5bd38f7dd6f6af3bf0eddab9584c53e22175",
)
TRAIN = re.compile(rb'"split":\s*"train"')
CLASSES = ("take", "put", "touch")


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def write(path, data):
    with path.open("x", encoding="utf-8") as file:
        json.dump(data, file, indent=2, allow_nan=False)
        file.write("\n")


def report_path(root, number):
    return root / "reports/generated" / f"ra-{number:02d}-retailaction"


def seals(root):
    verified = {}
    for number, expected in enumerate(PINS, 1):
        report = report_path(root, number)
        manifest_path = report / "EVIDENCE_MANIFEST.json"
        if sha(manifest_path) != expected:
            raise ValueError(f"Seal drift in RA-{number:02d}")
        entries = read(manifest_path)["entries"]
        seen = set()
        for entry in entries:
            relative = Path(entry["path"])
            if relative.is_absolute() or ".." in relative.parts or relative in seen:
                raise ValueError("Unsafe or repeated sealed path")
            seen.add(relative)
            path = report / relative
            if path.stat().st_size != entry["bytes"] or sha(path) != entry["sha256"]:
                raise ValueError(f"Sealed entry drift in RA-{number:02d}: {relative}")
        verified[f"RA{number:02d}"] = {"sha256": expected, "entries_verified": len(entries)}
        print(f"RA{number:02d} PASS: {len(entries)} entries", flush=True)
    return {"seals": verified}


def manifests(root):
    return report_path(root, 5) / "TRAINING_DATA_MANIFESTS"


def index_path(root):
    return report_path(root, 1) / "EVIDENCE/sample_index.jsonl"


def labels(root, wanted):
    found = {}
    with index_path(root).open("rb") as stream:
        for line in stream:
            if not TRAIN.search(line):
                continue
            row = json.loads(line)
            sid = row["sample_id"]
            if row["split"] == "train" and sid in wanted:
                if sid in found:
                    raise ValueError(f"Duplicate train index entry {sid}")
                found[sid] = row["labels"]
    if found.keys() != wanted:
        raise ValueError("Missing requested train labels")
    return found


def audit_targets(root):
    directory = manifests(root)
    cohorts = {
        name: read(directory / f"{name}.json")
        for name in ("FITTING_POOL", "S1", "S2_BACKGROUND_ENRICHED")
    }
    wanted = set(cohorts["FITTING_POOL"]["sample_ids"])
    if (
        len(wanted) != 13778
        or sha(index_path(root))
        != cohorts["FITTING_POOL"]["input_provenance"]["ra01_sample_index_sha256"]
    ):
        raise ValueError("Fitting pool or source index drift")
    lbl = labels(root, wanted)
    counts = {}
    for name, manifest in cohorts.items():
        ids = manifest["sample_ids"]
        if manifest["dataset"] != {"id": "RetailAction", "revision": REVISION, "split": "train"}:
            raise ValueError(f"Invalid {name} dataset")
        events = Counter()
        positives = Counter()
        missing = Counter()
        degenerate = Counter()
        explicit_null = Counter()
        queries = Counter()
        for sid in ids:
            sample = lbl[sid]
            if len(sample) > 5:
                raise ValueError(f"Too many events in {sid}")
            queries[len(sample)] += 1
            positives.update({event["label"] for event in sample})
            for event in sample:
                label, start, end = event["label"], event["start"], event["end"]
                if label not in CLASSES or not 0 <= start <= end <= 1:
                    raise ValueError(f"Invalid source event in {sid}")
                events[label] += 1
                degenerate[label] += start == end
                spatial = event.get("spatial")
                camera = spatial.get("action_cam") if isinstance(spatial, dict) else None
                explicit_null[label] += (
                    "spatial" in event
                    and spatial is None
                    or isinstance(spatial, dict)
                    and "action_cam" in spatial
                    and camera is None
                )
                for rank in ("rank0", "rank1"):
                    point = (camera or {}).get(rank)
                    if point is None:
                        missing[f"{label}/{rank}"] += 1
                    elif not (0 <= point["x"] <= 1 and 0 <= point["y"] <= 1):
                        raise ValueError(f"Invalid contact point in {sid}")
        counts[name] = {
            "clips": len(ids),
            "events": dict(events),
            "positive_clips_by_class": dict(positives),
            "clips_by_event_count": dict(queries),
            "missing_contact_counts": dict(missing),
            "degenerate_intervals": dict(degenerate),
            "explicit_null_spatial_container": dict(explicit_null),
        }
    if (
        counts["S1"]["events"]["touch"] != 50
        or counts["S2_BACKGROUND_ENRICHED"]["events"]["touch"] != 50
    ):
        raise ValueError("Frozen Touch fitting counts differ")
    return {"sample_index_sha256": sha(index_path(root)), "cohorts": counts}


def freeze(root):
    ra5 = report_path(root, 5)
    cache = ra5 / "video-rgb8-112-v1/manifest.json"
    target = ra5 / "TRAINING_RESULTS/l1-s1-s1702"
    config = {
        "purpose": "FITTING_ONLY_SUPERVISED_GRADIENT_DIAGNOSTIC",
        "cpu_threads": 1,
        "batch_size": 2,
        "seed": 1702,
        "cohort_manifest_sha256": sha(manifests(root) / "SANITY8.json"),
        "weighting_manifest_sha256": sha(manifests(root) / "S1.json"),
        "index_sha256": sha(index_path(root)),
        "historical_result_sha256": sha(target / "result.json"),
        "historical_checkpoint_sha256": sha(target / "model.pt"),
        "cache_manifest_sha256": sha(cache),
        "auditor_sha256": sha(Path(__file__)),
        "loss_audit_sha256": sha(STAGE / "packages/retailaction_diagnostic_audit/__init__.py"),
        "controls": ["untrained L1, seed 1702", "final historical L1_S1, seed 1702"],
        "synthetic_control": "same eight cached inputs and label structure, deterministic random uint8 replacement at seed 1702",
        "optimizer_updates": 0,
    }
    return config


def gradients(root, config_path):
    import numpy as np
    import torch
    from packages.retailaction_diagnostic_audit import gradient_receipt, loss_components
    from packages.retailaction_learned_model import VideoEventModel, load_checkpoint, state_digest
    from packages.retailaction_model import class_weights
    from packages.retailaction_research_model import clip_alpha

    config = read(config_path)
    if any(config[key] != value for key, value in freeze(root).items()):
        raise ValueError("Frozen gradient config drift")
    torch.set_num_threads(config["cpu_threads"])
    torch.use_deterministic_algorithms(True)
    torch.manual_seed(config["seed"])
    ra5 = report_path(root, 5)
    target = ra5 / "TRAINING_RESULTS/l1-s1-s1702"
    result = read(target / "result.json")
    initial = VideoEventModel("L1")
    trained, state = load_checkpoint(target / "model.pt", result["checkpoint_sha256"], "cpu")
    if (
        state["metadata"] != result["metadata"]
        or state_digest(initial) != result["initial_state_sha256"]
        or state_digest(trained) != result["state_sha256"]
    ):
        raise ValueError("Checkpoint semantic state drift")
    directory = manifests(root)
    ids = read(directory / "SANITY8.json")["sample_ids"]
    fitting = read(directory / "S1.json")["sample_ids"]
    if len(ids) != 8 or not set(ids) <= set(fitting):
        raise ValueError("Gradient audit scope drift")
    all_labels = labels(root, set(fitting))
    fit_labels = [all_labels[sid] for sid in fitting]
    weights, counts = class_weights(fit_labels)
    alpha = clip_alpha(fit_labels)
    positives = sum(bool(events) for events in fit_labels)
    pos_weight = (len(fitting) - positives) / positives
    if (
        counts != result["fit_class_counts_including_null"]
        or pos_weight != result["presence_pos_weight"]
    ):
        raise ValueError("Historical weight inputs drift")
    cache_path = ra5 / "video-rgb8-112-v1/manifest.json"
    cache = read(cache_path)
    payload = cache_path.parent / "rgb.npy"
    if (
        cache["test_selected"]
        or cache["dataset_revision"] != REVISION
        or sha(payload) != cache["file"]["sha256"]
    ):
        raise ValueError("Pinned RGB payload drift")
    mapping = {tuple(key): i for i, key in enumerate(cache["keys"])}
    if {split for split, _ in mapping} != {"train", "validation"}:
        raise ValueError("Unexpected cache split")
    mm = np.load(payload, mmap_mode="r", allow_pickle=False)
    rgb = np.array(mm[[mapping["train", sid] for sid in ids]], copy=True)
    if rgb.dtype != np.uint8 or rgb.shape != (8, 2, 8, 112, 112, 3):
        raise ValueError("Invalid bounded RGB tensor")
    random = np.random.default_rng(config["seed"]).integers(0, 256, rgb.shape, dtype=np.uint8)
    answers = {}
    for model_name, model in (("fresh", initial), ("trained", trained)):
        state_before = state_digest(model)
        model.eval()
        for input_name, pixels in (("real", rgb), ("synthetic", random)):
            batches = []
            for start in range(0, 8, config["batch_size"]):
                stop = start + config["batch_size"]
                batch_ids = ids[start:stop]
                output = model(torch.from_numpy(pixels[start:stop]))
                terms, class_terms, assignments, reference = loss_components(
                    output, [all_labels[sid] for sid in batch_ids], weights, alpha, pos_weight
                )
                losses = {**terms, **class_terms, "reference_total": reference}
                batches.append(
                    {
                        "sample_ids": batch_ids,
                        "component_values": {
                            key: float(value.detach()) for key, value in losses.items()
                        },
                        "assignments": assignments,
                        "gradients": gradient_receipt(model, losses),
                    }
                )
            answers[f"{model_name}_{input_name}"] = {
                "input_asset_class": input_name,
                "model_state_sha256": state_before,
                "batches": batches,
            }
        if state_digest(model) != state_before:
            raise ValueError("Gradient diagnostic modified model state")
    return {
        "configuration_sha256": sha(config_path),
        "cache_payload_sha256": cache["file"]["sha256"],
        "class_counts_including_null": counts,
        "class_weights": weights.tolist(),
        "focal_alpha": alpha.tolist(),
        "presence_positive_weight": pos_weight,
        "torch": torch.__version__,
        "device": "cpu",
        "optimizer_updates": 0,
        "models_and_inputs": answers,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("seals", "labels", "freeze", "gradients"))
    parser.add_argument("--root", type=Path, default=CANONICAL)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--config", type=Path)
    args = parser.parse_args()
    if args.out.exists():
        parser.error("Output already exists")
    if args.mode == "gradients":
        if args.config is None:
            parser.error("--config is required for gradients")
        result = gradients(args.root, args.config)
    else:
        result = {"seals": seals, "labels": audit_targets, "freeze": freeze}[args.mode](args.root)
    write(
        args.out,
        {
            "status": "PASS",
            "asset_class": "synthetic" if args.mode == "freeze" else "real",
            "executor": "/root/front",
            "dataset_revision": REVISION,
            "test_used": False,
            **result,
        },
    )


if __name__ == "__main__":
    main()
