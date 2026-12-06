"""Publish and verify a single source channel in each run directory."""

import os
import shutil
import stat
import tempfile
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

from .contract import (
    CHANNELS,
    CLIP,
    VERSION,
    asset_class,
    check_dataset,
    check_identifier,
    check_lineage,
    check_model,
    check_sample,
    check_sha,
    digest,
    exact,
    json_bytes,
    read_json,
    require,
    validate_event,
)

MANIFEST = "manifest.json"
EVENTS = "events.jsonl"
ARTIFACT_FILES = {MANIFEST, EVENTS}
MAX_MANIFEST_BYTES = 32 << 20
MAX_EVENT_BYTES = 256 << 20
WINDOWS_DEVICES = {"CON", "PRN", "AUX", "NUL"} | {
    f"{prefix}{index}" for prefix in ("COM", "LPT") for index in range(10)
}


def _channel(source_type):
    require(source_type in CHANNELS, "Unknown event channel")


def _run_id(name):
    check_identifier(name)
    require(name.upper() not in WINDOWS_DEVICES, "Reserved run name")


def _asset_stat(path, directory):
    info = path.lstat()
    # Name-surrogate reparse points include Windows junctions. Cloud file attributes alone
    # do not redirect this path to another namespace.
    require(
        not stat.S_ISLNK(info.st_mode) and not (getattr(info, "st_reparse_tag", 0) & 0x20000000),
        f"Linked artifact path: {path}",
    )
    if directory:
        require(stat.S_ISDIR(info.st_mode), f"Expected artifact directory: {path}")
    else:
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1, f"Expected regular artifact: {path}")
    return info


def _root(path, *, create):
    path = Path(path)
    require(".." not in path.parts, "Parent traversal is forbidden")
    path = path.absolute()
    for directory in (*reversed(path.parents), path):
        try:
            _asset_stat(directory, directory=True)
        except FileNotFoundError:
            if not create:
                raise
            directory.mkdir(exist_ok=True)
            _asset_stat(directory, directory=True)
    return path


