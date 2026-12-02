"""Deterministic P1-08 hybrid association without identity Ground Truth."""

from __future__ import annotations

import hashlib
import math
import time
from dataclasses import dataclass
from itertools import pairwise
from statistics import median
from typing import Any

import numpy as np

from packages.local_tracking.bytetrack import _linear_assignment


class AssociationError(ValueError):
    """Stable failure with a machine-readable code."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Tracklet:
    key: str
    camera_id: str
    sensor_id: str
    dataset_scope: dict[str, str]
    local_track_identity: dict[str, Any]
    observation_refs: tuple[str, ...]
    evidence_refs: tuple[str, ...]
    frames: tuple[int, ...]
    timestamps: dict[int, float]
    spatial: dict[int, tuple[float, float]]
    appearance: tuple[float, ...] | None
    counts: dict[str, int]


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate_config(config: dict[str, Any]) -> None:
    required = {"timeline", "geometry", "motion", "appearance", "cost", "limits"}
    if not required.issubset(config):
        raise AssociationError("ASSOCIATION_CONFIG_INVALID", "Configuration sections are missing.")
    cost = config["cost"]
    weights = (cost.get("geometry_weight"), cost.get("appearance_weight"))
    if not all(_finite(value) and value >= 0 for value in weights):
        raise AssociationError("ASSOCIATION_CONFIG_INVALID", "Cost weights must be finite and non-negative.")
    if not math.isclose(sum(weights), 1.0, abs_tol=1e-12):
        raise AssociationError("ASSOCIATION_CONFIG_INVALID", "Cost weights must sum to one.")
    positive = [
        config["timeline"].get("minimum_aligned_observations"),
        config["timeline"].get("nominal_fps"),
        config["geometry"].get("minimum_aligned_positions"),
        config["geometry"].get("mean_distance_gate_m"),
        config["geometry"].get("normalization_distance_m"),
        config["motion"].get("minimum_aligned_transitions"),
        config["motion"].get("median_velocity_disagreement_gate_mps"),
        config["appearance"].get("normalization_distance"),
        cost.get("maximum_acceptable_cost"),
    ]
    if not all(_finite(value) and value > 0 for value in positive):
        raise AssociationError("ASSOCIATION_CONFIG_INVALID", "Thresholds must be finite and positive.")
    margin = cost.get("ambiguity_margin")
    if not _finite(margin) or margin < 0:
        raise AssociationError("ASSOCIATION_CONFIG_INVALID", "Ambiguity margin is invalid.")
    limits = config["limits"]
    for name in (
        "maximum_track_records",
        "maximum_tracklets",
        "maximum_candidate_pairs",
        "maximum_embedding_records",
        "embedding_dimension",
    ):
        value = limits.get(name)
        if not isinstance(value, int) or isinstance(value, bool) or value <= 0:
            raise AssociationError("ASSOCIATION_CONFIG_INVALID", f"Invalid resource limit: {name}.")


def scoped_track_key(identity: dict[str, Any]) -> str:
    scope = identity.get("track_scope", {})
    parts = [
        scope.get("dataset_id"),
        scope.get("session_id"),
        scope.get("camera_id"),
        scope.get("sensor_id"),
        scope.get("tracker_run_id"),
        identity.get("local_track_id"),
    ]
    if not all(isinstance(value, str) and value for value in parts):
        raise AssociationError("ASSOCIATION_SCOPE_INVALID", "Local-track identity is incomplete.")
    return "/".join(parts)


def normalize_vector(values: list[float] | tuple[float, ...], dimension: int) -> tuple[float, ...]:
    if len(values) != dimension or not all(_finite(value) for value in values):
        raise AssociationError("ASSOCIATION_EMBEDDING_INVALID", "Embedding is non-finite or wrong-sized.")
    norm = math.sqrt(sum(float(value) ** 2 for value in values))
    if norm <= 1e-12:
        raise AssociationError("ASSOCIATION_EMBEDDING_INVALID", "Embedding has zero norm.")
    return tuple(float(value) / norm for value in values)


def aggregate_embeddings(vectors: list[list[float] | tuple[float, ...]], dimension: int) -> tuple[float, ...] | None:
    if not vectors:
        return None
    normalized = [normalize_vector(vector, dimension) for vector in vectors]
    mean = [sum(vector[index] for vector in normalized) / len(normalized) for index in range(dimension)]
    return normalize_vector(mean, dimension)


def cosine_distance(left: tuple[float, ...], right: tuple[float, ...]) -> float:
    if len(left) != len(right):
        raise AssociationError("ASSOCIATION_EMBEDDING_INVALID", "Embedding dimensions differ.")
    cosine = max(-1.0, min(1.0, sum(a * b for a, b in zip(left, right, strict=True))))
    return 1.0 - cosine


def _scope_equal(left: dict[str, Any], right: dict[str, Any]) -> bool:
    return left == right


def _timestamp_seconds(frame: dict[str, Any]) -> float:
    timestamp = frame.get("timestamp", {})
    timebase = timestamp.get("timebase", {})
    if timestamp.get("status") != "AVAILABLE":
        raise AssociationError("ASSOCIATION_TIMESTAMP_INVALID", "Timestamp is unavailable.")
    ticks = timestamp.get("ticks")
    numerator = timebase.get("numerator")
    denominator = timebase.get("denominator")
    if not all(isinstance(value, int) and not isinstance(value, bool) for value in (ticks, numerator, denominator)):
        raise AssociationError("ASSOCIATION_TIMESTAMP_INVALID", "Timestamp fields are invalid.")
    if numerator <= 0 or denominator <= 0:
        raise AssociationError("ASSOCIATION_TIMESTAMP_INVALID", "Timestamp timebase is invalid.")
    return ticks * numerator / denominator


def build_tracklets(
    tracks: list[dict[str, Any]],
    spatial_records: list[dict[str, Any]],
    appearance_records: list[dict[str, Any]],
    embeddings: list[dict[str, Any]],
    config: dict[str, Any],
) -> tuple[list[Tracklet], dict[str, int]]:
    validate_config(config)
    limits = config["limits"]
    if len(tracks) > limits["maximum_track_records"] or len(embeddings) > limits["maximum_embedding_records"]:
        raise AssociationError("ASSOCIATION_RESOURCE_LIMIT", "Input record limit exceeded.")
    track_refs = [record.get("record_id") for record in tracks]
    if len(track_refs) != len(set(track_refs)):
        raise AssociationError("ASSOCIATION_DUPLICATE_REFERENCE", "Duplicate local-track record ID.")
    spatial_by_track: dict[str, dict[str, Any]] = {}
    for record in spatial_records:
        reference = record.get("payload", {}).get("local_track_ref")
        if reference in spatial_by_track:
            raise AssociationError("ASSOCIATION_DUPLICATE_REFERENCE", "Duplicate spatial track reference.")
        spatial_by_track[reference] = record
    appearance_by_track: dict[str, dict[str, Any]] = {}
    for record in appearance_records:
        reference = record.get("payload", {}).get("local_track_ref")
        if reference in appearance_by_track:
            raise AssociationError("ASSOCIATION_DUPLICATE_REFERENCE", "Duplicate appearance track reference.")
        appearance_by_track[reference] = record
    vectors: dict[int, dict[str, Any]] = {}
    for record in embeddings:
        index = record.get("embedding_index")
        if not isinstance(index, int) or index in vectors:
            raise AssociationError("ASSOCIATION_DUPLICATE_REFERENCE", "Duplicate or invalid embedding index.")
        vectors[index] = record
    grouped: dict[str, list[dict[str, Any]]] = {}
    for record in tracks:
        if record.get("record_type") != "LOCAL_TRACK_OBSERVATION" or record.get("data_mode") != "PREDICTED":
            raise AssociationError("ASSOCIATION_TRACK_INVALID", "Unexpected local-track record type or mode.")
        identity = {
            "local_track_id": record["payload"].get("local_track_id"),
            "track_scope": record["payload"].get("track_scope"),
        }
        grouped.setdefault(scoped_track_key(identity), []).append(record)
    if len(grouped) > limits["maximum_tracklets"]:
        raise AssociationError("ASSOCIATION_RESOURCE_LIMIT", "Tracklet limit exceeded.")
    tracklets: list[Tracklet] = []
    calibration_signature: tuple[Any, ...] | None = None
    appearance_signature: tuple[Any, ...] | None = None
    joined = invalid_spatial = missing_spatial = appearance_supported = missing_appearance = 0
    for key in sorted(grouped):
        records = sorted(grouped[key], key=lambda record: (record["frame"]["source_frame_index"], record["record_id"]))
        first = records[0]
        identity = {
            "local_track_id": first["payload"]["local_track_id"],
            "track_scope": first["payload"]["track_scope"],
        }
        scope = first["dataset_scope"]
        observed = [record for record in records if record["payload"]["observation_status"] == "OBSERVED"]
        frames: list[int] = []
        timestamps: dict[int, float] = {}
        positions: dict[int, tuple[float, float]] = {}
        embedding_vectors: list[list[float]] = []
        evidence_refs: list[str] = []
        for record in observed:
            if record["dataset_scope"] != scope or scoped_track_key({
                "local_track_id": record["payload"]["local_track_id"],
                "track_scope": record["payload"]["track_scope"],
            }) != key:
                raise AssociationError("ASSOCIATION_SCOPE_MISMATCH", "Tracklet scope changed within a local track.")
            frame_index = record["frame"]["source_frame_index"]
            frames.append(frame_index)
            timestamps[frame_index] = _timestamp_seconds(record["frame"])
            spatial = spatial_by_track.get(record["record_id"])
            if spatial is None:
                missing_spatial += 1
            elif spatial.get("dataset_scope") != scope or spatial.get("frame") != record.get("frame"):
                raise AssociationError("ASSOCIATION_SCOPE_MISMATCH", "Spatial evidence scope/frame mismatch.")
            else:
                spatial_payload = spatial["payload"]
                calibration = spatial_payload.get("calibration_contract_ref", {})
                constraint = spatial_payload.get("constraint_ref", {})
                current_calibration_signature = (
                    calibration.get("artifact_id"),
                    calibration.get("schema_id"),
                    calibration.get("schema_version"),
                    constraint.get("constraint_id"),
                    constraint.get("revision"),
                    constraint.get("frame"),
                    constraint.get("unit"),
                )
                if calibration_signature is None:
                    calibration_signature = current_calibration_signature
                elif calibration_signature != current_calibration_signature:
                    raise AssociationError(
                        "ASSOCIATION_CALIBRATION_MISMATCH",
                        "Spatial calibration/constraint revisions are mixed.",
                    )
            if spatial is not None:
                if spatial["payload"].get("localization_status") == "VALID_INTERSECTION":
                    position = spatial["payload"].get("position", {})
                    values = position.get("values", [])
                    if position.get("coordinate_frame") != config["geometry"]["coordinate_frame"] or position.get("unit") != config["geometry"]["unit"]:
                        raise AssociationError("ASSOCIATION_COORDINATE_MISMATCH", "Spatial coordinate frame/unit mismatch.")
                    if len(values) != 3 or not all(_finite(value) for value in values):
                        raise AssociationError("ASSOCIATION_SPATIAL_INVALID", "Spatial position is non-finite or malformed.")
                    positions[frame_index] = (float(values[0]), float(values[1]))
                    evidence_refs.append(spatial["record_id"])
                else:
                    invalid_spatial += 1
            appearance = appearance_by_track.get(record["record_id"])
            if appearance is None:
                missing_appearance += 1
            else:
                payload = appearance.get("payload", {})
                if appearance.get("dataset_scope") != scope or appearance.get("frame") != record.get("frame"):
                    raise AssociationError("ASSOCIATION_SCOPE_MISMATCH", "Appearance evidence scope/frame mismatch.")
                if payload.get("embedding_dimension") != limits["embedding_dimension"] or payload.get("normalization_policy") != "L2":
                    raise AssociationError("ASSOCIATION_EMBEDDING_INVALID", "Appearance contract is incompatible.")
                model = payload.get("model", {})
                artifact = payload.get("embedding_artifact_ref", {})
                current_appearance_signature = (
                    appearance.get("producer", {}).get("revision"),
                    model.get("architecture"),
                    model.get("source_revision"),
                    model.get("checkpoint_sha256"),
                    model.get("runtime_artifact_sha256"),
                    payload.get("preprocessing_ref"),
                    artifact.get("artifact_id"),
                    artifact.get("sha256"),
                )
                if appearance_signature is None:
                    appearance_signature = current_appearance_signature
                elif appearance_signature != current_appearance_signature:
                    raise AssociationError(
                        "ASSOCIATION_MODEL_MISMATCH",
                        "Appearance model/preprocessing revisions are mixed.",
                    )
                embedding = vectors.get(payload.get("embedding_index"))
                if embedding is None:
                    raise AssociationError("ASSOCIATION_EMBEDDING_MISSING", "Referenced embedding is missing.")
                if embedding.get("observation_ref") != record["record_id"]:
                    raise AssociationError(
                        "ASSOCIATION_EMBEDDING_REFERENCE_INVALID",
                        "Embedding observation reference does not match the local track.",
                    )
                embedding_vectors.append(embedding.get("values"))
                evidence_refs.append(appearance["record_id"])
                appearance_supported += 1
            joined += 1
        if len(frames) != len(set(frames)):
            raise AssociationError("ASSOCIATION_DUPLICATE_REFERENCE", "Duplicate observed frame in tracklet.")
        tracklets.append(Tracklet(
            key=key,
            camera_id=identity["track_scope"]["camera_id"],
            sensor_id=identity["track_scope"]["sensor_id"],
            dataset_scope=scope,
            local_track_identity=identity,
            observation_refs=tuple(record["record_id"] for record in records),
            evidence_refs=tuple(sorted(set(evidence_refs))),
            frames=tuple(frames),
            timestamps=timestamps,
            spatial=positions,
            appearance=aggregate_embeddings(embedding_vectors, limits["embedding_dimension"]),
            counts={
                "records": len(records),
                "observed": len(observed),
                "motion_predicted": len(records) - len(observed),
                "valid_spatial": len(positions),
                "appearance": len(embedding_vectors),
            },
        ))
    return tracklets, {
        "joined_observations": joined,
        "invalid_spatial_observations": invalid_spatial,
        "missing_spatial_observations": missing_spatial,
        "appearance_supported_observations": appearance_supported,
        "missing_appearance_observations": missing_appearance,
    }


def evaluate_candidate(left: Tracklet, right: Tracklet, config: dict[str, Any]) -> dict[str, Any]:
    if not _scope_equal(left.dataset_scope, right.dataset_scope):
        raise AssociationError("ASSOCIATION_SCOPE_MISMATCH", "Candidate dataset/session scopes differ.")
    if (left.camera_id, left.sensor_id) == (right.camera_id, right.sensor_id):
        return _rejected_candidate(left, right, "SAME_CAMERA_SENSOR", "INELIGIBLE")
    common = sorted(set(left.frames).intersection(right.frames))
    candidate: dict[str, Any] = {
        "source_track_key": left.key,
        "target_track_key": right.key,
        "source_observation_refs": list(left.observation_refs),
        "target_observation_refs": list(right.observation_refs),
        "timeline_id": config["timeline"]["timeline_id"],
        "physical_synchronization_status": config["timeline"]["physical_synchronization_status"],
        "aligned_frames": common,
        "aligned_observation_count": len(common),
        "gates": {},
        "decision": "UNMATCHED",
    }
    if not common:
        candidate["gates"] = {"temporal": "REJECTED", "geometry": "NOT_EVALUATED", "motion": "NOT_EVALUATED"}
        candidate["rejection_reason"] = "NO_COMPUTATIONAL_TIMELINE_OVERLAP"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    for frame_index in common:
        if not math.isclose(left.timestamps[frame_index], right.timestamps[frame_index], abs_tol=1e-9):
            candidate["gates"] = {"temporal": "REJECTED", "geometry": "NOT_EVALUATED", "motion": "NOT_EVALUATED"}
            candidate["rejection_reason"] = "ALIGNED_FRAME_TIMESTAMP_MISMATCH"
            candidate["eligibility"] = "INELIGIBLE"
            return candidate
    if len(common) < config["timeline"]["minimum_aligned_observations"]:
        candidate["gates"] = {"temporal": "INSUFFICIENT_EVIDENCE", "geometry": "NOT_EVALUATED", "motion": "NOT_EVALUATED"}
        candidate["rejection_reason"] = "INSUFFICIENT_ALIGNED_OBSERVATIONS"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    candidate["gates"]["temporal"] = "PASSED_EXPERIMENTAL_COMPUTATIONAL_ALIGNMENT"
    positioned = [frame for frame in common if frame in left.spatial and frame in right.spatial]
    if len(positioned) < config["geometry"]["minimum_aligned_positions"]:
        candidate["gates"].update({"geometry": "INSUFFICIENT_EVIDENCE", "motion": "NOT_EVALUATED"})
        candidate["rejection_reason"] = "INSUFFICIENT_ALIGNED_SPATIAL_OBSERVATIONS"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    distances = [math.dist(left.spatial[frame], right.spatial[frame]) for frame in positioned]
    mean_distance = sum(distances) / len(distances)
    candidate["geometry"] = {
        "aligned_position_count": len(positioned),
        "mean_distance_m": mean_distance,
        "minimum_distance_m": min(distances),
        "maximum_distance_m": max(distances),
    }
    if mean_distance > config["geometry"]["mean_distance_gate_m"]:
        candidate["gates"].update({"geometry": "REJECTED", "motion": "NOT_EVALUATED"})
        candidate["rejection_reason"] = "GEOMETRY_DISTANCE_GATE_FAILED"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    candidate["gates"]["geometry"] = "PASSED"
    disagreements: list[float] = []
    for previous, current in pairwise(positioned):
        if current != previous + 1:
            continue
        left_dt = left.timestamps[current] - left.timestamps[previous]
        right_dt = right.timestamps[current] - right.timestamps[previous]
        if left_dt <= 0 or right_dt <= 0 or not math.isclose(left_dt, right_dt, abs_tol=1e-9):
            continue
        left_velocity = tuple((left.spatial[current][axis] - left.spatial[previous][axis]) / left_dt for axis in (0, 1))
        right_velocity = tuple((right.spatial[current][axis] - right.spatial[previous][axis]) / right_dt for axis in (0, 1))
        disagreements.append(math.dist(left_velocity, right_velocity))
    candidate["motion"] = {"aligned_transition_count": len(disagreements)}
    if len(disagreements) < config["motion"]["minimum_aligned_transitions"]:
        candidate["gates"]["motion"] = "INSUFFICIENT_EVIDENCE"
        candidate["rejection_reason"] = "INSUFFICIENT_MOTION_EVIDENCE"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    motion_value = median(disagreements)
    candidate["motion"]["median_velocity_disagreement_mps"] = motion_value
    if motion_value > config["motion"]["median_velocity_disagreement_gate_mps"]:
        candidate["gates"]["motion"] = "REJECTED"
        candidate["rejection_reason"] = "MOTION_CONSISTENCY_GATE_FAILED"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    candidate["gates"]["motion"] = "PASSED"
    geometry_cost = min(mean_distance / config["geometry"]["normalization_distance_m"], 1.0)
    if left.appearance is not None and right.appearance is not None:
        appearance_distance = cosine_distance(left.appearance, right.appearance)
        appearance_cost = min(appearance_distance / config["appearance"]["normalization_distance"], 1.0)
        total_cost = config["cost"]["geometry_weight"] * geometry_cost + config["cost"]["appearance_weight"] * appearance_cost
        candidate["appearance"] = {
            "status": "AVAILABLE",
            "cosine_similarity": 1.0 - appearance_distance,
            "cosine_distance": appearance_distance,
        }
        weights = {"geometry": config["cost"]["geometry_weight"], "appearance": config["cost"]["appearance_weight"]}
    else:
        total_cost = geometry_cost
        appearance_cost = None
        candidate["appearance"] = {"status": "MISSING"}
        weights = {"geometry": 1.0, "appearance": 0.0}
    candidate["cost"] = {
        "geometry_normalized": geometry_cost,
        "appearance_normalized": appearance_cost,
        "weights": weights,
        "total": total_cost,
        "calibration_status": config["calibration_status"],
    }
    if total_cost > config["cost"]["maximum_acceptable_cost"]:
        candidate["rejection_reason"] = "MAXIMUM_ASSOCIATION_COST_EXCEEDED"
        candidate["eligibility"] = "INELIGIBLE"
        return candidate
    candidate["eligibility"] = "ELIGIBLE"
    return candidate


def _rejected_candidate(left: Tracklet, right: Tracklet, reason: str, eligibility: str) -> dict[str, Any]:
    return {
        "source_track_key": left.key,
        "target_track_key": right.key,
        "source_observation_refs": list(left.observation_refs),
        "target_observation_refs": list(right.observation_refs),
        "aligned_frames": [],
        "aligned_observation_count": 0,
        "gates": {"temporal": "REJECTED", "geometry": "NOT_EVALUATED", "motion": "NOT_EVALUATED"},
        "eligibility": eligibility,
        "decision": "UNMATCHED",
        "rejection_reason": reason,
    }


def solve_assignment(tracklets: list[Tracklet], candidates: list[dict[str, Any]], config: dict[str, Any]) -> list[tuple[str, str]]:
    cameras = sorted({(tracklet.camera_id, tracklet.sensor_id) for tracklet in tracklets})
    if len(cameras) != 2:
        raise AssociationError("ASSOCIATION_CAMERA_SCOPE_UNSUPPORTED", "Baseline requires exactly two camera/sensor scopes.")
    left = [tracklet for tracklet in tracklets if (tracklet.camera_id, tracklet.sensor_id) == cameras[0]]
    right = [tracklet for tracklet in tracklets if (tracklet.camera_id, tracklet.sensor_id) == cameras[1]]
    left_index = {tracklet.key: index for index, tracklet in enumerate(left)}
    right_index = {tracklet.key: index for index, tracklet in enumerate(right)}
    forbidden = config["cost"]["maximum_acceptable_cost"] + 1.0
    matrix = np.full((len(left), len(right)), forbidden, dtype=np.float64)
    lookup: dict[tuple[str, str], dict[str, Any]] = {}
    for candidate in candidates:
        key = (candidate["source_track_key"], candidate["target_track_key"])
        lookup[key] = candidate
        if candidate["eligibility"] == "ELIGIBLE":
            matrix[left_index[key[0]], right_index[key[1]]] = candidate["cost"]["total"]
    matches, _, _ = _linear_assignment(matrix, config["cost"]["maximum_acceptable_cost"])
    selected: list[tuple[str, str]] = []
    for row, column in matches:
        source, target = left[row].key, right[column].key
        candidate = lookup[(source, target)]
        alternatives = [
            other for other in candidates
            if other["eligibility"] == "ELIGIBLE"
            and other is not candidate
            and (other["source_track_key"] == source or other["target_track_key"] == target)
        ]
        close = [other for other in alternatives if abs(other["cost"]["total"] - candidate["cost"]["total"]) <= config["cost"]["ambiguity_margin"]]
        if close:
            candidate["decision"] = "AMBIGUOUS"
            candidate["decision_reason"] = "COMPETING_CANDIDATE_WITHIN_AMBIGUITY_MARGIN"
            for other in close:
                other["decision"] = "AMBIGUOUS"
                other["decision_reason"] = "COMPETING_CANDIDATE_WITHIN_AMBIGUITY_MARGIN"
        else:
            candidate["decision"] = "MATCHED"
            candidate["decision_reason"] = "SELECTED_BY_DETERMINISTIC_ASSIGNMENT"
            selected.append((source, target))
    for candidate in candidates:
        if candidate["eligibility"] == "ELIGIBLE" and "decision_reason" not in candidate:
            candidate["decision"] = "UNMATCHED"
            candidate["decision_reason"] = "NOT_SELECTED_BY_ONE_TO_ONE_ASSIGNMENT"
    return selected


def build_global_groups(tracklets: list[Tracklet], matches: list[tuple[str, str]]) -> list[list[str]]:
    parent = {tracklet.key: tracklet.key for tracklet in tracklets}

    def find(key: str) -> str:
        while parent[key] != key:
            parent[key] = parent[parent[key]]
            key = parent[key]
        return key

    for left, right in sorted(matches):
        root_left, root_right = find(left), find(right)
        if root_left == root_right:
            continue
        candidate_keys = [key for key in parent if find(key) in {root_left, root_right}]
        members = [next(tracklet for tracklet in tracklets if tracklet.key == key) for key in candidate_keys]
        for index, first in enumerate(members):
            for second in members[index + 1:]:
                if (first.camera_id, first.sensor_id) != (second.camera_id, second.sensor_id):
                    continue
                if set(first.frames).intersection(second.frames):
                    raise AssociationError("ASSOCIATION_TRANSITIVE_CONFLICT", "Merge would create a same-camera temporal conflict.")
        parent[root_right] = root_left
    groups: dict[str, list[str]] = {}
    for key in sorted(parent):
        groups.setdefault(find(key), []).append(key)
    return sorted((sorted(members) for members in groups.values()), key=lambda members: members[0])


def associate(
    tracks: list[dict[str, Any]],
    spatial_records: list[dict[str, Any]],
    appearance_records: list[dict[str, Any]],
    embeddings: list[dict[str, Any]],
    config: dict[str, Any],
    processing_run_id: str,
) -> dict[str, Any]:
    started = time.perf_counter()
    stage = time.perf_counter()
    tracklets, join_accounting = build_tracklets(tracks, spatial_records, appearance_records, embeddings, config)
    tracklet_seconds = time.perf_counter() - stage
    cameras = sorted({(tracklet.camera_id, tracklet.sensor_id) for tracklet in tracklets})
    if len(cameras) != 2:
        raise AssociationError("ASSOCIATION_CAMERA_SCOPE_UNSUPPORTED", "Actual baseline requires two camera/sensor scopes.")
    left = [tracklet for tracklet in tracklets if (tracklet.camera_id, tracklet.sensor_id) == cameras[0]]
    right = [tracklet for tracklet in tracklets if (tracklet.camera_id, tracklet.sensor_id) == cameras[1]]
    if len(left) * len(right) > config["limits"]["maximum_candidate_pairs"]:
        raise AssociationError("ASSOCIATION_RESOURCE_LIMIT", "Candidate pair limit exceeded.")
    stage = time.perf_counter()
    candidates = [evaluate_candidate(source, target, config) for source in left for target in right]
    candidate_seconds = time.perf_counter() - stage
    stage = time.perf_counter()
    matches = solve_assignment(tracklets, candidates, config)
    assignment_seconds = time.perf_counter() - stage
    stage = time.perf_counter()
    groups = build_global_groups(tracklets, matches)
    by_key = {tracklet.key: tracklet for tracklet in tracklets}
    ambiguous_keys = {
        key for candidate in candidates if candidate["decision"] == "AMBIGUOUS"
        for key in (candidate["source_track_key"], candidate["target_track_key"])
    }
    matched_keys = {key for pair in matches for key in pair}
    mappings = []
    for index, members in enumerate(groups):
        digest = hashlib.sha256((processing_run_id + "\0" + "\0".join(members)).encode()).hexdigest()[:16]
        global_id = f"global-track:p1-08:{processing_run_id}:{index:04d}:{digest}"
        for key in members:
            status = "AMBIGUOUS" if key in ambiguous_keys else "MATCHED" if key in matched_keys else "UNMATCHED"
            mappings.append({
                "local_track_key": key,
                "local_track_identity": by_key[key].local_track_identity,
                "anonymous_global_track_id": global_id,
                "association_status": status,
                "merge_status": "MERGED" if len(members) > 1 else "SINGLETON",
            })
    decision_seconds = time.perf_counter() - stage
    counts = {
        "generated_candidates": len(candidates),
        "temporal_gate_rejections": sum(c.get("rejection_reason") == "NO_COMPUTATIONAL_TIMELINE_OVERLAP" for c in candidates),
        "geometry_gate_rejections": sum(c.get("rejection_reason") == "GEOMETRY_DISTANCE_GATE_FAILED" for c in candidates),
        "motion_gate_rejections": sum(c.get("rejection_reason") == "MOTION_CONSISTENCY_GATE_FAILED" for c in candidates),
        "insufficient_evidence_candidates": sum("INSUFFICIENT" in c.get("rejection_reason", "") for c in candidates),
        "eligible_candidates": sum(c["eligibility"] == "ELIGIBLE" for c in candidates),
        "matched_candidates": sum(c["decision"] == "MATCHED" for c in candidates),
        "ambiguous_candidates": sum(c["decision"] == "AMBIGUOUS" for c in candidates),
        "unmatched_candidates": sum(c["decision"] == "UNMATCHED" for c in candidates),
        "conflict_cases": 0,
        "predicted_global_tracks": len(groups),
        "matched_decisions": sum(mapping["association_status"] == "MATCHED" for mapping in mappings),
        "ambiguous_decisions": sum(mapping["association_status"] == "AMBIGUOUS" for mapping in mappings),
        "unmatched_decisions": sum(mapping["association_status"] == "UNMATCHED" for mapping in mappings),
        "limited_evidence_tracklets": sum(
            tracklet.counts["observed"] < config["timeline"]["minimum_aligned_observations"]
            for tracklet in tracklets
        ),
        "motion_predicted_track_records": sum(tracklet.counts["motion_predicted"] for tracklet in tracklets),
    }
    return {
        "tracklets": [{
            "track_key": tracklet.key,
            "camera_id": tracklet.camera_id,
            "sensor_id": tracklet.sensor_id,
            "dataset_scope": tracklet.dataset_scope,
            "local_track_identity": tracklet.local_track_identity,
            "observation_refs": list(tracklet.observation_refs),
            "evidence_refs": list(tracklet.evidence_refs),
            "start_frame": min(tracklet.frames),
            "end_frame": max(tracklet.frames),
            "frames": list(tracklet.frames),
            "spatial": {str(frame): list(position) for frame, position in tracklet.spatial.items()},
            "counts": tracklet.counts,
            "limited_evidence": tracklet.counts["observed"] < config["timeline"]["minimum_aligned_observations"],
        } for tracklet in tracklets],
        "candidates": candidates,
        "mappings": sorted(mappings, key=lambda mapping: mapping["local_track_key"]),
        "accounting": {
            "input_track_records": len(tracks),
            "local_tracklets": len(tracklets),
            **join_accounting,
            **counts,
            "processing_failures": 0,
            "fused_observations": 0,
        },
        "performance": {
            "tracklet_and_evidence_join_seconds": tracklet_seconds,
            "candidate_generation_gating_and_cost_seconds": candidate_seconds,
            "assignment_seconds": assignment_seconds,
            "conflict_resolution_and_global_id_seconds": decision_seconds,
            "association_core_end_to_end_seconds": time.perf_counter() - started,
        },
    }
