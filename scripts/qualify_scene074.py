"""Qualify the pinned Scene074 pilot from local files without running models."""

import argparse
import hashlib
import itertools
import json
import math
import re
import subprocess
from collections import Counter, defaultdict
from fractions import Fraction
from pathlib import Path

REVISION = "d38193be60906679124732a4be9a6516821e2bed"
CAMERAS = (683, 684, 685)
PINNED = {
    "camera_0683/video.mp4": (205900495, "2b9064a10030492bffab8237225b03d76017a87ffe5757465a7ff435bcaf8e44"),
    "camera_0684/video.mp4": (192317471, "3b5d861baa349547a4ec96720a232577b3a578ee2ddf1fb0a1933d0dd7c6bcef"),
    "camera_0685/video.mp4": (104151683, "207953c4e7d847751decfd3fa4f3703775f7a9bfa004122a8a76742b38bc486e"),
    "camera_0683/calibration.json": (706, "a6383271054d41cf5429f2b2c7e2c00a1322c49c3580ee59219ad019e4353278"),
    "camera_0684/calibration.json": (717, "02720ada1d7facfc631505a5eaf5aa773f5f076abbe616c57ab2c6eaccfd64f7"),
    "camera_0685/calibration.json": (715, "8996a0a201797976d750de666aaf7e559d0e761ece1bd3afd73f4e091d692b47"),
    "ground_truth.txt": (69133291, "74f13313ac79e383b0f0c215afd6fbcd88c4d1b5722b7832eb8e6ea1141624b5"),
    "calibration_2025_format.json": (41992, "17fcc3e705a42e677f43d66990704c65ff0eac0cef60cdaa99bc1cd8ed993cb1"),
}


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def verify_assets(root, manifest):
    require(manifest.stat().st_size <= 32768, "manifest exceeds size bound")
    document = json.loads(manifest.read_text(encoding="utf-8-sig"))
    require(document["revision"] == REVISION, "unexpected source revision")
    require(document.get("dataset") == "nvidia/PhysicalAI-SmartSpaces" and document.get("split") == "test"
            and document.get("scene") == "scene_074" and document.get("license") == "CC-BY-4.0"
            and document.get("classification") == "SYNTHETIC_RETAIL", "unexpected scene manifest scope")
    rows = document["files"]
    require(isinstance(rows, list) and len(rows) == len(PINNED), "unexpected file list")
    paths = {}
    for row in rows:
        name = row["path"]
        require(name in PINNED and name not in paths, "unapproved or duplicate file path")
        size, digest = PINNED[name]
        require((row["bytes"], row["sha256"]) == (size, digest), f"manifest pin mismatch: {name}")
        path = root.joinpath(*name.split("/"))
        require(path.resolve(strict=True) == path and path.is_file(), f"unsafe or missing file: {name}")
        require(path.stat().st_size == size, f"file size mismatch: {name}")
        with path.open("rb") as source:
            require(hashlib.file_digest(source, "sha256").hexdigest() == digest, f"file digest mismatch: {name}")
        paths[name] = path
    return paths


def command(args):
    result = subprocess.run(args, capture_output=True, timeout=60, check=False)
    if result.returncode != 0:
        stderr = result.stderr.decode("utf-8", errors="replace").splitlines()
        raise ValueError(f"{Path(args[0]).name} exited {result.returncode}: {' | '.join(stderr[-3:])}")
    return result.stdout, result.stderr.decode("utf-8", errors="replace")


