"""Build RA-03 training cohorts from pinned RetailAction index evidence."""

import json
import re
import shutil
from collections import Counter
from hashlib import file_digest, sha256
from itertools import combinations

REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
INDEX_SHA = "a9114ae7bf31381cb522131ecc199d2bd51886b358bb28a9b7c7ace2e4b36349"
BASELINE_SHA = "3e43cac120c554b6d139424f5edc06e3f162a7e509a568b026dc4a0293a6ea9e"
SEED = 1702
CLASSES = ("take", "put", "touch")
RANKS = ("rank0", "rank1")
COVERAGE = (
    "no_action",
    "multiple_events",
    "variable_length",
    "missing_timestamp",
    "timestamp_count_mismatch",
)
TARGETS = {"S1": 1024, "S2": 2048, "S3": 4096}
ID_PATTERN = re.compile(r"[0-9]{6}")
SHA_PATTERN = re.compile(r"[0-9a-f]{64}")
DATASET = {"id": "RetailAction", "revision": REVISION, "split": "train"}


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def verified_stream(stream, expected):
    if file_digest(stream, "sha256").hexdigest() != expected:
        raise ValueError("Pinned evidence hash mismatch")
    stream.seek(0)


def normalize_train_row(row):
    sample_id = row["sample_id"]
    if not ID_PATTERN.fullmatch(sample_id) or row["asset_class"] != "real":
        raise ValueError("Invalid train sample identity")
    prefix = f"train/{sample_id}"
    class_support = {label: 0 for label in CLASSES}
    for event in row["labels"]:
        class_support[event["label"]] += 1
    views = {}
    timestamps = row["frame_timestamps"]
    for rank in RANKS:
        view = row["views"][rank]
        frames = view["frames"]
        if (
            type(frames) is not int
            or frames < 1
            or view["path"] != f"{prefix}/{rank}_video.mp4"
            or not SHA_PATTERN.fullmatch(view["sha256"])
        ):
            raise ValueError(f"Invalid indexed view: {prefix}/{rank}")
        timestamp_values = timestamps.get(rank)
        if rank not in timestamps:
            status = "missing"
        elif timestamp_values is None:
            status = "null"
        elif len(timestamp_values) != frames:
            status = "count_mismatch"
        else:
            status = "count_match"
        views[rank] = {
            "path": view["path"],
            "sha256": view["sha256"],
            "frames": frames,
            "timestamp_status": status,
        }
    if row["metadata_path"] != f"{prefix}/metadata.json" or not SHA_PATTERN.fullmatch(
        row["metadata_sha256"]
    ):
        raise ValueError(f"Invalid indexed metadata: {prefix}")
    return {
        "asset_class": "real",
        "sample_id": sample_id,
        "dataset": DATASET,
        "metadata": {"path": row["metadata_path"], "sha256": row["metadata_sha256"]},
        "views": views,
        "events_by_class": class_support,
    }


def read_index(path):
    entries = {}
    with path.open("rb") as stream:
        verified_stream(stream, INDEX_SHA)
        for line in stream:
            row = json.loads(line)
            if row["split"] != "train":
                continue
            member = normalize_train_row(row)
            sample_id = member["sample_id"]
            if sample_id in entries:
                raise ValueError(f"Duplicate train id: {sample_id}")
            entries[sample_id] = member
    if len(entries) != 17222:
        raise ValueError("Unexpected publisher train cardinality")
    return entries


def read_baseline(path):
    with path.open("rb") as stream:
        verified_stream(stream, BASELINE_SHA)
        selection = json.load(stream)
    if selection["dataset_revision"] != REVISION:
        raise ValueError("Baseline revision mismatch")
    ids = selection["train_sample_ids"]
    if len(ids) != 256 or len(set(ids)) != 256:
        raise ValueError("Baseline selection must contain 256 unique clips")
    return ids


def development_order(all_ids):
    """Rank by metadata-independent salted namespace hash."""
    return sorted(all_ids, key=lambda key: sha256(f"{REVISION}/train/{key}".encode()).digest())


