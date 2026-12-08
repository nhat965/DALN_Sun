"""Export verified fixed-pose Site03 image inputs without touching the source videos."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
from time import perf_counter

import cv2
import numpy as np


FRAMES = (45, 89, 400)


def rectify_mapping(model, recovery):
    view = recovery.VIEW
    height, width = view["height"], view["width"]
    y, x = np.indices((height, width), dtype=np.float64)
    target = np.stack(((x - view["cx"]) / view["fx"], (y - view["cy"]) / view["fy"]))
    bias, du, dv = recovery.polynomial(model, np.zeros((1, 1)), np.zeros((1, 1)), True)
    affine = np.linalg.inv(np.column_stack((du[:, 0, 0], dv[:, 0, 0])))
    x, y = np.einsum("ij,jyx->iyx", affine, target - bias)
    for _ in range(7):
        values, dx, dy = recovery.polynomial(model, x, y, True)
        error = target - values
        det = dx[0] * dy[1] - dx[1] * dy[0]
        det = np.where(np.abs(det) < 1e-9, np.inf, det)
        x += np.clip((dy[1] * error[0] - dy[0] * error[1]) / det, -.2, .2)
        y += np.clip((dx[0] * error[1] - dx[1] * error[0]) / det, -.2, .2)
    radial_residual = recovery.polynomial(model, x, y) - target
    residual = np.hypot(radial_residual[0] * view["fx"], radial_residual[1] * view["fy"])
    u = ((x / model.scale + model.center[0]) / recovery.SCALE).astype(np.float32)
    v = ((y / model.scale + model.center[1]) / recovery.SCALE).astype(np.float32)
    hull = np.zeros((recovery.HEIGHT, recovery.WIDTH), np.uint8)
    vertices = np.rint(model.calibration_hull / recovery.SCALE * 16).astype(np.int32)
    cv2.fillPoly(hull, [vertices], 255, shift=4)
    domain = cv2.remap(hull, u, v, cv2.INTER_NEAREST) > 0
    valid = (residual < .05) & domain & (u >= 0) & (u < recovery.WIDTH-1) & (v >= 0) & (v < recovery.HEIGHT-1)
    if not np.any(valid):
        raise ValueError("Rectification has no valid support")
    return u, v, valid, float(np.max(residual[valid]))


def write_png(path, image):
    success, encoded = cv2.imencode(".png", image)
    if not success:
        raise ValueError("Could not encode PNG")
    path.write_bytes(encoded.tobytes())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("repo", type=Path)
    parser.add_argument("recovery_bundle", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--sensor1", action="store_true")
    args = parser.parse_args()
    sys.path.insert(0, str(args.repo))
    from packages.calibration.camera_models import Polynomial8Model
    from packages.calibration.verification import _sensor1_from_sensor0
    from packages.spatial_foundation import recovery_camera as recovery

    cv2.setNumThreads(2)
    pin_path = args.recovery_bundle / "SHA256SUMS.txt"
    pins = dict((name, digest) for digest, name in (line.split("  ", 1) for line in pin_path.read_text(encoding="utf-8-sig").splitlines()))
    contract_name = "geometry/site03-calibration-contract.json"
    contract_bytes = (args.recovery_bundle / contract_name).read_bytes()
    contract_sha = sha256(contract_bytes).hexdigest()
    if pins[contract_name] != contract_sha:
        raise ValueError("Recovery calibration pin mismatch")
    contract = json.loads(contract_bytes)
    source_manifest = json.loads((args.repo/"datasets/manifests/perceive-site03-scenario007.json").read_bytes())
    cameras = [asset["id"] for asset in source_manifest["cameras"]]
    scene = contract["scene"]["payload"]
    if source_manifest["site_id"] != "site03" or source_manifest["session_id"] != "007_site03_sparse_tracks" or set(cameras) != set(scene["bcam-keys"]):
        raise ValueError("Wrong dataset/site or calibration camera scope")
    if set(FRAMES) - set(range(source_manifest["timebase"]["expected_frames"])):
        raise ValueError("Frame selection outside scope")
    args.output.mkdir(parents=True, exist_ok=True)
    views = []
    start = perf_counter()
    camera_parameters = recovery.VIEW
    k = [[camera_parameters["fx"], 0, camera_parameters["cx"]],
         [0, camera_parameters["fy"], camera_parameters["cy"]],
         [0, 0, 1]]
    for camera_id in cameras:
        camera = recovery.Camera(contract, camera_id)
        calibration = contract["calibrations"][scene["bcam-keys"].index(camera_id)]["payload"]
        for sensor in range(2 if args.sensor1 else 1):
            identifier = f"{camera_id}-sensor{sensor}"
            pose = camera.pose if sensor == 0 else _sensor1_from_sensor0(calibration).then(camera.pose)
            model = camera.model if sensor == 0 else Polynomial8Model.from_publisher_json(calibration["sensor1"])
            c2w = np.eye(4)
            c2w[:3, :3], c2w[:3, 3] = pose.rotation, pose.translation
            w2c = np.linalg.inv(c2w)
            if not np.allclose(c2w @ w2c, np.eye(4), atol=1e-10) or not np.isclose(np.linalg.det(pose.rotation), 1, atol=1e-10):
                raise ValueError("Invalid rigid optical pose")
            u, v, support, residual = rectify_mapping(model, recovery)
            map_name = identifier + "-rectified-to-native.npz"
            np.savez_compressed(args.output / map_name, native_u=u, native_v=v, valid=support)
            calibrated_mask = identifier + "-calibration-mask.png"
            stable_mask = identifier + "-temporal-stable-mask.png"
            background = identifier + "-median-of-three.png"
            write_png(args.output / calibrated_mask, support.astype(np.uint8) * 255)
            images = []
            for frame in FRAMES:
                stub = f"{identifier}-f{frame:06}"
                source = "camera/camera-frames/" + stub + ".png"
                original = (args.recovery_bundle / source).read_bytes()
                source_digest = sha256(original).hexdigest()
                if pins[source] != source_digest:
                    raise ValueError("Source PNG differs from Recovery pin")
                photo = cv2.imdecode(np.frombuffer(original, np.uint8), cv2.IMREAD_COLOR)
                if photo.shape != (recovery.HEIGHT, recovery.WIDTH, 3):
                    raise ValueError("Source ROI mismatch")
                rect = cv2.remap(photo, u, v, cv2.INTER_LINEAR)
                rect[~support] = 0
                native_name, rectified_name = stub + "-native.png", stub + "-rectified.png"
                (args.output / native_name).write_bytes(original)
                write_png(args.output / rectified_name, rect)
                if frame == FRAMES[0]:
                    existing, _ = recovery.rectify(photo, model)
                    if not np.array_equal(rect, existing):
                        raise ValueError("Pixel mapping disagrees with validated Recovery adapter")
                images.append(rect)
                views.append({
                    "cameraId": camera_id, "sensorId": f"sensor{sensor}", "frame": frame, "pts": frame * 1024,
                    "provenance": "real", "rectifiedProvenance": "reconstructed",
                    "originalRef": source, "nativeImage": native_name, "nativeSHA256": source_digest,
                    "rectifiedImage": rectified_name, "rectifiedSHA256": sha256((args.output / rectified_name).read_bytes()).hexdigest(),
                    "calibrationMask": calibrated_mask, "temporalStableMask": stable_mask, "medianImage": background,
                    "pixelMap": map_name, "rectifiedK": k, "cameraToWorld": c2w.tolist(), "worldToCamera": w2c.tolist(),
                    "validPixels": int(support.sum()), "maxInversionResidualPx": residual,
                })
            stack = np.stack(images)
            spread = np.max(np.ptp(stack.astype(np.int16), axis=0), axis=2)
            stable = support & (spread <= 24)
            stable = cv2.erode(stable.astype(np.uint8), np.ones((3, 3), np.uint8))
            write_png(args.output / stable_mask, stable * 255)
            write_png(args.output / background, np.median(stack, axis=0).astype(np.uint8))
    package = {
        "schemaVersion": 1, "siteId": "site03", "sceneId": "site03_scene03", "sessionId": "007_site03_sparse_tracks",
        "coordinateFrame": "dataset_world", "unit": "metre", "calibrationSHA256": contract_sha,
        "rectifiedWidthHeight": [camera_parameters["width"], camera_parameters["height"]],
        "sensorWidthHeight": [recovery.WIDTH, recovery.HEIGHT], "timebase": [1, 15360],
        "axes": "OpenCV optical +x image right, +y image down, +z forward; dataset_world +z up",
        "temporalMaskMethod": "Maximum per-channel range <= 24 across independent frame 45/89/400 views, calibrated support, 3x3 erosion",
        "temporalMaskLimit": "Three images of one fixed sensor share a viewpoint; static or equal-intensity foreground may remain. Original pixels are preserved.",
        "runtimeSeconds": perf_counter() - start, "views": views,
    }
    (args.output / "manifest.json").write_text(json.dumps(package, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"Verified and rectified {len(views)} native images in {package['runtimeSeconds']:.2f} s.")

if __name__ == "__main__":
    main()