def qualify_video(path, ffprobe, ffmpeg, count):
    stdout, _ = command([ffprobe, "-v", "error", "-protocol_whitelist", "file", "-select_streams", "v:0", "-show_entries",
                         "stream=index,codec_name,width,height,time_base,avg_frame_rate,r_frame_rate,nb_frames", "-of", "json", str(path)])
    streams = json.loads(stdout)["streams"]
    require(len(streams) == 1, "missing first video stream")
    stream = streams[0]
    require((stream["codec_name"], stream["width"], stream["height"]) == ("h264", 1920, 1080), "unexpected codec or dimensions")
    require(Fraction(stream["avg_frame_rate"]) == Fraction(stream["r_frame_rate"]) == 30, "unexpected declared FPS")
    time_base = Fraction(stream["time_base"])
    frame_count = int(stream["nb_frames"])
    require(time_base > 0 and frame_count >= count, "invalid timebase or declared frame count")
    _, stderr = command([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "info", "-xerror", "-copyts", "-err_detect", "explode",
                         "-threads", "2", "-protocol_whitelist", "file", "-i", str(path), "-map", "0:v:0", "-an",
                         "-vf", f"trim=end_frame={count},showinfo", "-frames:v", str(count),
                         "-fps_mode", "passthrough", "-f", "null", "-"])
    show_time_base = re.search(r"config in time_base:\s*(\d+/\d+)", stderr)
    require(show_time_base and Fraction(show_time_base.group(1)) == time_base, "decoder timebase mismatch")
    decoded = [(int(i), int(ticks), int(w), int(h)) for i, ticks, w, h in
               re.findall(r"showinfo[^\n]*?\bn:\s*(\d+)\s+pts:\s*(-?\d+)[^\n]*?\bs:(\d+)x(\d+)", stderr)]
    require(len(decoded) == count and all(i == index and (w, h) == (1920, 1080)
                                          for index, (i, _, w, h) in enumerate(decoded)), "decoded frame accounting mismatch")
    pts = [ticks for _, ticks, _, _ in decoded]
    require(all((end - start) * time_base == Fraction(1, 30) for start, end in itertools.pairwise(pts)), "nonuniform presentation timeline")
    return {"codec": "h264", "width": 1920, "height": 1080, "fps": 30, "declared_frames": frame_count,
            "decoded_frames": count, "time_base": str(time_base), "pts_ticks": pts}


def matrix(value, columns):
    require(isinstance(value, list) and len(value) == 3 and all(
        isinstance(row, list) and len(row) == columns and all(type(x) in (int, float) and math.isfinite(x) for x in row)
        for row in value), "invalid calibration matrix dimensions or values")
    return value


def determinant(value):
    (a, b, c), (d, e, f), (g, h, i) = value
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)


def validate_calibration(paths):
    document = json.loads(paths["calibration_2025_format.json"].read_bytes())
    require(document["calibrationType"] == "cartesian", "unexpected aggregate calibration type")
    sensors = document["sensors"]
    by_id = {row["id"]: row for row in sensors}
    require(len(by_id) == len(sensors) and set(by_id) == {f"Camera_{camera:04d}" for camera in range(683, 699)},
            "unexpected aggregate calibration camera inventory")
    result = {}
    for camera in CAMERAS:
        key = f"camera_{camera:04d}"
        candidate = by_id[f"Camera_{camera:04d}"]
        attributes = {attribute["name"]: attribute["value"] for attribute in candidate["attributes"]}
        require(candidate["type"] == "camera" and len(attributes) == len(candidate["attributes"])
                and attributes == {"fps": "30", "frameWidth": "1920", "frameHeight": "1080"},
                f"unexpected aggregate camera attributes {key}")
        intrinsics = matrix(candidate["intrinsicMatrix"], 3)
        extrinsics = matrix(candidate["extrinsicMatrix"], 4)
        require(abs(determinant(intrinsics)) > 1e-12 and abs(determinant([row[:3] for row in extrinsics])) > 1e-12,
                f"singular camera intrinsics or extrinsics {key}")
        raw = json.loads(paths[f"{key}/calibration.json"].read_bytes())
        projection = matrix(raw["camera projection matrix"], 4)
        homography = matrix(raw["homography matrix"], 3)
        require(abs(determinant(homography)) > 1e-12, f"singular homography {key}")
        require(projection == matrix(candidate["cameraMatrix"], 4) and homography == matrix(candidate["homography"], 3),
                f"aggregate and per-camera matrix mismatch {key}")
        floor_slice = [[row[0], row[1], row[3]] for row in projection]
        require(floor_slice == homography, f"unexpected homogeneous projection structure {key}")
        result[key] = {"aggregate_id": candidate["id"], "projection_shape": [3, 4], "homography_shape": [3, 3],
                       "raw_and_aggregate_match": True, "rotation_and_intrinsics_nonsingular": True}
    return result