def fitting_order(all_ids):
    return sorted(
        all_ids, key=lambda key: sha256(f"{SEED}/{REVISION}/train/{key}".encode()).digest()
    )


def strata(entry):
    views = entry["views"].values()
    statuses = {view["timestamp_status"] for view in views}
    event_count = sum(entry["events_by_class"].values())
    return {
        "no_action": event_count == 0,
        "multiple_events": event_count > 1,
        "variable_length": any(view["frames"] != 32 for view in views),
        "missing_timestamp": bool(statuses & {"null", "missing"}),
        "timestamp_count_mismatch": "count_mismatch" in statuses,
    }


def ordered_fit(entries, fitting):
    ordered = fitting_order(fitting)
    categories = {key: strata(entries[key]) for key in ordered}
    chosen = {
        key
        for key in ordered
        if entries[key]["events_by_class"]["put"] or entries[key]["events_by_class"]["touch"]
    }
    for name in COVERAGE:
        gap = 64 - sum(categories[key][name] for key in chosen)
        if gap > 0:
            eligible = [key for key in ordered if key not in chosen and categories[key][name]]
            chosen.update(eligible[:gap])
    if len(chosen) > TARGETS["S1"]:
        raise ValueError("S1 cannot fit the pre-registered coverage policy")
    return [key for key in ordered if key in chosen] + [key for key in ordered if key not in chosen]


def payload_hashes(entries, ids):
    return Counter(view["sha256"] for key in ids for view in entries[key]["views"].values())


def summarize(entries, ids):
    events = Counter(dict.fromkeys(CLASSES, 0))
    clips = Counter(dict.fromkeys(CLASSES, 0))
    coverage = Counter(dict.fromkeys(COVERAGE, 0))
    timestamp_views = Counter(
        dict.fromkeys(("missing", "null", "count_mismatch", "count_match"), 0)
    )
    frames = Counter()
    pairs = Counter()
    metadata = Counter()
    for key in ids:
        entry = entries[key]
        for label, count in entry["events_by_class"].items():
            events[label] += count
            clips[label] += int(count > 0)
        for category, present in strata(entry).items():
            coverage[category] += int(present)
        for view in entry["views"].values():
            timestamp_views[view["timestamp_status"]] += 1
            frames[view["frames"]] += 1
        pairs[tuple(sorted(entry["views"][rank]["sha256"] for rank in RANKS))] += 1
        metadata[entry["metadata"]["sha256"]] += 1
    views = payload_hashes(entries, ids)
    return {
        "event_count": sum(events.values()),
        "events_by_class": dict(events),
        "clips_by_class_multilabel": dict(clips),
        "coverage_clips": dict(coverage),
        "timestamp_status_views": dict(timestamp_views),
        "encoded_frame_count_views": dict(frames),
        "pose_availability": "NOT_RECORDED_IN_PINNED_SAMPLE_INDEX",
        "duplicate_sample_id_exposures": len(ids) - len(set(ids)),
        "duplicate_view_payload_exposures": sum(count - 1 for count in views.values()),
        "duplicate_view_pair_payload_exposures": sum(count - 1 for count in pairs.values()),
        "duplicate_metadata_payload_exposures": sum(count - 1 for count in metadata.values()),
    }


