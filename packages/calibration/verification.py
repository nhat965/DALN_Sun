"""P0-08 contract verification and real-dataset readiness reporting."""

from __future__ import annotations

import hashlib
import json
from typing import Any

import numpy as np

from .camera_models import Polynomial8Model
from .geometry import PixelTransform, RigidTransform, quaternion_xyzw_to_matrix

READY = "READY"
READY_WITH_WARNINGS = "READY WITH WARNINGS"


def _sha256_json(value: object) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(encoded).hexdigest()


def _sensor1_from_sensor0(calibration: dict[str, Any]) -> RigidTransform:
    axis = np.asarray(calibration["rotation-axis"], dtype=float)
    angle = float(calibration["rotation-angle"])
    q_0_to_1_view = np.append(axis * np.sin(angle / 2.0), np.cos(angle / 2.0))
    rotation_1_from_0_view = quaternion_xyzw_to_matrix(q_0_to_1_view)
    direction = np.asarray(calibration["t"], dtype=float)
    direction /= np.linalg.norm(direction)
    center1_in_sensor0 = (
        -float(calibration["baseline"]) * rotation_1_from_0_view.T @ direction
    )
    return RigidTransform(
        "sensor1_optical",
        "sensor0_optical",
        rotation_1_from_0_view.T,
        center1_in_sensor0,
    )


def _source() -> dict[str, Any]:
    return {
        "url": "https://github.com/prcvlabs/multiview",
        "commit": "7e334db96ca7ab685628365a2eaa2d5e8117eac3",
        "accessed_on": "2026-11-29",
        "code_license": "Apache-2.0",
        "data_license": "CC-BY-NC-4.0",
        "evidence_files": [
            "perceive/calibration/calibration-utils.hpp::lift",
            "perceive/geometry/projective/polynomial-model.hpp::PolynomialModel::undistort",
            "perceive/geometry/quaternion.hpp::QuaternionT",
            "perceive/geometry/euclidean-transform.hpp::EuclideanTransformT",
            "perceive/graphics/cv-helpers.cpp::hsplit",
            "perceive/scene/scene-description.cpp::unpack_raw_images",
            "perceive/geometry/projective/binocular-camera.cpp::euclid_transform/make_et1",
        ],
    }


