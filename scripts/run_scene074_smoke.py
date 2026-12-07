"""Run the authorized, CPU-only Scene074 image-plane prediction smoke test."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))
from scripts.qualify_scene074 import CAMERAS, REVISION, require, verify_assets

MODEL = REPO / "models/yolox/0.1.1rc0/yolox_tiny.onnx"
MODEL_SHA = "427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7"
QUALIFICATION_SHA = "dced28dd0b7900ac53f26775fe4d19d89d9a6b85c55584324f6db047d0f06af8"
FFMPEG_SHA = "ed8f66cb877087a96f5bbb40a2944f0e764f2ad8870d5cb647360d912e62bc07"
OUTPUT_ROOT = REPO / 'reports/generated/autonomous-overnight'
FRAMES = 30
WIDTH, HEIGHT = 1920, 1080
FRAME_BYTES = WIDTH * HEIGHT * 3
TIME_BASE = "1/15360"
WALL_LIMIT = 180
SMOKE_SCOPE = {"dataset": "nvidia/PhysicalAI-SmartSpaces", "revision": REVISION, "edition": "MTMC_Tracking_2024",
               "split": "test", "scene": "scene_074", "classification": "SYNTHETIC_RETAIL", "data_mode": "PREDICTED"}
THREAD_ENV = {"OMP_NUM_THREADS": "2", "OPENBLAS_NUM_THREADS": "1", "MKL_NUM_THREADS": "1", "NUMEXPR_NUM_THREADS": "1",
              "OPENCV_FOR_THREADS_NUM": "2"}


def reject_prohibited():
    require(not os.environ.get("SMARTSTORE_FORBID_MODEL_INFERENCE"), "SMARTSTORE_FORBID_MODEL_INFERENCE is set")


def file_sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def check_disk(directory):
    disk = shutil.disk_usage(directory)
    reserve = max(20_000_000_000, (disk.total * 15 + 99) // 100)
    require(disk.free - FRAME_BYTES * FRAMES - 64 * 1024 * 1024 >= reserve,
            "insufficient reserved disk space for RGB spool")


def checked_decoder(value):
    file = Path(value).absolute()
    require(file == REPO / '.tools/ffmpeg/bin/ffmpeg.exe' and file.resolve(strict=True) == file
            and file.is_file() and file.stat().st_size == 110590976 and file_sha(file) == FFMPEG_SHA,
            'FFmpeg executable pin mismatch')
    return file


def verify_inputs(root, manifest, qualification):
    reject_prohibited()
    paths = verify_assets(root.resolve(strict=True), manifest)
    require(qualification.is_file() and qualification.stat().st_size <= 128 * 1024, "qualification report unavailable or oversized")
    data = qualification.read_bytes()
    require(hashlib.sha256(data).hexdigest() == QUALIFICATION_SHA, "qualification report digest mismatch")
    report = json.loads(data)
    require(all(report.get(key) == SMOKE_SCOPE[key] for key in ("dataset", "revision", "edition", "split", "scene"))
            and report["status"] == "QUALIFIED_WITH_LIMITS" and report["classification"] == "synthetic"
            and report["verified_files"] == 8 and report["verified_bytes"] == 571547070
            and report["metadata_pts_alignment"] == "EQUAL" and report["physical_synchronization"] == "UNVERIFIED",
            "qualification report scope or status mismatch")
    timestamps = {}
    for camera in CAMERAS:
        video = report["videos"][str(camera)]
        pts = video["pts_ticks"]
        require((video["width"], video["height"], video["fps"], video["codec"]) == (WIDTH, HEIGHT, 30, "h264")
                and video["time_base"] == TIME_BASE and video["decoded_frames"] == len(pts) == 300
                and pts == list(range(0, 300 * 512, 512)), "unexpected qualified presentation timeline")
        timestamps[camera] = pts[:FRAMES]
    require(MODEL.is_file() and MODEL.resolve(strict=True) == MODEL and MODEL.stat().st_size == 20219662
            and file_sha(MODEL) == MODEL_SHA, "local YOLOX model pin mismatch")
    return paths, timestamps


def remaining(deadline, ceiling):
    left = min(ceiling, deadline - time.monotonic())
    require(left > 0, "smoke hard wall deadline exhausted")
    return left


def bounded_process(args, deadline, ceiling):
    run = subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, timeout=remaining(deadline, ceiling),
                         env={**os.environ, **THREAD_ENV}, check=False)
    if run.returncode:
        detail = run.stderr.decode("utf-8", errors="replace").splitlines()[-4:]
        raise ValueError(f"{Path(args[0]).name} failed ({run.returncode}): {' | '.join(detail)}")
    return run.stdout, run.stderr.decode("utf-8", errors="replace")


def decode_rgb(ffmpeg, source, target, timestamps, deadline):
    started = time.monotonic()
    _, stderr = bounded_process([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror", "-copyts", "-benchmark",
                                 "-err_detect", "explode", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file",
                                 "-i", str(source), "-map", "0:v:0", "-an", "-vf", f"trim=end_frame={FRAMES},showinfo",
                                 "-frames:v", str(FRAMES), "-fps_mode", "passthrough", "-threads", "1", "-pix_fmt", "rgb24",
                                 "-c:v", "rawvideo", "-f", "rawvideo", "-n", str(target)], deadline, 30)
    timebase = re.search(r"config in time_base:\s*(\d+/\d+)", stderr)
    matches = re.findall(r"showinfo[^\n]*?\bn:\s*(\d+)\s+pts:\s*(-?\d+)[^\n]*?\bs:(\d+)x(\d+)", stderr)
    observed = [tuple(map(int, match)) for match in matches]
    expected = [(index, ticks, WIDTH, HEIGHT) for index, ticks in enumerate(timestamps)]
    require(timebase and timebase.group(1) == TIME_BASE and observed == expected
            and target.stat().st_size == FRAME_BYTES * FRAMES, "RGB decode does not match the qualified frame window")
    bench = re.search(r"bench: utime=(\d+(?:\.\d+)?)s stime=(\d+(?:\.\d+)?)s", stderr)
    rss = re.search(r"bench: maxrss=(\d+)KiB", stderr)
    return {"wall_seconds": time.monotonic() - started, "cpu_seconds": sum(map(float, bench.groups())) if bench else None,
            "peak_rss_bytes": int(rss.group(1)) * 1024 if rss and int(rss.group(1)) else None,
            "transient_rgb_bytes": target.stat().st_size}


def row(stream, document):
    stream.write(json.dumps(document, separators=(",", ":"), allow_nan=False) + "\n")


def prediction_worker(args):
    reject_prohibited()
    stage = args.stage.absolute()
    require(stage.is_relative_to(OUTPUT_ROOT) and stage.resolve(strict=True) == stage and stage.name == 'result'
            and stage.parent.name.startswith('.scene074-smoke-') and stage.is_dir(), 'unrecognized private stage')
    check_disk(stage)
    ffmpeg = checked_decoder(args.ffmpeg)
    paths, timestamps = verify_inputs(args.root, args.manifest, args.qualification)
    camera = f"camera_{args.camera:04d}"
    rgb = stage.parent / 'window.rgb'
    require(not os.path.lexists(rgb), 'RGB spool already exists')
    deadline = time.monotonic() + 75
    decoder = decode_rgb(str(ffmpeg), paths[f'{camera}/video.mp4'], rgb, timestamps[args.camera], deadline)
    try:
        result = predict_camera(camera, timestamps[args.camera], rgb, stage, deadline)
    finally:
        rgb.unlink()
    return {'decode': decoder, 'prediction': result}


def predict_camera(camera, timestamps, rgb, stage, deadline):
    import cv2
    import numpy as np

    from packages.local_tracking.bytetrack import ByteTrack, ByteTrackConfig, Detection
    from packages.person_detection.core import DetectorConfig, YoloXTinyDetector
    from packages.video_decoding.core import _working_set_bytes

    started, started_cpu = time.monotonic(), time.process_time()
    cv2.setNumThreads(2)
    cv2.ocl.setUseOpenCL(False)
    reject_prohibited()
    detector = YoloXTinyDetector.from_model_file(str(MODEL), MODEL_SHA, DetectorConfig(
        confidence_threshold=0.1, nms_threshold=0.45, maximum_detections=300), deadline=deadline)
    tracker = ByteTrack(ByteTrackConfig(high_threshold=0.25, low_threshold=0.10, new_track_threshold=0.35,
                                      match_threshold=0.80, low_match_threshold=0.50, unconfirmed_match_threshold=0.70,
                                      track_buffer=30, nominal_frame_rate=30.0, maximum_detections_per_frame=300))
    require(tracker.max_time_lost == 30, "unexpected frozen tracking buffer")
    counts = {"detection_records": 0, "tracking_records": 0, "processed_frames": 0, "zero_detection_frames": 0}
    with (rgb.open("rb") as pixels,
          (stage / f"{camera}.detections.jsonl").open("x", encoding="utf-8", newline="\n") as detections,
          (stage / f"{camera}.tracks.jsonl").open("x", encoding="utf-8", newline="\n") as tracks,
          (stage / f"{camera}.frames.jsonl").open("x", encoding="utf-8", newline="\n") as coverage):
        for index, ticks in enumerate(timestamps):
            remaining(deadline, WALL_LIMIT)
            raw = pixels.read(FRAME_BYTES)
            require(len(raw) == FRAME_BYTES, "incomplete RGB frame")
            image = np.frombuffer(raw, np.uint8).reshape(HEIGHT, WIDTH, 3)
            found, _ = detector.infer(image)
            basis = {"camera": camera, "frame": index, "pts_ticks": ticks, "time_base": TIME_BASE,
                     "coordinate_space": "MONO_ENCODED_PIXELS", "data_mode": "PREDICTED"}
            inputs = []
            for ordinal, detection in enumerate(found):
                detection_id = f"{camera}:{index}:{ordinal}"
                xyxy, score = detection["bounding_box"]["values"], detection["score"]
                row(detections, {**basis, "detection_id": detection_id, "xyxy": xyxy, "score": score})
                inputs.append(Detection(detection_id, tuple(xyxy), score))
            observations = tracker.update(index, inputs)
            for track in observations:
                row(tracks, {**basis, "local_track_id": track.local_track_id, "xyxy": track.xyxy,
                             "state": track.state, "observation_status": track.observation_status,
                             "detection_id": track.detection_id, "score": track.score})
            row(coverage, {**basis, "detections": len(inputs), "tracks": len(observations)})
            counts["processed_frames"] += 1
            counts["detection_records"] += len(inputs)
            counts["tracking_records"] += len(observations)
            counts["zero_detection_frames"] += not inputs
        require(not pixels.read(1), "unexpected RGB trailing bytes")
    rss = _working_set_bytes()
    if os.name != "nt":
        import resource

        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)
    return {**counts, "wall_seconds": time.monotonic() - started, "cpu_seconds": time.process_time() - started_cpu,
            "peak_rss_bytes": rss, "opencv_threads": cv2.getNumThreads(), "numpy_version": np.__version__,
            "opencv_version": cv2.__version__}


def smoke(args):
    started, started_cpu = time.monotonic(), time.process_time()
    deadline = started + WALL_LIMIT
    reject_prohibited()
    output = args.output.absolute()
    require(output.parent.is_relative_to(OUTPUT_ROOT) and output.parent.resolve(strict=True) == output.parent
            and not os.path.lexists(output), "require a fresh output in a canonical overnight session")
    check_disk(output.parent)
    ffmpeg = checked_decoder(args.ffmpeg)
    verify_inputs(args.root, args.manifest, args.qualification)
    with tempfile.TemporaryDirectory(prefix=".scene074-smoke-", dir=output.parent) as staging:
        stage = Path(staging)
        publication = stage / "result"
        publication.mkdir()
        cameras = {}
        for camera in CAMERAS:
            reject_prohibited()
            key = f"camera_{camera:04d}"
            stdout, _ = bounded_process([sys.executable, "-B", str(Path(__file__).resolve()), "--worker",
                                        "--root", str(args.root), "--manifest", str(args.manifest),
                                        "--qualification", str(args.qualification), "--stage", str(publication),
                                        "--camera", str(camera), "--ffmpeg", str(ffmpeg)], deadline, 75)
            result = json.loads(stdout)
            prediction = result['prediction']
            require(prediction["processed_frames"] == FRAMES and prediction["opencv_threads"] <= 2,
                    "worker accounting or thread bound mismatch")
            cameras[key] = result
        artifacts = {path.name: {"bytes": path.stat().st_size, "sha256": file_sha(path)}
                     for path in sorted(publication.glob("*.jsonl"))}
        require(len(artifacts) == 9 and not os.path.lexists(output), "artifact count or output conflict")
        report = {"status": "OPERATIONAL_SMOKE_COMPLETE", "schema_version": 1, "scope": SMOKE_SCOPE,
                  "frame_range": [0, FRAMES], "coordinate_space": "MONO_ENCODED_PIXELS", "sync_status": "UNVERIFIED",
                  "model": {"sha256": MODEL_SHA, "device": "CPU", "precision": "FP32", "confidence_threshold": 0.1,
                            "nms_threshold": 0.45, "maximum_detections_per_image": 300},
                  "tracker": {"algorithm": "ByteTrack", "association_scope": "CAMERA_LOCAL", "nominal_frame_rate": 30,
                              "track_buffer": 30, "max_time_lost": 30, "high_threshold": 0.25, "low_threshold": 0.10,
                              "new_track_threshold": 0.35, "match_threshold": 0.80, "low_match_threshold": 0.50,
                              "unconfirmed_match_threshold": 0.70},
                  "qualification_sha256": QUALIFICATION_SHA, "gt_use": "SOURCE_DIGEST_VERIFICATION_ONLY",
                  "implementation_sha256": {name: file_sha(REPO / name) for name in (
                      'scripts/run_scene074_smoke.py', 'scripts/qualify_scene074.py',
                      'packages/person_detection/core.py', 'packages/local_tracking/bytetrack.py')},
                  "ffmpeg_sha256": FFMPEG_SHA,
                  "scientific_evaluation": "NOT_EVALUATED", "cameras": cameras, "artifacts": artifacts,
                  "operator_process_cpu_seconds": time.process_time() - started_cpu,
                  "wall_seconds": time.monotonic() - started, "subprocess_wall_limit_seconds": WALL_LIMIT}
        with (publication / "report.json").open("x", encoding="utf-8", newline="\n") as stream:
            row(stream, report)
        remaining(deadline, WALL_LIMIT)
        publication.rename(output)
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--qualification", required=True, type=Path)
    parser.add_argument("--ffmpeg")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--camera", choices=CAMERAS, type=int, help=argparse.SUPPRESS)
    parser.add_argument("--stage", type=Path, help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker and not all([args.camera, args.stage, args.ffmpeg]):
        parser.error("incomplete worker request")
    if not args.worker and not (args.ffmpeg and args.output):
        parser.error("--ffmpeg and --output are required")
    try:
        report = prediction_worker(args) if args.worker else smoke(args)
    except (OSError, ValueError, RuntimeError, KeyError, subprocess.SubprocessError) as error:
        print(json.dumps({"status": "SMOKE_FAILED", "reason": str(error)}), file=sys.stderr)
        return 1
    print(json.dumps(report, allow_nan=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