def write_json(path, document):
    path.write_text(
        json.dumps(document, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )


def build(index, baseline, output):
    entries = read_index(index)
    baseline_ids = read_baseline(baseline)
    all_ids = set(entries)
    if not set(baseline_ids) <= all_ids:
        raise ValueError("Baseline IDs outside publisher train")
    holdout_order = development_order(all_ids)[: len(all_ids) // 5]
    development = set(holdout_order)
    fitting = all_ids - development
    fit_order = ordered_fit(entries, fitting)
    cohorts = {
        "OFFICIAL_TRAIN": all_ids,
        "DEVELOPMENT": development,
        "DEV_MODEL_SELECTION1024": set(holdout_order[:1024]),
        "FITTING_POOL": fitting,
        "S0": set(baseline_ids),
        **{name: set(fit_order[:size]) for name, size in TARGETS.items()},
        "S4": fitting,
    }
    if any(len(cohorts[name]) != size for name, size in TARGETS.items()):
        raise ValueError("Insufficient fitting pool")
    fitting_view_hashes = payload_hashes(entries, fitting)
    dev_view_hashes = payload_hashes(entries, development)
    view_overlap = fitting_view_hashes.keys() & dev_view_hashes.keys()
    if view_overlap:
        raise ValueError("Development/fitting share exact encoded-view bytes")
    output.mkdir(parents=True, exist_ok=False)
    try:
        inputs = {"ra01_sample_index_sha256": INDEX_SHA, "ra02_selection_sha256": BASELINE_SHA}
        for name, cohort in cohorts.items():
            sample_ids = sorted(cohort)
            counts = summarize(entries, sample_ids)
            write_json(
                output / f"{name}.json",
                {
                    "asset_class": "real",
                    "schema_version": "1.0.0",
                    "cohort": name,
                    "dataset": DATASET,
                    "clip_count": len(sample_ids),
                    "sample_ids": sample_ids,
                    "support": counts,
                    "input_provenance": inputs,
                    "development_sample_id_overlap": len(cohort & development),
                    "unit_sampling_weight": 1,
                    "sampling_with_replacement": False,
                    "role": (
                        "DEVELOPMENT_HOLDOUT"
                        if name.startswith("DEV")
                        else "REFERENCE_ONLY"
                        if name in {"S0", "OFFICIAL_TRAIN"}
                        else "MODEL_FITTING"
                    ),
                },
            )
        with (output / "MEMBERS.jsonl").open("w", encoding="utf-8", newline="\n") as members:
            for key in sorted(entries):
                members.write(
                    json.dumps(entries[key], sort_keys=True, separators=(",", ":")) + "\n"
                )
        files = {
            item.name: {"sha256": digest(item), "bytes": item.stat().st_size}
            for item in sorted(output.iterdir())
        }
        write_json(
            output / "MANIFEST.json",
            {
                "asset_class": "real",
                "schema_version": "1.0.0",
                "dataset": DATASET,
                "inputs": inputs,
                "cohort_sizes": {name: len(cohort) for name, cohort in cohorts.items()},
                "development_policy": "floor(20%) lowest SHA256 UTF8 revision/train/sample_id; independent of labels",
                "dev_model_selection_policy": "First 1024 IDs in the same hash order within DEVELOPMENT; independent of labels",
                "candidate_policy": "Nested S1-S4 fitting-only scopes; retain all fitting put/touch clips, then target up to 64 per coverage stratum, then stable hash fill",
                "candidate_hash": "SHA256 UTF8 seed/revision/train/sample_id",
                "selection_seed": SEED,
                "sample_unit": "clip",
                "unit_sampling_weight": 1,
                "sampling_with_replacement": False,
                "s4_scope": "FULL_FITTING_TRAIN_AFTER_DEVELOPMENT_EXCLUSION",
                "validation_test_used_for_training_selection": False,
                "development_fitting_encoded_view_hash_overlap": len(view_overlap),
                "s0_unbiased_train_development_comparator": False,
                "sample_id_overlap_between_scopes": {
                    f"{a}/{b}": len(cohorts[a] & cohorts[b]) for a, b in combinations(cohorts, 2)
                },
                "files": files,
            },
        )
    except BaseException:
        shutil.rmtree(output)
        raise


def control_stratum(event_counts):
    if event_counts["touch"]:
        return "touch_any"
    if event_counts["put"]:
        return "put_without_touch"
    if event_counts["take"]:
        return "take_only"
    return "no_action"


def choose_control(entries, s1_ids):
    strata_ids = {name: [] for name in ("touch_any", "put_without_touch", "no_action", "take_only")}
    ranking = fitting_order(s1_ids)
    for key in ranking:
        strata_ids[control_stratum(entries[key]["events_by_class"])].append(key)
    required = {name: ids[:64] for name, ids in strata_ids.items()}
    selected = {key for ids in required.values() for key in ids}
    fill = [key for key in ranking if key not in selected][: 256 - len(selected)]
    selected.update(fill)
    if len(selected) != 256:
        raise ValueError("S1 cannot support CONTROL_FIT256 without replacement")
    final_strata_count = Counter(
        control_stratum(entries[key]["events_by_class"]) for key in selected
    )
    return sorted(selected), {name: len(ids) for name, ids in required.items()}, final_strata_count


def build_control(index, scope_root):
    """Append a fitting-only 256-clip control without rewriting frozen scopes."""
    entries = read_index(index)
    prior_manifest = scope_root / "MANIFEST.json"
    with prior_manifest.open("r", encoding="utf-8") as source:
        frozen = json.load(source)
    if frozen["dataset"] != DATASET or frozen["inputs"]["ra01_sample_index_sha256"] != INDEX_SHA:
        raise ValueError("Frozen training scope provenance mismatch")
    scopes = {}
    for name in ("S1", "DEVELOPMENT"):
        filename = f"{name}.json"
        with (scope_root / filename).open("rb") as source:
            verified_stream(source, frozen["files"][filename]["sha256"])
            scopes[name] = json.load(source)
    s1 = set(scopes["S1"]["sample_ids"])
    development = set(scopes["DEVELOPMENT"]["sample_ids"])
    if len(s1) != 1024 or development != set(development_order(entries)[: len(entries) // 5]):
        raise ValueError("Unexpected frozen cohort size or development scope")
    if s1 & development or not s1 <= entries.keys():
        raise ValueError("Frozen S1 must be fitting-only")
    ids, initial_support, final_support = choose_control(entries, s1)
    control = scope_root / "CONTROL_FIT256.json"
    receipt = scope_root / "CONTROL_MANIFEST.json"
    if control.exists() or receipt.exists():
        raise FileExistsError("Supplemental control outputs already exist")
    common = {
        "asset_class": "real",
        "schema_version": "1.0.0",
        "dataset": DATASET,
        "selection_seed": SEED,
        "parent_manifest_sha256": digest(prior_manifest),
        "parent_s1_sha256": frozen["files"]["S1.json"]["sha256"],
        "parent_development_sha256": frozen["files"]["DEVELOPMENT.json"]["sha256"],
    }
    created = []
    try:
        with control.open("x", encoding="utf-8", newline="\n") as stream:
            created.append(control)
            json.dump(
                {
                    **common,
                    "cohort": "CONTROL_FIT256",
                    "role": "MODEL_FITTING_CONTROL",
                    "clip_count": len(ids),
                    "sample_ids": ids,
                    "support": summarize(entries, ids),
                    "development_sample_id_overlap": len(set(ids) & development),
                    "s1_sample_id_overlap": len(set(ids) & s1),
                    "initial_strata_clips": initial_support,
                    "final_strata_clips": final_support,
                    "unit_sampling_weight": 1,
                    "sampling_with_replacement": False,
                },
                stream,
                indent=2,
                sort_keys=True,
            )
            stream.write("\n")
        with receipt.open("x", encoding="utf-8", newline="\n") as stream:
            created.append(receipt)
            json.dump(
                {
                    **common,
                    "control_file": control.name,
                    "control_sha256": digest(control),
                    "control_bytes": control.stat().st_size,
                    "policy": "Select up to 64 clips per disjoint stratum within S1 by fitting SHA256 rank, then fill to 256 in the same rank order",
                    "strata_priority": ["touch_any", "put_without_touch", "no_action", "take_only"],
                    "purpose": "Compare Candidate A fitting scope sizes with fixed architecture, loss and threshold",
                },
                stream,
                indent=2,
                sort_keys=True,
            )
            stream.write("\n")
    except BaseException:
        for path in created:
            path.unlink(missing_ok=True)
        raise
