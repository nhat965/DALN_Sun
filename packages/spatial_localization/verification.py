"""P0-09 Site03 floor-constraint and spatial-evidence verification."""

from __future__ import annotations

from typing import Any

from packages.calibration.verification import world_ray_from_encoded_pixel

from .geometry import PlaneConstraint, Ray3D, intersect_ray_plane


def _publisher_evidence() -> list[dict[str, Any]]:
    revision = "7e334db96ca7ab685628365a2eaa2d5e8117eac3"
    root = f"https://github.com/prcvlabs/multiview/blob/{revision}/"
    return [
        {
            "classification": "publisher_source_code",
            "url": root + "multiview/multiview_cpp/src/perceive/cost-functions/floor-histogram.hpp",
            "symbols": ["FloorHistogram::Params::hist_sz", "project_to_histogram_f", "unproject_hist_xyz"],
            "finding": "hist_sz is metres; histogram XY maps to world XY and unproject_hist_xyz sets z=0",
        },
        {
            "classification": "publisher_scene_asset",
            "path": "calibration/scenes/site03_scene03.json",
            "finding": "hist-aabb=[-6,-3,3,10], identity global transform, empty known-planes, no CAD key",
        },
        {
            "classification": "publisher_annotation_asset",
            "path": "testcases/007_site03_sparse_tracks/ground-truth.json",
            "finding": "track grid top-left=[-6,-3], hist-sz=0.1, width=90, height=130; no per-camera image coordinates",
        },
    ]


def build_spatial_report(contract: dict[str, Any]) -> dict[str, Any]:
    if contract.get("contract_version") != "1.0.0":
        raise ValueError("Unsupported spatial contract version.")
    calibration = contract["calibration"]
    payload = contract["constraint"]
    if calibration["dataset"]["site_id"] != "site03":
        raise ValueError("P0-09 real evidence is restricted to Site03.")
    if payload["site_id"] != calibration["dataset"]["site_id"]:
        raise ValueError("Cross-site spatial constraint is forbidden.")
    plane = PlaneConstraint(
        normal=payload["normal"], offset=payload["offset"], frame=payload["frame"],
        unit=payload["unit"], constraint_id=payload["constraint_id"],
        revision=payload["revision"], provenance=payload["provenance"],
        verified=payload["verified"], valid_region_xy=tuple(payload["valid_region_xy"]),
    )

    samples: list[dict[str, Any]] = []
    domain_rejection_samples: list[dict[str, Any]] = []
    for camera_id in calibration["scene"]["payload"]["bcam-keys"]:
        for encoded_pixel in ([448.0, 336.0], [1344.0, 336.0]):
            ray_record = world_ray_from_encoded_pixel(calibration, camera_id, encoded_pixel)
            if ray_record["status"] != "VALID_RAY":
                samples.append({**ray_record, "intersection": {"status": ray_record["status"], "valid": False}})
                continue
            result = intersect_ray_plane(
                Ray3D(ray_record["origin_world"], ray_record["direction_world"],
                      ray_record["world_frame"], ray_record["world_unit"],
                      {"calibration_asset_sha256": ray_record["calibration_asset_sha256"]}),
                plane,
            )
            samples.append({**ray_record, "intersection": result.to_dict()})
        for encoded_corner in ([0.0, 0.0], [896.0, 0.0]):
            domain_rejection_samples.append(
                world_ray_from_encoded_pixel(calibration, camera_id, encoded_corner)
            )

    valid = sum(item["intersection"]["status"] == "VALID_INTERSECTION" for item in samples)
    statuses: dict[str, int] = {}
    for item in samples:
        status = item["intersection"]["status"]
        statuses[status] = statuses.get(status, 0) + 1
    return {
        "report_version": "1.0.0", "generated_at": contract["generated_at"],
        "git_commit": calibration["git_commit"], "dataset": calibration["dataset"],
        "constraint": payload,
        "semantic_classification": {
            "physical_floor": "NOT VERIFIED",
            "publisher_localization_plane": "VERIFIED",
            "histogram_grid_plane": "VERIFIED; coincident with publisher localization plane",
            "ground_truth_track_positions": "GRID-INDEXED WORLD XY; no per-camera pixel linkage",
            "visualization_plane": "NOT USED AS AN ACCURACY ORACLE",
        },
        "publisher_evidence": _publisher_evidence(), "samples": samples,
        "domain_rejection_samples": domain_rejection_samples,
        "coverage": {"camera_count": 6, "sensor_count": len(samples),
                     "valid_intersections": valid, "invalid_intersections": len(samples) - valid,
                     "statuses": statuses},
        "independent_spatial_evidence": {
            "status": "NOT AVAILABLE", "sample_count": 0,
            "metric": "PHYSICAL_LOCALIZATION_ACCURACY", "result": "NOT EVALUATED",
            "reason": "Scenario 007 supplies anonymous floor-grid tracks but no matched per-camera pixels, surveyed landmarks, or independent pixel-to-world correspondences.",
            "data_needed": "Site03 correspondences linking calibrated image pixels to independently surveyed world/floor points, with units and measurement uncertainty.",
        },
        "readiness": {
            "GENERIC_RAY_PLANE_INTERSECTION": "READY", "EXPLICIT_CONSTRAINT_REQUIRED": "READY",
            "P0_08_PIXEL_TO_WORLD_RAY_REUSED": "READY",
            "OUTSIDE_CALIBRATED_DOMAIN_REJECTION": "READY" if all(item["status"] == "OUTSIDE_CALIBRATED_DOMAIN" for item in domain_rejection_samples) else "BLOCKED",
            "SITE03_PUBLISHER_LOCALIZATION_PLANE": "READY",
            "SITE03_SENSOR_CENTER_TO_PLANE_COVERAGE": "READY" if valid == len(samples) else "READY WITH WARNINGS",
            "PHYSICAL_FLOOR_ACCURACY": "NOT EVALUATED",
        },
        "limitations": [
            "The z=0 constraint is publisher computational semantics, not an independently surveyed physical floor.",
            "Sensor-center samples test executable coverage, not physical localization accuracy.",
            "Grid tracks cannot serve as a pixel-to-world oracle because scenario 007 has no per-camera boxes or image correspondences.",
            "Intersections outside hist-aabb are rejected as outside the declared valid region.",
        ],
        "completion": {"infrastructure": "READY",
                       "real_constraint_chain": "READY" if valid == len(samples) else "READY WITH WARNINGS",
                       "physical_accuracy": "NOT EVALUATED"},
    }