def inspect_ground_truth(path, videos, count):
    rows = Counter()
    partial_boxes = Counter()
    zero_dimensions = Counter()
    pilot_by_subject = defaultdict(set)
    tracks = defaultdict(set)
    seen = set()
    range_by_camera = {}
    source_rows = 0
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while (raw := source.readline(257)):
            require(len(raw) <= 256, "ground-truth line exceeds bound")
            digest.update(raw)
            source_rows += 1
            values = raw.split()
            require(len(values) == 9 and all(re.fullmatch(rb"\d+", values[i]) for i in range(3)), f"invalid GT row {source_rows}")
            camera, object_id, frame = map(int, values[:3])
            xmin, ymin, width, height, xworld, yworld = map(float, values[3:])
            require(683 <= camera <= 698 and all(math.isfinite(v) for v in (xmin, ymin, width, height, xworld, yworld))
                    and width >= 0 and height >= 0, f"invalid GT camera, box or projected point at row {source_rows}")
            if camera not in CAMERAS:
                continue
            require(frame < videos[camera]["declared_frames"], f"GT frame outside declared stream at row {source_rows}")
            key = (camera, object_id, frame)
            require(key not in seen, f"duplicate selected-camera GT key at row {source_rows}")
            seen.add(key)
            low, high = range_by_camera.get(camera, (frame, frame))
            range_by_camera[camera] = (min(low, frame), max(high, frame))
            if frame >= count:
                continue
            rows[camera] += 1
            tracks[camera].add(object_id)
            pilot_by_subject[object_id, frame].add(camera)
            if not width or not height:
                zero_dimensions[camera] += 1
            if xmin < 0 or ymin < 0 or xmin + width > 1920 or ymin + height > 1080:
                partial_boxes[camera] += 1
    require(digest.hexdigest() == PINNED["ground_truth.txt"][1], "GT digest of consumed bytes mismatches")
    require(all(rows[camera] for camera in CAMERAS), "missing positive pilot annotations for a selected camera")
    pairs = Counter(pair for cameras in pilot_by_subject.values() for pair in itertools.combinations(sorted(cameras), 2))
    return {"source_rows": source_rows, "selected_camera_rows_full_file": len(seen),
            "selected_camera_annotation_frame_ranges": range_by_camera, "selected_camera_rows_pilot": dict(rows),
            "selected_camera_tracks_pilot": {camera: len(ids) for camera, ids in tracks.items()},
            "partial_boxes_pilot": dict(partial_boxes), "zero_size_boxes_pilot": dict(zero_dimensions),
            "positive_covisibility": [{"cameras": list(pair), "object_frame_pairs": pairs[pair]} for pair in itertools.combinations(CAMERAS, 2)],
            "unannotated_frames": "UNKNOWN_COVERAGE_NOT_NEGATIVE_GROUND_TRUTH",
            "world_xy": "PUBLISHER_PROJECTED_BOTTOM_POINT; AXES_ORIGIN_UNITS_UNRESOLVED"}


def qualify(args):
    paths = verify_assets(args.root.resolve(strict=True), args.manifest)
    calibration = validate_calibration(paths)
    videos = {camera: qualify_video(paths[f"camera_{camera:04d}/video.mp4"], args.ffprobe, args.ffmpeg, args.frames)
              for camera in CAMERAS}
    timelines = [[ticks * Fraction(video["time_base"]) for ticks in video["pts_ticks"]] for video in videos.values()]
    check_alignment = all(timeline == timelines[0] for timeline in timelines[1:])
    require(check_alignment, "nominal camera presentation timelines disagree")
    gt = inspect_ground_truth(paths["ground_truth.txt"], videos, args.frames)
    return {"status": "QUALIFIED_WITH_LIMITS", "dataset": "nvidia/PhysicalAI-SmartSpaces", "revision": REVISION,
            "edition": "MTMC_Tracking_2024", "split": "test", "scene": "scene_074", "classification": "synthetic",
            "license": "CC-BY-4.0", "verified_files": len(paths), "verified_bytes": sum(row[0] for row in PINNED.values()),
            "videos": videos, "calibration": calibration, "ground_truth": gt,
            "metadata_pts_alignment": "EQUAL", "physical_synchronization": "UNVERIFIED", "publisher_map": "NOT_PROVIDED",
            "metric_world_projection": "UNAVAILABLE", "scientific_evaluation": "NOT_EVALUATED",
            "sources": {"dataset_card": f"https://huggingface.co/datasets/nvidia/PhysicalAI-SmartSpaces/blob/{REVISION}/README.md",
                        "challenge": "https://www.aicitychallenge.org/2024-data-and-evaluation/"}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--ffmpeg", required=True)
    parser.add_argument("--ffprobe", required=True)
    parser.add_argument("--frames", default=300, type=int, choices=range(1, 301), metavar="1..300")
    args = parser.parse_args()
    try:
        result = qualify(args)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(json.dumps({"status": "QUALIFICATION_FAILED", "reason": str(error)}))
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
