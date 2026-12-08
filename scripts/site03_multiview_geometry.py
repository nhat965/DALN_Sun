"""Inspect fixed-camera learned depths against Site03 calibration and independent marks."""
import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path
import sys

import cv2
import numpy as np

SCOPE = {"siteId": "site03", "sceneId": "site03_scene03", "sessionId": "007_site03_sparse_tracks",
         "coordinateFrame": "dataset_world", "unit": "metre"}
PAIR = ("C0001055_v4", "C0001056_v2")
CLOUD_STEPS = 3


def read(path):
    return json.loads(path.read_bytes())


def report(path, row):
    path.write_text(json.dumps(row, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def load_image(path):
    image = cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_UNCHANGED)
    if image is None:
        raise ValueError(f"Unreadable image: {path.name}")
    return image


def png(path, image):
    success, encoded = cv2.imencode(".png", image)
    if not success:
        raise ValueError(f"Could not encode {path.name}")
    path.write_bytes(encoded.tobytes())


def describe(values):
    values = np.asarray(values, float)
    values = values[np.isfinite(values)]
    if not len(values):
        return {"n": 0}
    return {"n": int(len(values)), "median": float(np.median(values)), "p95": float(np.percentile(values, 95))}


def to_world(model_uv, depth_z, k, w2c):
    if model_uv.ndim != 2 or model_uv.shape[1] != 2:
        raise ValueError("Expected an N by 2 array of model pixels")
    rays = (np.linalg.inv(k) @ np.column_stack((model_uv, np.ones(len(model_uv)))).T).T
    camera = rays * (depth_z / rays[:, 2])[:, None]
    return (camera - w2c[:3, 3]) @ w2c[:3, :3]


def to_image(points, k, w2c):
    camera = points @ w2c[:3, :3].T + w2c[:3, 3]
    pixels = camera @ k.T
    uv = np.divide(pixels[:, :2], camera[:, 2:3], out=np.full_like(camera[:, :2], np.nan), where=camera[:, 2:3] > 0)
    return uv, camera[:, 2]


def matrix_map(points, transform):
    out = np.column_stack((points, np.ones(len(points)))) @ transform.T
    return out[:, :2] / out[:, 2:3]


def candidate_plane(points, seed, vertical=False):
    if len(points) < 30:
        return None
    rng = np.random.default_rng(seed)
    if len(points) > 2500:
        points = points[rng.choice(len(points), 2500, replace=False)]
    choices = np.array([rng.choice(len(points), 3, replace=False) for _ in range(190)])
    triples = points[choices]
    normals = np.cross(triples[:, 1] - triples[:, 0], triples[:, 2] - triples[:, 0])
    lens = np.linalg.norm(normals, axis=1)
    normals /= np.maximum(lens[:, None], 1e-9)
    modes = np.abs(normals[:, 2]) < .24 if vertical else np.abs(normals[:, 2]) > .93
    eligible = (lens > 1e-4) & modes
    if not np.any(eligible):
        return None
    normals, centers = normals[eligible], triples[eligible, 0]
    offsets = (normals * centers).sum(axis=1)
    residuals = np.abs(points @ normals.T - offsets)
    inside = residuals < (.13 if vertical else .10)
    score = inside.sum(axis=0)
    best = np.argmax(score)
    support = points[inside[:, best]]
    if len(support) < 20:
        return None
    center = np.mean(support, axis=0)
    _, _, basis = np.linalg.svd(support - center, full_matrices=False)
    normal = basis[-1]
    if normal[2] < 0:
        normal = -normal
    offset = float(normal @ center)
    return {"normal": normal.tolist(), "offsetMetres": offset, "centroid": center.tolist(),
            "inliers": len(support), "sample": len(points), "supportFraction": float(len(support)/len(points)),
            "inlierAbsDistanceMetres": describe(np.abs(support @ normal - offset))}


def voxel_downsample(points, colours, size=.075):
    cells = np.floor(points / size).astype(np.int32)
    _, unique = np.unique(cells, axis=0, return_index=True)
    return points[unique], colours[unique]


def deliver_ply(path, points, colours):
    dtype = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("red", "u1"), ("green", "u1"), ("blue", "u1")])
    array = np.empty(len(points), dtype=dtype)
    for i, key in enumerate(("x", "y", "z")):
        array[key] = points[:, i]
    for i, key in enumerate(("red", "green", "blue")):
        array[key] = colours[:, 2-i]
    header = (f"ply\nformat binary_little_endian 1.0\ncomment Site03 dataset_world metre diagnostic\n"
              f"element vertex {len(points)}\nproperty float x\nproperty float y\nproperty float z\n"
              "property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n")
    with path.open("wb") as file:
        file.write(header.encode("ascii"))
        file.write(array.tobytes())


