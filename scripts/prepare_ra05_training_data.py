"""Prepare pinned, fitting-only RA-05 training and rare-class inventories."""

import argparse
import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

CANONICAL = Path("D:/Đồ án liên ngành")
REVISION = "49cb590723db921a4bd5a38adea92f6abd3f7a00"
DATASET = {"id": "RetailAction", "revision": REVISION, "split": "train"}
CLASSES = ("take", "put", "touch")
RANKS = ("rank0", "rank1")
SEED = 1702
LIMIT = 2352
FILES = {
    "S1.json": "31eee07cab5e85510c80aae38a72df08804cf2c44f58c948979a68755975cfce",
    "DEVELOPMENT.json": "0d41adcaa2c4f8da708a5513c2722dedfdd92c38c7828a60b3aa8eb5de6dd1a7",
    "DEV_MODEL_SELECTION1024.json": "23c180080b8c563ff353b554ea4548dbc9de769f8f45a0bb6ae1f8026361c994",
    "FITTING_POOL.json": "c4f4b724bed1cb215b33ae2e1f591ca42e7adb8266e4d2407bccd1011b0d0809",
    "MEMBERS.jsonl": "c47b4d578247606d94248df58d1b8cc3cd47b530c96f994be3df336a33ae3905",
}
ARCHIVE_MANIFEST_SHA = "df4c5c10a6645c562ed1b1a42394ae2506e30fd7c1e788207fd12e444051c8e6"
EVIDENCE_INDEX_SHA = "a9114ae7bf31381cb522131ecc199d2bd51886b358bb28a9b7c7ace2e4b36349"


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verified(path, expected):
    require(sha(path) == expected, f"Input integrity mismatch: {path.name}")
    return path


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        json.dump(data, stream, sort_keys=True, indent=2, allow_nan=False)
        stream.write("\n")


def ids(document, expected_count):
    keys = document["sample_ids"]
    require(document["dataset"] == DATASET, "Wrong cohort namespace")
    require(
        len(keys) == len(set(keys)) == expected_count == document["clip_count"],
        "Wrong cohort count",
    )
    return set(keys)


def load_cohorts(prior):
    paths = {name: verified(prior / name, digest) for name, digest in FILES.items()}
    s1 = ids(read(paths["S1.json"]), 1024)
    fit = ids(read(paths["FITTING_POOL.json"]), 13778)
    dev = ids(read(paths["DEVELOPMENT.json"]), 3444)
    dev_selection = ids(read(paths["DEV_MODEL_SELECTION1024.json"]), 1024)
    require(s1 <= fit and not (fit & dev) and dev_selection <= dev, "Split partition overlap")
    members = {}
    with paths["MEMBERS.jsonl"].open(encoding="utf-8") as stream:
        for line in stream:
            member = json.loads(line)
            key = member["sample_id"]
            require(member["dataset"] == DATASET and key not in members, "Invalid member namespace")
            members[key] = member
    require(set(members) == fit | dev, "Member inventory differs from publisher train")
    return paths, members, s1, fit, dev


def hash_order(sample_id):
    return hashlib.sha256(f"{SEED}/{REVISION}/train/{sample_id}".encode()).hexdigest()


def counts(member):
    return member["events_by_class"]


def summarize(keys, members):
    event_count = Counter(dict.fromkeys(CLASSES, 0))
    clip_count = Counter(dict.fromkeys(CLASSES, 0))
    metadata, payload, pairs, status = Counter(), Counter(), Counter(), Counter()
    negatives = multiples = 0
    for key in keys:
        row = members[key]
        events = counts(row)
        total = sum(events.values())
        negatives += total == 0
        multiples += total > 1
        event_count.update(events)
        clip_count.update({label: int(number > 0) for label, number in events.items()})
        metadata[row["metadata"]["sha256"]] += 1
        views = [row["views"][rank] for rank in RANKS]
        hashes = sorted(view["sha256"] for view in views)
        payload.update(hashes)
        pairs[tuple(hashes)] += 1
        status.update(view["timestamp_status"] for view in views)
    return {
        "clips": len(keys),
        "events_by_class": dict(event_count),
        "clips_by_class_multilabel": dict(clip_count),
        "no_action_clips": negatives,
        "multi_event_clips": multiples,
        "duplicate_clip_id_exposures": len(keys) - len(set(keys)),
        "duplicate_metadata_sha_exposures": sum(n - 1 for n in metadata.values()),
        "duplicate_view_sha_exposures": sum(n - 1 for n in payload.values()),
        "duplicate_unordered_pair_sha_exposures": sum(n - 1 for n in pairs.values()),
        "timestamp_status_views": dict(status),
    }