def _stat_fingerprint(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _read_file(path, max_bytes):
    before = _asset_stat(path, directory=False)
    require(before.st_size <= max_bytes, f"Artifact exceeds byte limit: {path.name}")
    with path.open("rb") as file:
        opened = os.fstat(file.fileno())
        require(before.st_size == opened.st_size, "Artifact length changed on open")
        data = file.read(max_bytes + 1)
        after = os.fstat(file.fileno())
    require(
        len(data) == before.st_size
        and _stat_fingerprint(opened) == _stat_fingerprint(after)
        and _stat_fingerprint(before) == _stat_fingerprint(_asset_stat(path, directory=False)),
        "Artifact changed during read",
    )
    return data


def _inventory(path):
    _asset_stat(path, directory=True)
    require({item.name for item in path.iterdir()} == ARTIFACT_FILES, "Missing or unlisted artifact")


def _check_manifest(manifest):
    exact(
        manifest,
        "record_type schema_version record_schema_version run_id source_type asset_class "
        "dataset sample_ids coverage model annotation_lineage events",
        "manifest",
    )
    require(
        manifest["record_type"] == "RETAIL_EVENT_ARTIFACT"
        and manifest["schema_version"] == VERSION
        and manifest["record_schema_version"] == VERSION,
        "Unsupported manifest type or version",
    )
    _run_id(manifest["run_id"])
    channel, dataset = manifest["source_type"], manifest["dataset"]
    _channel(channel)
    require(manifest["asset_class"] == asset_class(channel), "Manifest asset class mismatch")
    check_dataset(dataset)
    sample_ids = manifest["sample_ids"]
    require(isinstance(sample_ids, list), "sample_ids must be a JSON array")
    for sample_id in sample_ids:
        check_sample(sample_id)
    require(len(set(sample_ids)) == len(sample_ids), "Duplicate sample scope")
    coverage = manifest["coverage"]
    require(isinstance(coverage, dict) and coverage.keys() == set(sample_ids), "Coverage scope mismatch")
    require(
        all(state in ("PROCESSED", "UNAVAILABLE") for state in coverage.values()),
        "Unknown sample coverage state",
    )
    model = manifest["model"]
    if channel == "PREDICTION":
        check_model(model)
        capabilities = model["output_capabilities"]
        require(
            capabilities == ["ACTION_CLASS"] or "TEMPORAL_INTERVAL" in capabilities,
            "Unsupported combination of model capabilities",
        )
    else:
        require(model is None, "Non-prediction bundle cannot carry a model")
    lineage = manifest["annotation_lineage"]
    if channel == "ANNOTATION":
        processed = {sample for sample, state in coverage.items() if state == "PROCESSED"}
        require(isinstance(lineage, dict) and lineage.keys() == processed, "Annotation lineage coverage mismatch")
        for sample_id, item in lineage.items():
            check_lineage(item, dataset, sample_id)
    else:
        require(lineage is None, "Only annotations can carry source label lineage")
    artifact = manifest["events"]
    exact(artifact, "file sha256 bytes count", "events artifact")
    require(artifact["file"] == EVENTS, "Unexpected event artifact path")
    check_sha(artifact["sha256"])
    for field in ("bytes", "count"):
        require(type(artifact[field]) is int and artifact[field] >= 0, f"Invalid event {field}")


def _check_records(records, manifest):
    channel, dataset = manifest["source_type"], manifest["dataset"]
    identities = set()
    class_scores = set()
    for record in records:
        validate_event(record)
        sample_id = record["sample_id"]
        require(
            record["source_type"] == channel
            and record["dataset"] == dataset
            and manifest["coverage"].get(sample_id) == "PROCESSED",
            "Event outside the processed source scope",
        )
        require(record["model"] == manifest["model"], "Event model differs from the bundle model")
        if channel == "ANNOTATION":
            require(
                record["annotation"] == manifest["annotation_lineage"][sample_id],
                "Event annotation lineage differs from the bundle lineage",
            )
        identity = (sample_id, record["event_id"])
        require(identity not in identities, "Duplicate event identity")
        identities.add(identity)
        if record["task"] == CLIP:
            score_key = (sample_id, record["action_class"])
            require(score_key not in class_scores, "Duplicate clip class score")
            class_scores.add(score_key)


@dataclass(frozen=True)
class VerifiedBundle:
    """Immutable byte snapshot from load_bundle. Accessors return independent objects."""

    _manifest_bytes: bytes
    _event_bytes: bytes

    @property
    def manifest(self):
        return read_json(self._manifest_bytes)

    @property
    def records(self):
        return tuple(read_json(line) for line in self._event_bytes.splitlines())

    @property
    def manifest_sha256(self):
        return digest(self._manifest_bytes)


def publish_bundle(
    root,
    new_run,
    records,
    *,
    dataset,
    sample_ids,
    source_type,
    coverage,
    model=None,
    annotation_lineage=None,
):
    """Publish a new run atomically; return a read-verified snapshot."""
    _run_id(new_run)
    records = list(records)
    event_bytes = b"".join(json_bytes(record) + b"\n" for record in records)
    require(len(event_bytes) <= MAX_EVENT_BYTES, "Event artifact exceeds byte limit")
    manifest = {
        "record_type": "RETAIL_EVENT_ARTIFACT",
        "schema_version": VERSION,
        "record_schema_version": VERSION,
        "run_id": new_run,
        "source_type": source_type,
        "asset_class": asset_class(source_type),
        "dataset": dataset,
        "sample_ids": list(sample_ids),
        "coverage": coverage,
        "model": model,
        "annotation_lineage": annotation_lineage,
        "events": {"file": EVENTS, "sha256": digest(event_bytes), "bytes": len(event_bytes), "count": len(records)},
    }
    _check_manifest(manifest)
    _check_records(records, manifest)
    manifest_bytes = json_bytes(manifest) + b"\n"
    require(len(manifest_bytes) <= MAX_MANIFEST_BYTES, "Manifest exceeds byte limit")
    root = _root(root, create=True)
    target = root / new_run
    # Lock the case-insensitive namespace to prevent overlapping cooperating writers.
    lock = root / f".retail-event-{new_run.lower()}.lock"
    lock.mkdir()
    try:
        require(
            all(entry.name.lower() != new_run.lower() for entry in root.iterdir()),
            "Run already exists",
        )
        staging = Path(tempfile.mkdtemp(prefix=".retail-event-", dir=root))
        try:
            for name, data in ((EVENTS, event_bytes), (MANIFEST, manifest_bytes)):
                with (staging / name).open("xb") as file:
                    file.write(data)
                    file.flush()
                    os.fsync(file.fileno())
            _load_snapshot(staging, new_run, source_type, digest(manifest_bytes))
            staging.rename(target)
        finally:
            if staging.exists():
                shutil.rmtree(staging)
    finally:
        lock.rmdir()
    return load_bundle(root, new_run, source_type=source_type, expected_manifest_sha256=digest(manifest_bytes))


def _load_snapshot(target, new_run, source_type, expected_manifest_sha256):
    _inventory(target)
    manifest_bytes = _read_file(target / MANIFEST, MAX_MANIFEST_BYTES)
    if expected_manifest_sha256 is not None:
        require(digest(manifest_bytes) == expected_manifest_sha256, "Manifest SHA-256 mismatch")
    bundle = VerifiedBundle(manifest_bytes, _read_file(target / EVENTS, MAX_EVENT_BYTES))
    manifest = bundle.manifest
    _check_manifest(manifest)
    require(manifest["run_id"] == new_run, "Manifest run ID mismatch")
    require(manifest["source_type"] == source_type, "Manifest source channel mismatch")
    artifact = manifest["events"]
    require(
        len(bundle._event_bytes) == artifact["bytes"] and digest(bundle._event_bytes) == artifact["sha256"],
        "Event integrity mismatch",
    )
    records = bundle.records
    require(len(records) == artifact["count"], "Event count mismatch")
    _check_records(records, manifest)
    _inventory(target)
    return bundle


def load_bundle(root, new_run, *, source_type, expected_manifest_sha256=None):
    """Load the requested source, or return None when the run is absent."""
    _run_id(new_run)
    _channel(source_type)
    if expected_manifest_sha256 is not None:
        check_sha(expected_manifest_sha256)
    try:
        target = _root(root, create=False) / new_run
        _asset_stat(target, directory=True)
    except FileNotFoundError:
        if expected_manifest_sha256 is not None:
            raise ValueError("Pinned run is missing") from None
        return None
    return _load_snapshot(target, new_run, source_type, expected_manifest_sha256)


def query_bundle(root, new_run, *, source_type, sample_id=None, expected_manifest_sha256=None):
    """Return requested records plus explicit sample/source availability."""
    if sample_id is not None:
        check_sample(sample_id)
    bundle = load_bundle(
        root, new_run, source_type=source_type, expected_manifest_sha256=expected_manifest_sha256
    )
    result = {
        "source_type": source_type,
        "status": "NOT_AVAILABLE",
        "reason": "NO_CHANNEL_ARTIFACT",
        "manifest_sha256": None,
        "records": [],
        "coverage": {},
    }
    if bundle is None:
        return result
    coverage = bundle.manifest["coverage"]
    result["manifest_sha256"] = bundle.manifest_sha256
    if sample_id is not None and sample_id not in coverage:
        return {**result, "reason": "SAMPLE_OUTSIDE_SCOPE"}
    if sample_id is not None:
        coverage = {sample_id: coverage[sample_id]}
    result["coverage"] = coverage
    result["records"] = [record for record in bundle.records if record["sample_id"] in coverage]
    counts = Counter(coverage.values())
    if counts["PROCESSED"] or not coverage:
        return {**result, "status": "AVAILABLE", "reason": None}
    return {**result, "reason": "NO_PROCESSED_SAMPLE"}