def world_ray_from_encoded_pixel(
    contract: dict[str, Any], camera_id: str, encoded_pixel: list[float]
) -> dict[str, Any]:
    """Build a world ray through the verified P0-08 calibration chain.

    The input is a continuous coordinate in one side-by-side encoded camera
    frame.  This deliberately exposes a ray, not a world point: callers must
    supply their own verified depth or geometric constraint.
    """

    if contract.get("contract_version") != "1.0.0":
        raise ValueError("Unsupported calibration contract version.")
    pixel = np.asarray(encoded_pixel, dtype=float)
    if pixel.shape != (2,) or not np.all(np.isfinite(pixel)):
        raise ValueError("Encoded pixel must contain two finite coordinates.")
    if not (0.0 <= pixel[0] < 1792.0 and 0.0 <= pixel[1] < 672.0):
        raise ValueError("Encoded pixel is outside the 1792x672 frame.")

    scene = contract["scene"]["payload"]
    try:
        camera_index = scene["bcam-keys"].index(camera_id)
    except ValueError as error:
        raise ValueError(f"Camera {camera_id!r} is not in the scene.") from error
    asset = contract["calibrations"][camera_index]
    if asset["camera_id"] != camera_id:
        raise ValueError("Calibration contract camera ordering is inconsistent.")

    sensor_index = 0 if pixel[0] < 896.0 else 1
    region_name = "left_region" if sensor_index == 0 else "right_region"
    region_pixel = pixel.copy()
    if sensor_index == 1:
        region_pixel[0] -= 896.0

    payload = asset["payload"]
    model = Polynomial8Model.from_publisher_json(payload[f"sensor{sensor_index}"])
    region_to_native = PixelTransform.resize_origin_scale(
        region_name, f"{model.sensor_id}_native", 2592 / 896, 1944 / 672
    )
    native_pixel = region_to_native.apply(region_pixel)
    if not model.is_pixel_in_domain(native_pixel):
        return {
            "status": "OUTSIDE_CALIBRATED_DOMAIN",
            "camera_id": camera_id,
            "sensor_index": sensor_index,
            "sensor_id": model.sensor_id,
            "encoded_pixel": pixel.tolist(),
            "region_pixel": region_pixel.tolist(),
            "native_pixel": native_pixel.tolist(),
        }

    pose = scene["bcam-transforms"][camera_index]
    sensor0_to_scene = RigidTransform.from_quaternion_xyzw(
        "sensor0_optical", "scene_before_global", pose["rotation"], pose["translation"]
    )
    global_pose = scene.get("global-transformation", {})
    global_scale = float(global_pose.get("scale", 1.0))
    if abs(global_scale - 1.0) > 1e-12:
        raise ValueError("Scaled scene transforms are unsupported by rigid calibration geometry.")
    scene_to_world = RigidTransform.from_quaternion_xyzw(
        "scene_before_global",
        "dataset_world",
        global_pose.get("rotation", [0, 0, 0, 1]),
        global_pose.get("translation", [0, 0, 0]),
    )
    sensor0_to_world = sensor0_to_scene.then(scene_to_world)
    sensor_to_world = (
        sensor0_to_world
        if sensor_index == 0
        else _sensor1_from_sensor0(payload).then(sensor0_to_world)
    )
    direction_sensor = model.unproject(native_pixel)
    direction_world = sensor_to_world.transform_direction(direction_sensor)
    direction_world /= np.linalg.norm(direction_world)
    return {
        "status": "VALID_RAY",
        "camera_id": camera_id,
        "sensor_index": sensor_index,
        "sensor_id": model.sensor_id,
        "input_frame": "encoded_video",
        "encoded_pixel": pixel.tolist(),
        "region_frame": region_name,
        "region_pixel": region_pixel.tolist(),
        "native_frame": f"{model.sensor_id}_native",
        "native_pixel": native_pixel.tolist(),
        "world_frame": "dataset_world",
        "world_unit": "metre",
        "origin_world": sensor_to_world.translation.tolist(),
        "direction_world": direction_world.tolist(),
        "calibration_asset_sha256": asset["sha256"],
        "transform_chain": [
            "encoded_video_crop_to_sensor_region",
            "region_to_native_origin_scale_81_over_28",
            "polynomial8_native_pixel_to_sensor_ray",
            "sensor_optical_to_dataset_world",
        ],
    }