def review_member(loader, key, member):
    """Read only hash-verified annotation and check both video index entries."""
    actual = loader.inspect_sample("train", key)
    require(
        actual["metadata_sha256"] == member["metadata"]["sha256"]
        and actual["metadata_path"] == member["metadata"]["path"],
        f"Annotation lineage differs: {key}",
    )
    declared = Counter(event["label"] for event in actual["labels"])
    require(
        dict(declared) == {label: v for label, v in counts(member).items() if v},
        f"Label drift: {key}",
    )
    for rank in RANKS:
        view, indexed = actual["views"][rank], member["views"][rank]
        require(
            view["video_available"]
            and view["video_sha256"] == indexed["sha256"]
            and isinstance(view["frames"], int)
            and view["frames"] > 0
            and view["frames"] == indexed["frames"],
            f"Invalid indexed view: {key}/{rank}",
        )
    return actual


def normalized_span(label):
    start, end = label["start"], label["end"]
    require(0 <= start <= end <= 1, "Invalid normalized interval")
    return end - start


def sanity_scope(s1, members):
    selected = set()
    groups = {}
    for label in ("touch", "put", "take", "no_action"):
        eligible = []
        for key in s1 - selected:
            support = counts(members[key])
            include = support[label] > 0 if label != "no_action" else not sum(support.values())
            if include:
                eligible.append(key)
        choices = sorted(eligible, key=hash_order)[:2]
        require(len(choices) == 2, f"Insufficient sanity support: {label}")
        groups[label] = choices
        selected.update(choices)
    return {
        "asset_class": "real",
        "dataset": DATASET,
        "cohort": "FITTING_ONLY_SANITY8",
        "sample_ids": sorted(selected),
        "clip_count": len(selected),
        "selection_groups": groups,
        "support": summarize(sorted(selected), members),
        "role": "LEARNING_SANITY_NOT_SCIENTIFIC_VALIDATION",
    }


