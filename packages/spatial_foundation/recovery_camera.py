
"""Perceive camera-view inspection and bounded file-source inference."""

import base64
import json
from pathlib import Path
import sys
from time import perf_counter

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import cv2
import numpy as np

from packages.calibration.camera_models import CameraModelError, Polynomial8Model
from packages.calibration.geometry import RigidTransform
from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
from packages.person_detection.core import DetectorConfig, YoloXTinyDetector
from packages.spatial_foundation.inference import MODEL_SHA256, MODEL_BYTES, _decode, _verify_asset

SCALE = 81 / 28
WIDTH, HEIGHT = 896, 672
VIEW = {"width": 640, "height": 480, "fx": 360, "fy": 360, "cx": 319.5, "cy": 239.5}
POWER = [(degree-y, y) for degree in range(8, -1, -1) for y in range(degree+1)]


class Camera:
    def __init__(self, contract, camera_id):
        scene = contract["scene"]["payload"]
        index = scene["bcam-keys"].index(camera_id)
        asset = contract["calibrations"][index]
        if asset["camera_id"] != camera_id:
            raise ValueError("Calibration camera order mismatch")
        self.model = Polynomial8Model.from_publisher_json(asset["payload"]["sensor0"])
        pose = scene["bcam-transforms"][index]
        global_pose = scene["global-transformation"]
        if abs(global_pose.get("scale", 1) - 1) > 1e-12:
            raise ValueError("Unexpected scene scale")
        self.pose = RigidTransform.from_quaternion_xyzw(
            "sensor0_optical", "scene", pose["rotation"], pose["translation"]
        ).then(RigidTransform.from_quaternion_xyzw(
            "scene", "dataset_world", global_pose["rotation"], global_pose["translation"]
        ))
        self.inverse = self.pose.inverse()

    def ground(self, u, v):
        try:
            ray = self.model.unproject(np.array([u, v]) * SCALE)
        except CameraModelError:
            return None
        direction = self.pose.transform_direction(ray)
        origin = self.pose.translation
        if direction[2] >= -1e-10:
            return None
        world = origin - origin[2] / direction[2] * direction
        x, y = world[:2]
        return [float(x), float(y), 0] if -6 <= x <= 3 and -3 <= y <= 10 else None

    def project(self, point):
        xyz = self.inverse.transform_point(point)
        if xyz[2] <= 0:
            return None, None
        try:
            u, v = self.model.project(xyz) / SCALE
            native = [float(u), float(v)] if 0 <= u < WIDTH and 0 <= v < HEIGHT else None
        except CameraModelError:
            native = None
        u = VIEW["fx"] * xyz[0] / xyz[2] + VIEW["cx"]
        v = VIEW["fy"] * xyz[1] / xyz[2] + VIEW["cy"]
        rect = [float(u), float(v)] if 0 <= u < VIEW["width"] and 0 <= v < VIEW["height"] else None
        return native, rect

    def optical_basis(self):
        right, down, forward = self.pose.rotation.T.tolist()
        return {"center": self.pose.translation.tolist(), "right": right, "down": down, "forward": forward}


def polynomial(model, x, y, gradient=False):
    powers_x = [x**i for i in range(9)]
    powers_y = [y**i for i in range(9)]
    values = np.zeros((2, *x.shape))
    if gradient:
        dx, dy = np.zeros_like(values), np.zeros_like(values)
    for index, (i, j) in enumerate(POWER):
        weight = model.coefficients[:, index, None, None]
        values += weight * (powers_x[i] * powers_y[j])
        if gradient and i:
            dx += weight * (i * powers_x[i-1] * powers_y[j])
        if gradient and j:
            dy += weight * (j * powers_x[i] * powers_y[j-1])
    return (values, dx, dy) if gradient else values