def render_top(path, baseline, points, colours):
    scale = 55
    image = np.full((770, 560, 3), (25, 32, 43), np.uint8)

    def grid(xy):
        return np.rint((np.asarray(xy) - [-6, 10]) * [scale, -scale] + [35, 35]).astype(np.int32)

    for x in range(-6, 4):
        cv2.line(image, tuple(grid([x, -3])), tuple(grid([x, 10])), (45, 55, 68), 1)
    for y in range(-3, 11):
        cv2.line(image, tuple(grid([-6, y])), tuple(grid([3, y])), (45, 55, 68), 1)
    for obj in baseline["objects"]:
        xy = np.asarray(obj.get("coordinates") or [])
        if len(xy) >= 3:
            cv2.polylines(image, [grid(xy)], True, (160, 150, 110), 1)
    for point, colour in zip(grid(points[:, :2]), colours, strict=True):
        cv2.circle(image, tuple(point), 1, tuple(map(int, colour)), -1)
    cv2.putText(image, "Site03 | dataset_world XY (m) | 1 m grid", (12, 20), cv2.FONT_HERSHEY_SIMPLEX, .5, (230, 236, 243), 1)
    png(path, image)


def run_view(row, artifact, inputs, patch, native_hull):
    with np.load(artifact, allow_pickle=False) as source:
        depth = source["depth_z"].astype(np.float32)
        confidence = source["confidence"].astype(np.float32)
        k = source["intrinsics"].astype(float)
        w2c = source["world_to_camera"].astype(float)
        rect_to_model = source["rectified_to_model"].astype(float)
    if depth.ndim != 2 or confidence.shape not in (depth.shape, (0,)):
        raise ValueError(f"Output depth/confidence shape mismatch in {artifact.name}")
    if k.shape != (3, 3) or rect_to_model.shape != (3, 3) or w2c.shape != (4, 4):
        raise ValueError(f"Invalid camera transform dimensions in {artifact.name}")
    expected = np.asarray(row["worldToCamera"])
    pose_difference = float(np.max(np.abs(w2c - expected)))
    if pose_difference > 1e-5 or not np.allclose(rect_to_model @ row["rectifiedK"], k, atol=.002):
        raise ValueError(f"Model grid or effective input scale unverified in {artifact.name}")
    ys, xs = np.mgrid[:depth.shape[0]:CLOUD_STEPS, :depth.shape[1]:CLOUD_STEPS]
    model_uv = np.column_stack((xs.ravel(), ys.ravel()))
    rect_uv = matrix_map(model_uv, np.linalg.inv(rect_to_model))
    valid_u, valid_v = np.rint(rect_uv).astype(int).T
    image = load_image(inputs / row["rectifiedImage"])
    height, width = image.shape[:2]
    inside = (valid_u >= 0) & (valid_u < width) & (valid_v >= 0) & (valid_v < height)
    valid_u = np.clip(valid_u, 0, width - 1)
    valid_v = np.clip(valid_v, 0, height - 1)
    rect_pixels = (valid_v, valid_u)
    static = load_image(inputs / row["temporalStableMask"])[rect_pixels] > 0
    calib = load_image(inputs / row["calibrationMask"])[rect_pixels] > 0
    with np.load(inputs / row["pixelMap"], allow_pickle=False) as mapping:
        native_points = np.column_stack((mapping["native_u"][rect_pixels], mapping["native_v"][rect_pixels]))
    exact_hull = np.fromiter((cv2.pointPolygonTest(native_hull, tuple(map(float, point)), False) >= 0
                              for point in native_points), dtype=bool, count=len(native_points))
    z = depth[ys, xs].ravel()
    valid = inside & static & calib & exact_hull & np.isfinite(z) & (z >= .5) & (z <= 12)
    cutoff = None
    if confidence.size:
        sampled_conf = confidence[ys, xs].ravel()
        valid &= np.isfinite(sampled_conf)
        if np.any(valid):
            cutoff = float(np.percentile(sampled_conf[valid], 32))
            valid &= sampled_conf >= cutoff
    points = to_world(model_uv[valid], z[valid], k, w2c)
    bounds = np.all((points >= [-6, -3, -1]) & (points <= [3, 10, 4.5]), axis=1)
    colours = image[valid_v, valid_u][valid][bounds]
    native_xy = native_points[valid][bounds]
    points = points[bounds]
    floor_selection = np.zeros(len(points), dtype=bool)
    if patch and len(points):
        floor_polygon = np.asarray(patch["imagePolygon"], np.float32)
        floor_selection = np.array([cv2.pointPolygonTest(floor_polygon, tuple(map(float, point)), False) >= 0 for point in native_xy])
    stats = {
        "camera": row["cameraId"], "frame": row["frame"], "modelWidthHeight": [depth.shape[1], depth.shape[0]],
        "artifactSHA256": hashlib.sha256(artifact.read_bytes()).hexdigest(),
        "inputPoseMaxAbsDifference": pose_difference, "staticCalibrationConfidencePoints": int(valid.sum()),
        "pointsInWorkingBounds": len(points), "confidenceQuantileCutoff": cutoff,
        "sampledRasterValidOutsideExactHull": int(np.count_nonzero(inside & calib & ~exact_hull)),
        "visibleFloorPatchPoints": int(np.sum(floor_selection)), "visibleFloorPatchAbsPublisherPlaneDifferenceMetres": describe(np.abs(points[floor_selection, 2])),
    }
    return {"stats": stats, "points": points, "colours": colours, "floor": points[floor_selection],
            "depth": depth, "confidence": confidence, "k": k, "w2c": w2c, "rect_to_model": rect_to_model}