def build(canonical, data_root, index, out):
    sys.path.insert(0, str(canonical.resolve()))
    from packages.retailaction_source import RetailActionSource

    prior = canonical / "reports/generated"
    lineage = prior / "ra-03-retailaction/TRAINING_DATA_MANIFESTS"
    ra01 = prior / "ra-01-retailaction"
    paths, members, s1, fit, dev = load_cohorts(lineage)
    source = RetailActionSource(
        data_root,
        index,
        verified(ra01 / "VERIFIED_ARCHIVE_MANIFEST.json", ARCHIVE_MANIFEST_SHA),
        verified(ra01 / "EVIDENCE/sample_index.jsonl", EVIDENCE_INDEX_SHA),
    )
    require(source.revision == REVISION and source.asset_class == "real", "Unexpected loader scope")
    negatives = sorted(
        (key for key in fit - s1 if not sum(counts(members[key]).values())), key=hash_order
    )
    require(len(negatives) == 1328, "Unexpected prospective background count")
    exposures = []
    rare = []
    for key in sorted(s1):
        validated = review_member(source, key, members[key])
        labels = validated["labels"]
        if any(item["label"] in {"put", "touch"} for item in labels):
            rare.append(
                {
                    "asset_class": "real",
                    "dataset": DATASET,
                    "sample_id": key,
                    "metadata_sha256": validated["metadata_sha256"],
                    "cooccurring_class_counts": counts(members[key]),
                    "events": [
                        {
                            "annotation_ordinal": n,
                            "class": item["label"],
                            "annotation_span_u": normalized_span(item),
                        }
                        for n, item in enumerate(labels)
                        if item["label"] in {"put", "touch"}
                    ],
                }
            )
    for key in negatives:
        validated = review_member(source, key, members[key])
        require(not validated["labels"], f"Positive clip in background inventory: {key}")
        exposures.append(key)
    added = set(exposures[: LIMIT - len(s1)])
    s2 = s1 | added
    require(len(s2) <= LIMIT and not s2 & dev, "Candidate budget or holdout overlap")
    rare_fitting = {
        key for key in fit if counts(members[key])["put"] or counts(members[key])["touch"]
    }
    require(rare_fitting <= s1, "S1 omits rare fitting clips")
    require(not out.exists(), "Output already exists")
    out.mkdir(parents=True)
    for filename in paths:
        if filename.endswith(".json"):
            with (out / filename).open("xb") as stream:
                stream.write(paths[filename].read_bytes())
    s2_scope = {
        "asset_class": "real",
        "dataset": DATASET,
        "cohort": "RA05_S2_BACKGROUND_ENRICHED",
        "clip_count": len(s2),
        "sample_ids": sorted(s2),
        "background_added_ids_in_hash_order": exposures[: len(added)],
        "support": summarize(sorted(s2), members),
        "selection": "S1 union verified empty publisher annotations from fitting pool outside S1",
        "tie_break": "Ascending SHA256 UTF8 1702/revision/train/sample_id",
        "not_mined_by_model": True,
        "unit_sampling_weight": 1,
        "sampling_with_replacement": False,
        "budget_status": "PROSPECTIVE_UNTIL_LEAD_REGISTRY_APPROVAL",
    }
    write(out / "S2_BACKGROUND_ENRICHED.json", s2_scope)
    write(out / "SANITY8.json", sanity_scope(s1, members))
    write(
        out / "RARE_FITTING_DIAGNOSTICS.json",
        {
            "asset_class": "real",
            "dataset": DATASET,
            "scope": "S1 and candidate S2 identical rare exposures",
            "annotation_labels_only": True,
            "hard_negative_mining": "NOT_RUN",
            "rare_clip_count": len(rare),
            "clips": rare,
        },
    )
    with (out / "FITTING_SAMPLE_PROVENANCE.jsonl").open(
        "x", encoding="utf-8", newline="\n"
    ) as stream:
        for key in sorted(s2):
            stream.write(json.dumps(members[key], sort_keys=True, separators=(",", ":")) + "\n")
    write(
        out / "MANIFEST.json",
        {
            "asset_class": "real",
            "dataset": DATASET,
            "mode": "RESEARCH",
            "source_hashes": {
                **FILES,
                "ra01_archive_manifest": ARCHIVE_MANIFEST_SHA,
                "ra01_sample_index": EVIDENCE_INDEX_SHA,
                "prepare_ra05_training_data.py": sha(Path(__file__)),
            },
            "train_source_archive_sha256": source.archives["train"][2],
            "partition_overlap": {
                "S1_with_dev": len(s1 & dev),
                "S2_with_dev": len(s2 & dev),
                "S2_with_S1": len(s2 & s1),
                "added_with_S1": len(added & s1),
            },
            "scope_support": {
                label: summarize(sorted(keys), members)
                for label, keys in (
                    ("S1", s1),
                    ("S2_BACKGROUND_ENRICHED", s2),
                    ("ADDED_BACKGROUND", added),
                    ("FITTING_POOL", fit),
                )
            },
            "empty_annotation_candidates_verified": len(exposures),
            "pixel_decoding_or_feature_cache": "NOT_RUN",
            "source_video_payload_verification": "PINNED_INDEX_LINEAGE; actual byte checks deferred until authorized decode",
            "validation_or_test_use": False,
            "hard_negative_mining": "NOT_RUN",
            "files": {
                file.name: {"sha256": sha(file), "bytes": file.stat().st_size}
                for file in sorted(out.iterdir())
            },
        },
    )
    print(sha(out / "MANIFEST.json"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--canonical", type=Path, default=CANONICAL)
    parser.add_argument("--data-root", type=Path, default=Path("D:/RetailAction"))
    parser.add_argument("--index", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    index = (
        args.index
        or args.canonical / "reports/generated/ra-02-retailaction/data/retailaction.sqlite3"
    )
    build(args.canonical, args.data_root, index, args.out)


if __name__ == "__main__":
    main()
