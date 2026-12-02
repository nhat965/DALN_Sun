from __future__ import annotations

import copy

import pytest

from packages.multi_camera_association.core import (
    AssociationError,
    Tracklet,
    aggregate_embeddings,
    build_global_groups,
    build_tracklets,
    cosine_distance,
    evaluate_candidate,
    normalize_vector,
    scoped_track_key,
    solve_assignment,
    validate_config,
)

pytestmark = pytest.mark.association_unit


def config() -> dict:
    return {
        "calibration_status": "PROVISIONAL_UNCALIBRATED",
        "timeline": {"timeline_id": "fixture", "physical_synchronization_status": "UNVERIFIED", "minimum_aligned_observations": 2, "nominal_fps": 15},
        "geometry": {"coordinate_frame": "dataset_world", "unit": "metre", "minimum_aligned_positions": 2, "mean_distance_gate_m": 2.0, "normalization_distance_m": 2.0},
        "motion": {"minimum_aligned_transitions": 1, "median_velocity_disagreement_gate_mps": 3.0},
        "appearance": {"normalization_distance": 0.5},
        "cost": {"geometry_weight": 0.65, "appearance_weight": 0.35, "maximum_acceptable_cost": 0.65, "ambiguity_margin": 0.05},
        "limits": {"maximum_track_records": 100, "maximum_tracklets": 20, "maximum_candidate_pairs": 100, "maximum_embedding_records": 100, "embedding_dimension": 2},
    }


def tracklet(key: str, camera: str, points: list[tuple[float, float]], vector=(1.0, 0.0), start=0, session="session") -> Tracklet:
    frames = tuple(range(start, start + len(points)))
    identity = {"local_track_id": key, "track_scope": {"dataset_id": "dataset", "session_id": session, "camera_id": camera, "sensor_id": "sensor0", "tracker_run_id": "run"}}
    return Tracklet(
        key=f"{camera}/{key}", camera_id=camera, sensor_id="sensor0",
        dataset_scope={"dataset_id": "dataset", "dataset_revision": "rev", "site_id": "site", "scene_id": "scene", "session_id": session},
        local_track_identity=identity, observation_refs=tuple(f"obs:{camera}:{key}:{frame}" for frame in frames), evidence_refs=(), frames=frames,
        timestamps={frame: frame / 15 for frame in frames}, spatial={frame: point for frame, point in zip(frames, points, strict=True)},
        appearance=None if vector is None else normalize_vector(vector, 2), counts={"records": len(frames), "observed": len(frames), "motion_predicted": 0, "valid_spatial": len(frames), "appearance": 0 if vector is None else len(frames)},
    )


def join_inputs(count: int = 1) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    scope = {"dataset_id": "dataset", "dataset_revision": "rev", "site_id": "site", "scene_id": "scene", "session_id": "session"}
    tracks, spatial, appearance, embeddings = [], [], [], []
    for index in range(count):
        camera = f"camera{index}"
        track_scope = {"dataset_id": "dataset", "session_id": "session", "camera_id": camera, "sensor_id": "sensor0", "tracker_run_id": "run"}
        frame = {"camera_id": camera, "sensor_id": "sensor0", "source_frame_index": 0, "timestamp": {"status": "AVAILABLE", "ticks": 0, "timebase": {"numerator": 1, "denominator": 15}}}
        reference = f"track:{index}"
        tracks.append({"record_id": reference, "record_type": "LOCAL_TRACK_OBSERVATION", "data_mode": "PREDICTED", "dataset_scope": scope, "frame": frame, "payload": {"local_track_id": str(index), "track_scope": track_scope, "observation_status": "OBSERVED"}})
        spatial.append({"record_id": f"spatial:{index}", "dataset_scope": scope, "frame": frame, "payload": {"local_track_ref": reference, "localization_status": "VALID_INTERSECTION", "calibration_contract_ref": {"artifact_id": "calibration", "schema_id": "schema", "schema_version": "1.0.0"}, "constraint_ref": {"constraint_id": "plane", "revision": "revision", "frame": "dataset_world", "unit": "metre"}, "position": {"coordinate_frame": "dataset_world", "unit": "metre", "values": [0.0, 0.0, 0.0]}}})
        appearance.append({"record_id": f"appearance:{index}", "dataset_scope": scope, "frame": frame, "producer": {"revision": "model-revision"}, "payload": {"local_track_ref": reference, "embedding_dimension": 2, "normalization_policy": "L2", "embedding_index": index, "model": {"architecture": "osnet", "source_revision": "model-revision", "checkpoint_sha256": "a" * 64, "runtime_artifact_sha256": "b" * 64}, "preprocessing_ref": "preprocessing", "embedding_artifact_ref": {"artifact_id": "embeddings", "sha256": "c" * 64}}})
        embeddings.append({"embedding_index": index, "observation_ref": reference, "values": [1.0, 0.0]})
    return tracks, spatial, appearance, embeddings