def model_landmark(source, target, view, cameras, recovery, input_row):
    source_camera = cameras[source["camera"]]
    ray = source_camera.model.unproject(np.array(source["pixel"]) * recovery.SCALE)
    rect = np.asarray(input_row["rectifiedK"]) @ ray
    xy, = matrix_map((rect[:2] / rect[2])[None], view["rect_to_model"])
    u, v = np.rint(xy).astype(int)
    h, w = view["depth"].shape
    status = {"nativeSource": source, "nativeTarget": target, "modelSourcePixel": xy.tolist()}
    if not (2 <= u < w-2 and 2 <= v < h-2):
        return {**status, "status": "OUTSIDE_MODEL_CROP"}
    depths = view["depth"][v-2:v+3, u-2:u+3]
    depths = depths[np.isfinite(depths) & (depths > 0)]
    if len(depths) < 13:
        return {**status, "status": "MISSING_VALID_DEPTH"}
    z = float(np.median(depths))
    point, = to_world(xy[None], np.array([z]), view["k"], view["w2c"])
    candidate, _ = cameras[target["camera"]].project(point)
    ground = source_camera.ground(*source["pixel"])
    old, _ = cameras[target["camera"]].project(ground) if ground else (None, None)
    return {**status, "status": "CROSS_RIG_REPROJECTED" if candidate else "OUTSIDE_TARGET",
            "depthZMetres": z, "sourceDepthIQRMetres": float(np.percentile(depths, 75)-np.percentile(depths, 25)),
            "candidateWorld": point.tolist(), "candidateNativeTarget": candidate, "baselineZ0NativeTarget": old,
            "candidateResidualPx": float(np.linalg.norm(np.asarray(candidate)-target["pixel"])) if candidate else None,
            "baselineZ0ResidualPx": float(np.linalg.norm(np.asarray(old)-target["pixel"])) if old else None,
            "note": "Static object annotations may use frame 400; learned depth came from frame 45. Reference is image-space, not survey."}