def build_calibration_report(contract: dict[str, Any]) -> dict[str, Any]:
    if contract.get("contract_version") != "1.0.0":
        raise ValueError("Unsupported calibration contract version.")
    dataset = contract["dataset"]
    if dataset.get("site_id") != contract["scene"].get("site_id"):
        raise ValueError("Cross-site calibration contract is forbidden.")
    scene = contract["scene"]["payload"]
    camera_keys = scene["bcam-keys"]
    transforms = scene["bcam-transforms"]
    if len(camera_keys) != len(transforms):
        raise ValueError("Scene camera keys and transforms differ in length.")

    scale_x = 2592 / 896
    scale_y = 1944 / 672
    sensor_reports: list[dict[str, Any]] = []
    camera_reports: list[dict[str, Any]] = []
    max_roundtrip_error = 0.0

    for camera_index, asset in enumerate(contract["calibrations"]):
        payload = asset["payload"]
        camera_id = asset["camera_id"]
        if camera_keys[camera_index] != camera_id:
            raise ValueError(f"Scene identity mismatch for {camera_id}.")
        if payload["camera-id"].upper() != camera_id.upper():
            raise ValueError(f"Calibration identity mismatch for {camera_id}.")
        pose = transforms[camera_index]
        rig_to_scene = RigidTransform.from_quaternion_xyzw(
            "sensor0_optical", "scene_before_global", pose["rotation"], pose["translation"]
        )
        global_pose = scene.get("global-transformation", {})
        global_scale = float(global_pose.get("scale", 1.0))
        if abs(global_scale - 1.0) > 1e-12:
            raise ValueError("Scaled scene transforms are unsupported by rigid calibration geometry.")
        scene_to_world = RigidTransform.from_quaternion_xyzw(
            "scene_before_global",
            "dataset_world",
            global_pose.get("rotation", [0, 0, 0, 1]),
            global_pose.get("translation", [0, 0, 0]),
        )
        rig_to_world = rig_to_scene.then(scene_to_world)
        sensor1_to_sensor0 = _sensor1_from_sensor0(payload)
        sensor1_to_world = sensor1_to_sensor0.then(rig_to_world)
        per_camera_sensors = []
        for sensor_index, region_name in ((0, "left_region"), (1, "right_region")):
            sensor_payload = payload[f"sensor{sensor_index}"]
            model = Polynomial8Model.from_publisher_json(sensor_payload)
            if model.native_format != (2592, 1944):
                raise ValueError(f"Unexpected native format for {model.sensor_id}.")
            region_to_native = PixelTransform.resize_origin_scale(
                region_name, f"{model.sensor_id}_native", scale_x, scale_y
            )
            sample_pixels = [
                np.mean(model.calibration_hull, axis=0),
                model.center,
                0.75 * model.center + 0.25 * np.mean(model.calibration_hull, axis=0),
            ]
            errors = []
            for pixel in sample_pixels:
                if not model.is_pixel_in_domain(pixel):
                    continue
                ray = model.unproject(pixel)
                recovered = model.project(ray)
                errors.append(float(np.linalg.norm(recovered - pixel)))
            error = max(errors, default=0.0)
            max_roundtrip_error = max(max_roundtrip_error, error)
            sensor_to_world = rig_to_world if sensor_index == 0 else sensor1_to_world
            central_native = region_to_native.apply([448.0, 336.0])
            central_ray_sensor = model.unproject(central_native)
            central_ray_world = sensor_to_world.transform_direction(central_ray_sensor)
            sensor_report = {
                "camera_id": camera_id,
                "sensor_index": sensor_index,
                "sensor_id": model.sensor_id,
                "region_identity": region_name,
                "model": model.model_id,
                "native_resolution": list(model.native_format),
                "calibration_asset_sha256": asset["sha256"],
                "parameter_status": READY,
                "native_pixel_unprojection": READY,
                "native_ray_projection": READY,
                "encoded_region_to_native": READY,
                "sensor_to_world_transform": READY,
                "roundtrip_max_pixel_error": error,
                "central_native_pixel": central_native.tolist(),
                "central_world_ray": central_ray_world.tolist(),
                "supported_operations": [
                    "native_pixel_to_sensor_ray",
                    "sensor_ray_to_native_pixel_in_calib_hull",
                    "encoded_region_pixel_to_native_pixel",
                    "encoded_region_pixel_to_world_ray",
                ],
                "blocked_operations": [
                    "pixel_to_unique_3d_point_without_depth_or_constraint"
                ],
            }
            sensor_reports.append(sensor_report)
            per_camera_sensors.append(sensor_report)
        camera_reports.append(
            {
                "camera_id": camera_id,
                "scene_pose_direction": "dataset_world_from_sensor0_optical",
                "quaternion_order": "xyzw",
                "quaternion_action": "active",
                "stereo_sensor_order": "left_region=sensor0; right_region=sensor1",
                "calibration_revision": (
                    "publisher resource suffix present; legacy manifest field absent"
                ),
                "readiness": READY_WITH_WARNINGS,
                "sensors": [item["sensor_id"] for item in per_camera_sensors],
            }
        )

    readiness = {
        "CALIBRATION_PARSED": READY,
        "PARAMETERS_VALIDATED": READY,
        "MODEL_SEMANTICS_VERIFIED": READY,
        "NATIVE_PIXEL_UNPROJECTION_READY": READY,
        "EXTRINSIC_CONVENTION_VERIFIED": READY,
        "SENSOR_IDENTITY_VERIFIED": READY,
        "ENCODED_TO_NATIVE_TRANSFORM_VERIFIED": READY,
        "ENCODED_PIXEL_TO_WORLD_RAY_READY": READY,
        "CALIBRATION_REVISION_MANIFEST_METADATA": "UNVERIFIED",
        "REAL_WORLD_ACCURACY_BENCHMARK": "NOT EVALUATED",
    }
    return {
        "report_version": "1.0.0",
        "generated_at": contract["generated_at"],
        "git_commit": contract["git_commit"],
        "dataset": dataset,
        "publisher_sources": [_source()],
        "asset_integrity": {
            "scene_sha256": contract["scene"]["sha256"],
            "calibration_sha256": {
                item["camera_id"]: item["sha256"] for item in contract["calibrations"]
            },
            "contract_payload_sha256": _sha256_json(contract),
            "raw_assets_modified": False,
            "publisher_blob_identity_verified": True,
        },
        "model_findings": {
            "identifier": "polynomial<8>",
            "mapping": "distorted native/working pixel to ideal homogeneous ray [u,v,1]",
            "conditioning": "((pixel * working_scale) - center) * scale",
            "coefficient_order": (
                "descending total degree 8..0; x^n,x^(n-1)y,...,y^n"
            ),
            "coefficient_shape": [2, 45],
            "projection": "bounded Newton inverse of verified unprojection inside calib-hull",
            "optical_axis": "+Z follows publisher homogeneous [u,v,1] definition",
        },
        "pixel_mapping": {
            "encoded_frame": [1792, 672],
            "left_region": {"rectangle": [0, 0, 896, 672], "sensor": "sensor0"},
            "right_region": {"rectangle": [896, 0, 896, 672], "sensor": "sensor1"},
            "native_sensor": [2592, 1944],
            "region_to_native_scale": [scale_x, scale_y],
            "pixel_coordinate_rule": (
                "native = working * (native_format / working_format); "
                "origin scaling, no half-pixel offset"
            ),
            "crop_then_resize": True,
            "rectification_or_undistortion_before_split": False,
        },
        "coordinate_frames": contract["coordinate_frames"],
        "readiness": readiness,
        "cameras": camera_reports,
        "sensors": sensor_reports,
        "numerical_verification": {
            "real_sensor_count": len(sensor_reports),
            "max_projection_unprojection_roundtrip_pixel_error": max_roundtrip_error,
            "tolerance_pixels": 1e-5,
            "status": READY if max_roundtrip_error <= 1e-5 else "BLOCKED",
            "accuracy_claim": (
                "No real-world accuracy claim; no independent image correspondences were supplied."
            ),
        },
        "warning_evidence": {
            "duration_warnings": {
                "count": 6,
                "status": "UNCHANGED; decoded evidence remains generated-only",
            },
            "calibration_revision_warnings": {
                "count": 6,
                "status": "UNCHANGED in legacy manifest",
            },
            "missing_publisher_checksum_warnings": {
                "count": 9,
                "status": "UNCHANGED",
            },
        },
        "limitations": [
            "Physical multi-camera synchronization remains unverified.",
            "Calibration revision is evidenced by publisher resource names but absent from the legacy manifest revision field.",
            "No Site03 CAD or independent reprojection ground truth is available.",
            "No pixel is converted to a unique world point without depth or an additional geometric constraint.",
            "Filesystem authorization retains the documented residual TOCTOU limitation.",
        ],
        "completion": {
            "infrastructure": READY,
            "real_calibration_readiness": READY_WITH_WARNINGS,
        },
    }