def test_config_rejects_invalid_weights() -> None:
    value = config(); value["cost"]["geometry_weight"] = 0.8
    with pytest.raises(AssociationError, match="sum to one"):
        validate_config(value)


def test_scoped_key_prevents_local_id_collision() -> None:
    first = tracklet("1", "a", [(0, 0), (1, 0)]).local_track_identity
    second = tracklet("1", "b", [(0, 0), (1, 0)]).local_track_identity
    assert scoped_track_key(first) != scoped_track_key(second)


def test_embedding_aggregation_is_l2_normalized() -> None:
    result = aggregate_embeddings([[1.0, 0.0], [0.0, 1.0]], 2)
    assert result == pytest.approx((2**-0.5, 2**-0.5))
    assert cosine_distance(result, result) == pytest.approx(0.0)


def test_zero_norm_embedding_rejected() -> None:
    with pytest.raises(AssociationError, match="zero norm"):
        normalize_vector([0.0, 0.0], 2)


def test_clear_valid_match() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0), (0.2, 0)])
    right = tracklet("2", "b", [(0.1, 0), (0.2, 0), (0.3, 0)])
    candidate = evaluate_candidate(left, right, config())
    assert candidate["eligibility"] == "ELIGIBLE"
    assert candidate["gates"]["motion"] == "PASSED"


def test_geometry_rejects_even_with_identical_appearance() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)])
    right = tracklet("2", "b", [(5, 0), (5.1, 0)])
    candidate = evaluate_candidate(left, right, config())
    assert candidate["rejection_reason"] == "GEOMETRY_DISTANCE_GATE_FAILED"


def test_temporal_mismatch_rejected() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)], start=0)
    right = tracklet("2", "b", [(0, 0), (0.1, 0)], start=5)
    assert evaluate_candidate(left, right, config())["rejection_reason"] == "NO_COMPUTATIONAL_TIMELINE_OVERLAP"


def test_short_tracklet_is_insufficient() -> None:
    left = tracklet("1", "a", [(0, 0)])
    right = tracklet("2", "b", [(0, 0)])
    assert evaluate_candidate(left, right, config())["rejection_reason"] == "INSUFFICIENT_ALIGNED_OBSERVATIONS"


def test_invalid_spatial_is_insufficient() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)])
    left = Tracklet(**{**left.__dict__, "spatial": {}})
    right = tracklet("2", "b", [(0, 0), (0.1, 0)])
    assert evaluate_candidate(left, right, config())["rejection_reason"] == "INSUFFICIENT_ALIGNED_SPATIAL_OBSERVATIONS"


def test_missing_appearance_uses_explicit_geometry_only_cost() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)], vector=None)
    right = tracklet("2", "b", [(0.1, 0), (0.2, 0)], vector=None)
    candidate = evaluate_candidate(left, right, config())
    assert candidate["eligibility"] == "ELIGIBLE"
    assert candidate["appearance"]["status"] == "MISSING"
    assert candidate["cost"]["weights"] == {"geometry": 1.0, "appearance": 0.0}


def test_motion_inconsistency_rejected() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0), (0.2, 0)])
    right = tracklet("2", "b", [(0, 0), (1.0, 0), (0.1, 0)])
    candidate = evaluate_candidate(left, right, config())
    assert candidate["rejection_reason"] == "MOTION_CONSISTENCY_GATE_FAILED"