def native_overlay(path, row, inputs, points, colours, marks):
    image = load_image(inputs / row["nativeImage"])
    k, w2c = np.asarray(row["rectifiedK"]), np.asarray(row["worldToCamera"])
    projected, z = to_image(points, k, w2c)
    finite = np.all(np.isfinite(projected), axis=1)
    valid_indices = np.flatnonzero(finite)
    uv = np.rint(projected[finite]).astype(int)
    with np.load(inputs / row["pixelMap"], allow_pickle=False) as mapping:
        height, width = mapping["valid"].shape
        inside = (uv[:, 0] >= 0) & (uv[:, 0] < width) & (uv[:, 1] >= 0) & (uv[:, 1] < height)
        valid_indices, uv = valid_indices[inside], uv[inside]
        native = np.column_stack((mapping["native_u"][uv[:, 1], uv[:, 0]], mapping["native_v"][uv[:, 1], uv[:, 0]]))
        keep = mapping["valid"][uv[:, 1], uv[:, 0]]
    layer = np.zeros_like(image)
    support = np.zeros(image.shape[:2], np.uint8)
    order = np.argsort(z[valid_indices])[::-1]
    count = 0
    for i in order:
        if keep[i]:
            where = tuple(np.rint(native[i]).astype(int))
            point = points[valid_indices[i]]
            color = (90, 220, 130) if abs(point[2]) < .2 else (245, 155, 60)
            cv2.circle(layer, where, 2, color, -1)
            cv2.circle(support, where, 2, 255, -1)
            count += 1
    image[support != 0] = cv2.addWeighted(image, .48, layer, .52, 0)[support != 0]
    for mark in marks:
        for key, color in (("candidateNativeTarget", (230,75,220)), ("baselineZ0NativeTarget", (245,210,80))):
            value = mark.get(key)
            if value is not None:
                cv2.drawMarker(image, tuple(np.rint(value).astype(int)), color, cv2.MARKER_CROSS, 15, 2)
        cv2.circle(image, tuple(mark["nativeTarget"]["pixel"]), 6, (70, 220, 255), 2)
    cv2.rectangle(image, (0,0), (895,27), (28,37,50), -1)
    cv2.putText(image, "Depth reprojection | green near z=0, blue above/below | magenta predicted / amber pick",
                (7,18), cv2.FONT_HERSHEY_SIMPLEX, .46, (244,246,248), 1)
    png(path, image)
    return count