def rectify(image, model):
    """Invert the real lens on a grid, refine every pixel, and mask invalid rays."""
    width, height = VIEW["width"], VIEW["height"]
    u, v = np.meshgrid(np.arange(width, dtype=float), np.arange(height, dtype=float))
    target = np.stack(((u-VIEW["cx"])/VIEW["fx"], (v-VIEW["cy"])/VIEW["fy"]))
    x, y = target[0].copy(), target[1].copy()
    origin = np.zeros((1, 1))
    bias, du, dv = polynomial(model, origin, origin, True)
    affine_inv = np.linalg.inv(np.column_stack((du[:,0,0], dv[:,0,0])))
    x[:], y[:] = np.einsum("ij,jyx->iyx", affine_inv, target - bias)
    for _ in range(7):
        values, du, dv = polynomial(model, x, y, True)
        error = target - values
        determinant = du[0]*dv[1] - du[1]*dv[0]
        determinant = np.where(np.abs(determinant) < 1e-9, np.inf, determinant)
        x += np.clip((dv[1]*error[0] - dv[0]*error[1])/determinant, -0.2, 0.2)
        y += np.clip((-du[1]*error[0] + du[0]*error[1])/determinant, -0.2, 0.2)
    residual = np.linalg.norm(polynomial(model, x, y) - target, axis=0)*VIEW["fx"]
    sx = ((x/model.scale + model.center[0])/SCALE).astype(np.float32)
    sy = ((y/model.scale + model.center[1])/SCALE).astype(np.float32)
    hull = np.zeros((HEIGHT, WIDTH), np.uint8)
    cv2.fillPoly(hull, [np.rint(model.calibration_hull / SCALE * 16).astype(np.int32)], 255, shift=4)
    calibrated = cv2.remap(hull, sx, sy, cv2.INTER_NEAREST) > 0
    valid = (residual < 0.05) & calibrated & (sx >= 0) & (sx < WIDTH-1) & (sy >= 0) & (sy < HEIGHT-1)
    rectified = cv2.remap(image, sx, sy, cv2.INTER_LINEAR)
    rectified[~valid] = 0
    return rectified, {"validPixels": int(valid.sum()), "totalPixels": int(valid.size),
                      "maxInversionResidualPixels": float(residual[valid].max()) if valid.any() else None,
                      "method": "POLYNOMIAL8_INVERSE_RAY_TO_PINHOLE"}


def jpg(image):
    success, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 83])
    if not success:
        raise ValueError("JPEG encode failed")
    return base64.b64encode(data).decode("ascii")


def encode_row(row):
    print(json.dumps(row, separators=(",", ":"), allow_nan=False), flush=True)


def camera_image(params, index):
    asset, ffmpeg = Path(params["video"]), Path(params["ffmpeg"])
    _verify_asset(asset, params["videoBytes"], params["sourceSha256"])
    return _decode(ffmpeg, asset, 1792, 672, index, params.get("count", 1))


def clipped_paths(camera, a, b):
    # Curves are sampled in world space. A rejected sample breaks the image line.
    start, delta = np.asarray(a), np.asarray(b)-a
    samples = [camera.project(start + delta*(index/8)) for index in range(9)]
    paths = []
    for image_axis in range(2):
        segments = []
        active = []
        for sample in samples:
            projected = sample[image_axis]
            if projected is not None:
                active.append(projected)
            else:
                if len(active) >= 2:
                    segments.append(active)
                active = []
        if len(active) >= 2:
            segments.append(active)
        paths.append(segments)
    return {"native": paths[0], "rectified": paths[1]}


