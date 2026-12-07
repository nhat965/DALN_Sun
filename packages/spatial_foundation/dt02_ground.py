
"""Reproject an explicitly annotated Site03 sensor0 floor pixel."""

import json
import sys
from pathlib import Path

# The Windows portable Python does not include the repository in its search path.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from packages.calibration.camera_models import Polynomial8Model
from packages.calibration.geometry import RigidTransform
from packages.calibration.verification import world_ray_from_encoded_pixel
from packages.spatial_localization.geometry import PlaneConstraint, Ray3D, intersect_ray_plane


def ground(contract, camera_id, pixel):
    ray = world_ray_from_encoded_pixel(contract, camera_id, pixel)
    if ray["status"] != "VALID_RAY":
        raise ValueError("Pixel outside calibration domain.")
    plane = PlaneConstraint(
        normal=(0, 0, 1), offset=0, frame="dataset_world", unit="metre",
        constraint_id="site03-z0", revision="dt02-annotation",
        provenance={"kind": "PUBLISHER_LOCALIZATION_PLANE"}, verified=True,
        valid_region_xy=(-6, -3, 3, 10),
    )
    result = intersect_ray_plane(Ray3D(
        origin=ray["origin_world"], direction=ray["direction_world"], frame="dataset_world",
        unit="metre", provenance={"camera_id": camera_id, "sensor_index": 0},
    ), plane)
    if not result.valid or result.point is None:
        raise ValueError("Ray does not intersect the observed floor plane ahead of the camera.")
    x, y, _ = result.point
    if not (-6 <= x <= 3 and -3 <= y <= 10):
        raise ValueError("Intersection outside publisher bounds.")
    scene = contract["scene"]["payload"]
    index = scene["bcam-keys"].index(camera_id)
    pose = scene["bcam-transforms"][index]
    global_pose = scene["global-transformation"]
    optical_to_world = RigidTransform.from_quaternion_xyzw(
        "sensor0_optical", "scene", pose["rotation"], pose["translation"]
    ).then(RigidTransform.from_quaternion_xyzw(
        "scene", "dataset_world", global_pose["rotation"], global_pose["translation"]
    ))
    model = Polynomial8Model.from_publisher_json(contract["calibrations"][index]["payload"]["sensor0"])
    xy = (model.project(optical_to_world.inverse().transform_point([x, y, 0])) / (81 / 28)).tolist()
    return {"cameraId": camera_id, "world": [x, y, 0], "pixel": xy}


def main():
    payload = json.load(sys.stdin)
    try:
        value = ground(payload["contract"], payload["cameraId"], payload["pixel"])
    except ValueError:
        value = None
    print(json.dumps(value, allow_nan=False))


if __name__ == "__main__":
    main()