def test_same_camera_candidate_rejected() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)])
    right = tracklet("2", "a", [(0, 0), (0.1, 0)])
    assert evaluate_candidate(left, right, config())["rejection_reason"] == "SAME_CAMERA_SENSOR"


def test_incompatible_sessions_fail_closed() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)], session="one")
    right = tracklet("2", "b", [(0, 0), (0.1, 0)], session="two")
    with pytest.raises(AssociationError, match="scopes differ"):
        evaluate_candidate(left, right, config())


def test_rectangular_assignment_preserves_unmatched() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)])
    right1 = tracklet("2", "b", [(0, 0), (0.1, 0)])
    right2 = tracklet("3", "b", [(5, 0), (5.1, 0)])
    candidates = [evaluate_candidate(left, right1, config()), evaluate_candidate(left, right2, config())]
    assert solve_assignment([left, right1, right2], candidates, config()) == [(left.key, right1.key)]
    assert candidates[1]["decision"] == "UNMATCHED"


def test_ambiguity_margin_prevents_forced_match() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0), (0.2, 0)])
    right1 = tracklet("2", "b", [(0.1, 0), (0.2, 0), (0.3, 0)])
    right2 = tracklet("3", "b", [(0.11, 0), (0.21, 0), (0.31, 0)])
    candidates = [evaluate_candidate(left, right1, config()), evaluate_candidate(left, right2, config())]
    assert solve_assignment([left, right1, right2], candidates, config()) == []
    assert [candidate["decision"] for candidate in candidates] == ["AMBIGUOUS", "AMBIGUOUS"]


def test_assignment_is_deterministic() -> None:
    left = tracklet("1", "a", [(0, 0), (0.1, 0)])
    right = tracklet("2", "b", [(0, 0), (0.1, 0)])
    candidates1 = [evaluate_candidate(left, right, config())]
    candidates2 = copy.deepcopy(candidates1)
    assert solve_assignment([left, right], candidates1, config()) == solve_assignment([left, right], candidates2, config())


def test_empty_assignment_inputs_are_supported() -> None:
    with pytest.raises(AssociationError, match="exactly two"):
        solve_assignment([], [], config())


def test_transitive_same_camera_overlap_conflict_rejected() -> None:
    first = tracklet("1", "a", [(0, 0), (0.1, 0)])
    bridge = tracklet("2", "b", [(0, 0), (0.1, 0)])
    conflict = tracklet("3", "a", [(0, 0), (0.1, 0)])
    with pytest.raises(AssociationError, match="same-camera temporal conflict"):
        build_global_groups([first, bridge, conflict], [(first.key, bridge.key), (bridge.key, conflict.key)])


def test_mixed_appearance_revision_rejected() -> None:
    tracks, spatial, appearance, embeddings = join_inputs(2)
    appearance[1]["payload"]["model"]["source_revision"] = "other"
    with pytest.raises(AssociationError, match="model/preprocessing revisions are mixed"):
        build_tracklets(tracks, spatial, appearance, embeddings, config())


def test_mixed_calibration_revision_rejected() -> None:
    tracks, spatial, appearance, embeddings = join_inputs(2)
    spatial[1]["payload"]["constraint_ref"]["revision"] = "other"
    with pytest.raises(AssociationError, match="calibration/constraint revisions are mixed"):
        build_tracklets(tracks, spatial, appearance, embeddings, config())


def test_embedding_observation_reference_mismatch_rejected() -> None:
    tracks, spatial, appearance, embeddings = join_inputs()
    embeddings[0]["observation_ref"] = "wrong"
    with pytest.raises(AssociationError, match="does not match"):
        build_tracklets(tracks, spatial, appearance, embeddings, config())


def test_non_finite_spatial_position_rejected() -> None:
    tracks, spatial, appearance, embeddings = join_inputs()
    spatial[0]["payload"]["position"]["values"][0] = float("nan")
    with pytest.raises(AssociationError, match="non-finite"):
        build_tracklets(tracks, spatial, appearance, embeddings, config())