def main():
    parser = argparse.ArgumentParser()
    for key in ("repo", "inputs", "depths", "recovery", "foundation", "out"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    sys.path.insert(0, str(args.repo))
    from packages.spatial_foundation import recovery_camera as recovery

    cv2.setNumThreads(2)
    args.out.mkdir(parents=True, exist_ok=True)
    meta = read(args.inputs / "manifest.json")
    if any(meta[key] != SCOPE[key] for key in ("siteId", "sceneId", "sessionId","coordinateFrame","unit")):
        raise ValueError("Input does not match Site03 scope")
    lookup = {(row["cameraId"], row["sensorId"], row["frame"]): row for row in meta["views"]}
    geometry = args.recovery / "geometry"
    contract_file = geometry / "site03-calibration-contract.json"
    if hashlib.sha256(contract_file.read_bytes()).hexdigest() != meta["calibrationSHA256"]:
        raise ValueError("Input calibration pin mismatch")
    contract = read(contract_file)
    baseline = read(geometry / "spatial-model.json")
    cameras = {cam: recovery.Camera(contract, cam) for cam, sensor, frame in lookup if sensor == "sensor0" and frame == 45}
    patches = {row["camera"]: row for row in read(args.foundation/"geometry/candidate-geometry.json")["candidateFloorPatches"]}
    ran = {}
    for row in lookup.values():
        if row["sensorId"] != "sensor0" or row["frame"] != 45:
            continue
        name = f"{row['cameraId']}-sensor0-f000045.npz"
        path = args.depths / name
        if path.is_file():
            camera = cameras[row["cameraId"]]
            native_hull = (camera.model.calibration_hull / recovery.SCALE).astype(np.float32)
            ran[row["cameraId"]] = run_view(row, path, args.inputs, patches.get(row["cameraId"]), native_hull)
    if not set(PAIR) <= set(ran):
        raise ValueError("Both priority views are required")
    points, colours = voxel_downsample(np.vstack([view["points"] for view in ran.values()]),
                                        np.vstack([view["colours"] for view in ran.values()]))
    if not len(points):
        raise ValueError("Filtered model has no eligible depth points")
    deliver_ply(args.out / "depth-diagnostic-downsampled.ply", points, colours)
    render_top(args.out / "depth-diagnostic-top-view.png", baseline, points, colours)
    floor_points = np.vstack([view["floor"] for view in ran.values()])
    floor_plane = candidate_plane(floor_points, seed=300)
    vertical = candidate_plane(points[points[:, 2] > .70], seed=401, vertical=True)
    catalog = read(args.foundation / "geometry/landmark-catalog-with-source.json")["rows"]
    checks = []
    for landmark in catalog:
        if landmark["id"] == "R01-aisle-corner":
            pairs = [(0, 1)]
        elif landmark["id"] == "R01-far-shelf-corner":
            pairs = [(2, 0)]
        elif landmark["id"] == "R01-opposite-visible-corner":
            pairs = [(2, 0)]
        else:
            continue
        for src, dst in pairs:
            a, b = [landmark["observations"][i] for i in (src, dst)]
            value = model_landmark(a, b, ran[a["camera"]], cameras, recovery, lookup[(a["camera"], "sensor0", 45)])
            checks.append({"id": landmark["id"], "sourceDepthRig": a["camera"], "targetWasInferenceInput": b["camera"] in ran,
                           "referenceStatus": "AMBIGUOUS_DIAGNOSTIC_ONLY" if landmark["id"]=="R01-opposite-visible-corner" else "IMAGE_REFERENCE",
                           **value})
    projections = []
    for cam in sorted(set(ran) | {"C0001029_v2"}):
        row = lookup[(cam, "sensor0", 45)]
        marks = [value for value in checks if value["nativeTarget"]["camera"] == cam and value["nativeTarget"]["frame"] == 45]
        count = native_overlay(args.out/f"{cam}-f000045-depth-overlay.png", row, args.inputs, points, colours, marks)
        projections.append({"camera": cam, "frame": 45, "pointsDrawn": count, "input": cam in ran})
    for value in checks:
        target = value["nativeTarget"]
        if target["frame"] != 45:
            row = lookup[(target["camera"], "sensor0", target["frame"])]
            native_overlay(args.out/f"{target['camera']}-f{target['frame']:06}-landmark-overlay.png",
                           row, args.inputs, points, colours, [value])
    result = {
        **SCOPE, "provenance": "reconstructed", "constructionCameras": list(ran), "inputPoseAlignment": "MODEL_DEPTH_REPROJECTED_USING_EXPLICIT_INPUT_W2C",
        "fixedPosePhysicalAccuracy": "NOT_EVALUATED", "voxelStepMetres": .075, "diagnosticVoxelPoints": len(points),
        "sourcePixelGate": "Recovery raster support AND continuous native calibration hull for filtered preview points",
        "views": [view["stats"] for view in ran.values()],
        "floorFitOnImageMarkedFloorPatches": floor_plane,
        "verticalPlaneDiagnostic": vertical,
        "verticalLimit": "Vertical plane may be wall, shelving front or another structure. No semantic promotion.",
        "heldOutImageChecks": checks, "overlays": projections,
    }
    report(args.out / "depth-geometry-evaluation.json", result)
    displayed = points[np.linspace(0, len(points)-1, min(3800,len(points))).astype(int)]
    report(args.out / "depth-preview-points.json", np.round(displayed, 4).tolist())
    print(json.dumps({"views": list(ran), "points": len(points), "floor": floor_plane,
                      "heldOut": [{"id": v["id"], "learned": v.get("candidateResidualPx"), "z0": v.get("baselineZ0ResidualPx")} for v in checks]}, indent=2))

if __name__ == "__main__":
    main()
