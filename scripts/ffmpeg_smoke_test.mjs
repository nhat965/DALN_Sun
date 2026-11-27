import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ffmpegDiscoveries,
  runProcess
} from "../packages/environment_doctor/index.mjs";

export function runFfmpegSmokeTest({ repoRoot = process.cwd(), env = process.env, runner = runProcess } = {}) {
  const discoveries = ffmpegDiscoveries({ env, repoRoot });
  if (!discoveries.ffmpeg || !discoveries.ffprobe) {
    throw new Error("FFmpeg and FFprobe are both required. Configure PATH or SMARTSTORE_FFMPEG_DIR.");
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-ffmpeg-"));
  const unicodeDirectory = path.join(tempRoot, "synthetic thử nghiệm");
  const videoPath = path.join(unicodeDirectory, "video tổng hợp.mp4");
  fs.mkdirSync(unicodeDirectory, { recursive: true });

  try {
    const encode = runner(discoveries.ffmpeg.path, [
      "-hide_banner", "-loglevel", "error",
      "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=5",
      "-t", "1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-y", videoPath
    ]);
    if (!encode.ok) throw new Error(`Synthetic encode failed: ${encode.stderr || encode.error}`);

    const probe = runner(discoveries.ffprobe.path, [
      "-v", "error", "-select_streams", "v:0",
      "-show_entries", "stream=codec_name,width,height,nb_frames:format=duration",
      "-of", "json", videoPath
    ]);
    if (!probe.ok) throw new Error(`Synthetic probe failed: ${probe.stderr || probe.error}`);
    const metadata = JSON.parse(probe.stdout);
    const stream = metadata.streams?.[0];
    if (stream?.width !== 160 || stream?.height !== 120 || Number(metadata.format?.duration) < 0.5) {
      throw new Error("FFprobe returned unexpected synthetic video metadata.");
    }

    const decode = runner(discoveries.ffmpeg.path, [
      "-hide_banner", "-loglevel", "error", "-i", videoPath, "-f", "null", "-"
    ]);
    if (!decode.ok) throw new Error(`Synthetic decode failed: ${decode.stderr || decode.error}`);

    return {
      provenance: "synthetic",
      purpose: "environment smoke test only; not Perceive dataset evidence",
      ffmpeg: discoveries.ffmpeg.path,
      ffprobe: discoveries.ffprobe.path,
      encoded: true,
      probed: true,
      decoded: true,
      metadata
    };
  } finally {
    const resolvedTemp = path.resolve(tempRoot);
    const resolvedSystemTemp = path.resolve(os.tmpdir());
    if (resolvedTemp.startsWith(`${resolvedSystemTemp}${path.sep}`) && path.basename(resolvedTemp).startsWith("smartstore-ffmpeg-")) {
      fs.rmSync(resolvedTemp, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    console.log(JSON.stringify(runFfmpegSmokeTest(), null, 2));
  } catch (error) {
    console.error(`FFmpeg smoke test failed: ${error.message}`);
    process.exitCode = 1;
  }
}