def inspect(params, camera):
    frame_index = params["sourceFrame"]
    stereo, = tuple(camera_image(params, frame_index))
    image = cv2.cvtColor(stereo[:, :WIDTH], cv2.COLOR_RGB2BGR)
    rectified, quality = rectify(image, camera.model)
    objects = []
    for obj in params["objects"]:
        vertices = obj["coordinates"]
        if not vertices:
            continue
        edges = []
        height = obj.get("heightMetres") or 0
        for index, xy in enumerate(vertices):
            other = vertices[(index+1) % len(vertices)]
            edges.append(clipped_paths(camera, [*xy, 0], [*other, 0]))
            if height:
                edges.append(clipped_paths(camera, [*xy, height], [*other, height]))
                edges.append(clipped_paths(camera, [*xy, 0], [*xy, height]))
        objects.append({"id": obj["id"], "analysisQualified": obj["analysisQualified"], "edges": edges})
    landmarks = []
    for row in params["landmarks"]:
        native, rect = camera.project(row["world"])
        residual = (float(np.linalg.norm(np.asarray(row["observed"])-native))
                    if native is not None and row.get("observed") is not None else None)
        landmarks.append({**row, "pixel": native, "rectified": rect, "residualPixels": residual})
    encode_row({"cameraId": params["cameraId"], "sourceFrame": frame_index, "pts": frame_index*1024,
                "native": {"width": WIDTH, "height": HEIGHT, "image": jpg(image)},
                "rectified": {**VIEW, "image": jpg(rectified), "quality": quality},
                "pose": camera.optical_basis(), "objects": objects, "landmarks": landmarks})


def stream(params, camera):
    camera_id = params["cameraId"]
    cv2.setNumThreads(2)
    model_path = Path(params["model"])
    _verify_asset(model_path, MODEL_BYTES, MODEL_SHA256)
    detector = YoloXTinyDetector.from_model_file(str(model_path), MODEL_SHA256,
                                               DetectorConfig(confidence_threshold=0.3, nms_threshold=0.45))
    tracker = ByteTrack(ByteTrackConfig(nominal_frame_rate=15))
    begin = perf_counter()
    encode_row({"type": "start", "mode": "FILE_STREAM_INFERENCE", "cameraId": camera_id, "width": WIDTH, "height": HEIGHT,
                "timebase": {"numerator": 1, "denominator": 15360}, "sourceWindow": [0, params["count"]]})
    frames = boxes_total = projected = 0
    work = []
    for index, stereo in enumerate(camera_image(params, 0)):
        start = perf_counter()
        rgb = stereo[:, :WIDTH, :].copy()
        raw, _ = detector.infer(rgb)
        detections = [Detection(f"{camera_id}:sensor0:{index}:{i}", tuple(row["bounding_box"]["values"]), row["score"])
                      for i, row in enumerate(raw)]
        observations = {row.detection_id: row.local_track_id for row in tracker.update(index, detections)
                        if row.observation_status == "OBSERVED"}
        boxes = []
        for detection in detections:
            local = observations.get(detection.detection_id)
            x1, _, x2, y2 = detection.xyxy
            point = camera.ground((x1+x2)/2, y2) if local is not None and y2 < HEIGHT else None
            boxes.append({"xyxy": detection.xyxy, "score": detection.score,
                          "localId": f"{camera_id}:sensor0:stream-local-{local}" if local is not None else None,
                          "floorPoint": point})
            projected += int(point is not None)
        image = jpg(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
        processing_ms = (perf_counter()-start)*1000
        work.append(processing_ms)
        encode_row({"type": "frame", "index": index, "pts": index*1024, "processed": True, "boxes": boxes,
                    "jpegBase64": image, "processingMs": processing_ms})
        boxes_total += len(boxes)
        frames += 1
    encode_row({"type": "end", "frames": frames, "droppedFrames": params["count"]-frames,
                "detections": boxes_total, "projected": projected, "elapsedMs": (perf_counter()-begin)*1000,
                "meanProcessingMs": sum(work)/len(work), "p95ProcessingMs": float(np.percentile(work, 95))})


def main():
    params = json.load(sys.stdin.buffer)
    camera = Camera(params["contract"], params["cameraId"])
    if params["action"] == "INSPECT":
        inspect(params, camera)
    elif params["action"] == "FILE_STREAM_INFERENCE":
        stream(params, camera)
    else:
        raise ValueError("Unknown camera worker action")


if __name__ == "__main__":
    main()
