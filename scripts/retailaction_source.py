"""Build, inspect, probe, or selectively extract verified RetailAction clips."""

import argparse
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from packages.retailaction_source import RetailActionSource, SourceError, build_index


def _run_media(program, arguments):
    try:
        result = subprocess.run([str(program), *arguments], capture_output=True, text=True,
                                encoding="utf-8", errors="replace", timeout=30, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise SourceError(f"Media tool failed: {program}: {error}") from error
    if result.returncode:
        raise SourceError(f"Media tool exited {result.returncode}: {program}: {result.stderr.strip()[:1000]}")
    return result.stdout


def _probe_clip(path, ffprobe, ffmpeg):
    # Restrict video input to the extracted MP4 container and local files.
    input_options = ["-protocol_whitelist", "file", "-f", "mov"]
    probe = json.loads(_run_media(ffprobe, [
        "-v", "error", *input_options, "-select_streams", "v:0",
        "-show_entries", "stream=codec_name,width,height,avg_frame_rate,nb_frames,duration",
        "-of", "json", str(path),
    ]))
    if len(probe.get("streams", [])) != 1:
        raise SourceError(f"Expected one selected video stream: {path.name}")
    stream = probe["streams"][0]
    if ffmpeg:
        progress = _run_media(ffmpeg, [
            "-nostdin", "-v", "error", "-xerror", "-nostats", "-progress", "pipe:1",
            "-threads", "1", "-max_pixels", "4000000", *input_options, "-i", str(path),
            "-map", "0:v:0", "-an", "-sn", "-dn", "-fps_mode", "passthrough",
            "-frames:v", "256", "-threads", "1", "-f", "null", "-",
        ])
        frames = [int(line.removeprefix("frame=").strip()) for line in progress.splitlines()
                  if line.startswith("frame=")]
        if not frames or not 0 < frames[-1] < 256 or "progress=end" not in progress.splitlines():
            raise SourceError(f"Decode did not reach EOF within 255 frames: {path.name}")
        stream["decoded_frames"] = frames[-1]
    return stream


def _program(option, environment, filename):
    local = ROOT / ".tools" / "ffmpeg" / "bin" / (filename + (".exe" if os.name == "nt" else ""))
    return option or os.environ.get(environment) or (local if local.is_file() else filename)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", required=True)
    parser.add_argument("--index", required=True)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--evidence-index")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("index", help="build a new SQLite member index")
    for command in ("inspect", "extract", "probe"):
        sub = commands.add_parser(command)
        sub.add_argument("split", choices=("train", "validation", "test"))
        sub.add_argument("sample_id", nargs="+" if command == "probe" else None)
        if command == "extract":
            sub.add_argument("--output-root", required=True)
        if command == "probe":
            sub.add_argument("--ffprobe")
            sub.add_argument("--ffmpeg", help="path to FFmpeg executable")
            sub.add_argument("--decode", action="store_true", help="decode and count frames within limits")
    args = parser.parse_args()
    try:
        if args.command == "index":
            if not args.evidence_index:
                parser.error("index requires --evidence-index")
            result = build_index(args.root, args.index, args.manifest, args.evidence_index)
        else:
            source = RetailActionSource(args.root, args.index, args.manifest, args.evidence_index)
            if args.command == "inspect":
                result = source.inspect_sample(args.split, args.sample_id)
            elif args.command == "extract":
                target = source.extract_sample(args.split, args.sample_id, args.output_root)
                result = {"asset_class": source.asset_class, "revision": source.revision, "output": str(target)}
            else:
                ffprobe = _program(args.ffprobe, "SMARTSTORE_FFPROBE_PATH", "ffprobe")
                ffmpeg = _program(args.ffmpeg, "SMARTSTORE_FFMPEG_PATH", "ffmpeg") if args.decode else None
                result = []
                for sample_id in args.sample_id:
                    sample = source.inspect_sample(args.split, sample_id)
                    with tempfile.TemporaryDirectory(prefix="retailaction-probe-") as output:
                        target = source.extract_sample(args.split, sample_id, output)
                        for rank, view in sample["views"].items():
                            probed = _probe_clip(target / f"{rank}_video.mp4", ffprobe, ffmpeg)
                            if ffmpeg and probed["decoded_frames"] != view["frames"]:
                                raise SourceError(f"Decoded count differs from RA-01: {sample_id}/{rank}")
                            probed_count = probed.get("nb_frames")
                            if probed_count not in (None, "N/A") and str(probed_count) != str(view["frames"]):
                                raise SourceError(f"FFprobe frame count differs from RA-01: {sample_id}/{rank}")
                            view["probe"] = probed
                            view["timestamp_count"] = len(view["frame_timestamps"]) if isinstance(
                                view.get("frame_timestamps"), list,
                            ) else None
                            poses = view.get("poses")
                            view["null_pose_entries"] = sum(item is None for item in poses) if isinstance(
                                poses, list,
                            ) else None
                            for field in ("poses", "sampling_scores", "frame_timestamps"):
                                view.pop(field, None)
                    result.append(sample)
        print(json.dumps(result, indent=2, allow_nan=False))
    except (SourceError, OSError, sqlite3.Error, json.JSONDecodeError) as error:
        print(f"RetailAction source error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
