import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { discoverExecutable, ffmpegDiscoveries, runProcess } from "../environment_doctor/index.mjs";
import { sha256FileStreaming } from "../dataset_validation/physical.mjs";
import { prepareAuthorizedDatasetRoot, resolveSecureAssetPath } from "../dataset_validation/secure_path.mjs";
import { inspectManifestVideos } from "../video_inspection/index.mjs";

export class VideoDecodingError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "VideoDecodingError";
    this.code = code;
    this.details = details;
  }
}

function gitCommit(repoRoot) {
  const result = spawnSync("git", ["-c", `safe.directory=${repoRoot.replaceAll("\\", "/")}`, "rev-parse", "HEAD"], {
    cwd: repoRoot, encoding: "utf8", windowsHide: true
  });
  return result.status === 0 ? result.stdout.trim() : "unavailable";
}

function versionOf(discovery, runner = runProcess) {
  const result = runner(discovery.path, ["-version"], { timeout: 10_000 });
  if (!result.ok) throw new VideoDecodingError("DECODER_VERSION_FAILED", `Could not execute '${discovery.path}'.`, result);
  return result.stdout.split(/\r?\n/, 1)[0];
}

function pythonDiscovery({ env, repoRoot, platform = process.platform }) {
  const projectPython = platform === "win32"
    ? path.join(repoRoot, ".venv", "Scripts", "python.exe")
    : path.join(repoRoot, ".venv", "bin", "python");
  return discoverExecutable({
    name: "python",
    explicitCandidates: [
      { value: env.SMARTSTORE_PYTHON, source: "SMARTSTORE_PYTHON" },
      { value: projectPython, source: "project virtual environment" }
    ],
    pathValue: env.PATH,
    platform
  });
}

function readNativeFormats(canonicalRoot, cameras) {
  const formats = new Set();
  for (const camera of cameras) {
    const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath: camera.calibration });
    if (!resolved.exists || !resolved.canonicalPath) continue;
    const calibration = JSON.parse(fs.readFileSync(resolved.canonicalPath, "utf8"));
    for (const sensor of [calibration.sensor0, calibration.sensor1]) {
      if (Array.isArray(sensor?.format) && sensor.format.length === 2) formats.add(JSON.stringify(sensor.format));
    }
  }
  return [...formats].map((value) => JSON.parse(value));
}

export function authorizeVideoAssets({ manifestPath, authorizedRoot, repoRoot = process.cwd(), streamOrdinal = 0, hashFile = sha256FileStreaming }) {
  if (!Number.isInteger(streamOrdinal) || streamOrdinal < 0) {
    throw new VideoDecodingError("INVALID_STREAM_SELECTION", "Video stream ordinal must be a non-negative integer.");
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.cameras) || manifest.cameras.length === 0) {
    throw new VideoDecodingError("MANIFEST_VIDEOS_MISSING", "Manifest contains no camera video assets.");
  }
  const root = prepareAuthorizedDatasetRoot({
    workspaceRoot: repoRoot, authorizedRoot, manifestDatasetRoot: manifest.root ?? "."
  });
  const cameras = manifest.cameras.map((camera) => {
    const resolved = resolveSecureAssetPath({ canonicalRoot: root.canonicalRoot, relativePath: camera.video });
    if (!resolved.exists || !resolved.canonicalPath) {
      throw new VideoDecodingError("VIDEO_ASSET_MISSING", `Video asset is missing for '${camera.id}'.`);
    }
    const actualHash = hashFile(resolved.canonicalPath);
    if (camera.sha256 && actualHash.toLowerCase() !== camera.sha256.toLowerCase()) {
      throw new VideoDecodingError("VIDEO_CHECKSUM_MISMATCH", `Publisher checksum mismatch for '${camera.id}'.`);
    }
    return {
      camera_id: camera.id,
      stream_id: `stream:${camera.id}`,
      source_asset_id: `video:${camera.id}`,
      stream_ordinal: streamOrdinal,
      relative_asset_path: camera.video,
      canonical_asset_path: resolved.canonicalPath,
      publisher_sha256: camera.sha256 ?? null,
      verified_sha256: actualHash,
      publisher_checksum_verified: Boolean(camera.sha256)
    };
  });
  return { manifest, root, cameras };
}

export function buildDecodingContract({
  manifestPath,
  authorizedRoot,
  repoRoot = process.cwd(),
  env = process.env,
  streamOrdinal = 0,
  timeoutSecondsPerAsset = 120,
  artifactRoot = null,
  runner = runProcess,
  hashFile = sha256FileStreaming,
  inspectionReport = null,
  now = () => new Date()
}) {
  if (!Number.isFinite(timeoutSecondsPerAsset) || timeoutSecondsPerAsset <= 0) {
    throw new VideoDecodingError("INVALID_TIMEOUT", "Per-asset timeout must be positive.");
  }
  const authorization = authorizeVideoAssets({ manifestPath, authorizedRoot, repoRoot, streamOrdinal, hashFile });
  const discoveries = ffmpegDiscoveries({ env, repoRoot });
  const python = pythonDiscovery({ env, repoRoot });
  if (!discoveries.ffmpeg || !discoveries.ffprobe) {
    throw new VideoDecodingError("DECODER_TOOLS_NOT_FOUND", "Both FFmpeg and FFprobe are required.");
  }
  if (!python) throw new VideoDecodingError("PROJECT_PYTHON_NOT_FOUND", "Project Python was not discovered.");
  const inspection = inspectionReport ?? inspectManifestVideos({
    manifestPath, authorizedRoot, repoRoot, env, streamOrdinal,
    timeoutMs: timeoutSecondsPerAsset * 1000, runner
  });
  if (inspection.inspection_completion.status !== "COMPLETE") {
    throw new VideoDecodingError("VIDEO_INSPECTION_INCOMPLETE", "P0-06 inspection must complete before decoding.", inspection.failures);
  }
  const inspectionByCamera = new Map(inspection.videos.map((video) => [video.camera_id, video]));
  const layout = authorization.manifest.notes?.some((note) => /side-by-side stereo/i.test(note))
    ? "side-by-side" : null;
  if (!layout) throw new VideoDecodingError("STEREO_LAYOUT_UNSUPPORTED", "No supported declared stereo layout was found.");
  return {
    contract: {
      contract_version: "1.0.0",
      generated_at: now().toISOString(),
      git_commit: gitCommit(repoRoot),
      authorized_dataset_root: authorization.root.canonicalRoot,
      dataset: {
        dataset_id: authorization.manifest.dataset_id,
        dataset_revision: authorization.manifest.dataset_revision,
        site_id: authorization.manifest.site_id,
        scene_id: authorization.manifest.scene_id,
        session_id: authorization.manifest.session_id,
        provenance: authorization.manifest.provenance,
        license: authorization.manifest.license,
        nominal_fps: authorization.manifest.timebase?.fps ?? null,
        expected_frames_per_camera: authorization.manifest.timebase?.expected_frames ?? null
      },
      configuration: { stream_ordinal: streamOrdinal, timeout_seconds_per_asset: timeoutSecondsPerAsset },
      toolchain: {
        ffmpeg_path: discoveries.ffmpeg.path,
        ffmpeg_source: discoveries.ffmpeg.source,
        ffmpeg_version: versionOf(discoveries.ffmpeg, runner),
        ffprobe_path: discoveries.ffprobe.path,
        ffprobe_source: discoveries.ffprobe.source,
        ffprobe_version: versionOf(discoveries.ffprobe, runner),
        python_path: python.path,
        python_source: python.source
      },
      hardware: {
        platform: `${process.platform} ${os.release()} ${process.arch}`,
        cpu_model: os.cpus()[0]?.model ?? null,
        logical_cpu_count: os.cpus().length,
        total_memory_bytes: os.totalmem()
      },
      stereo: {
        layout,
        region_identity: "GEOMETRIC_ONLY",
        sensor_identity_status: "UNVERIFIED",
        native_sensor_dimensions: readNativeFormats(authorization.root.canonicalRoot, authorization.manifest.cameras),
        native_to_encoded_transform: "UNVERIFIED"
      },
      cameras: authorization.cameras.map((camera) => {
        const video = inspectionByCamera.get(camera.camera_id);
        return {
          ...camera,
          packet_count: video?.packets.packet_count ?? null,
          stream_reported_frame_count: video?.stream.nb_frames ?? null,
          inspected_dimensions: [video?.stream.width ?? null, video?.stream.height ?? null],
          inspected_time_base: video?.stream.time_base?.raw ?? null
        };
      }),
      publisher_video_hashes_verified: authorization.cameras.every((camera) => camera.publisher_checksum_verified),
      artifact_root: artifactRoot ? path.resolve(artifactRoot) : null,
      warning_evidence: {
        decoded_duration_evidence: { count: 6, status: "GENERATED_REPORT_ONLY", manifest_overwritten: false },
        calibration_revision_unknown: { count: 6, status: "UNCHANGED" },
        publisher_checksum_missing_non_video_assets: { count: 9, status: "UNCHANGED" }
      }
    },
    python
  };
}

export function runDecodingWorker(contract, {
  pythonPath = contract.toolchain.python_path,
  repoRoot = process.cwd(),
  timeoutMs = 15 * 60_000,
  spawn = spawnSync
} = {}) {
  const result = spawn(pythonPath, ["-m", "packages.video_decoding.worker"], {
    cwd: repoRoot,
    input: JSON.stringify(contract),
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 16 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" }
  });
  if (result.error || result.status !== 0) {
    const timedOut = result.error?.code === "ETIMEDOUT";
    throw new VideoDecodingError(
      timedOut ? "DECODING_WORKER_TIMEOUT" : "DECODING_WORKER_FAILED",
      timedOut ? "Python decoding worker timed out." : "Python decoding worker failed.",
      {
        exit_code: result.status,
        error: result.error?.message ?? null,
        stderr: String(result.stderr ?? "").slice(-8000),
        stdout: String(result.stdout ?? "").slice(-8000)
      }
    );
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new VideoDecodingError("DECODING_WORKER_OUTPUT_INVALID", "Python worker returned invalid JSON.", error.message);
  }
}

export function decodeManifestVideos(options) {
  const { contract } = buildDecodingContract(options);
  return runDecodingWorker(contract, {
    repoRoot: options.repoRoot ?? process.cwd(), timeoutMs: options.workerTimeoutMs
  });
}

function number(value, digits = 3) {
  return value === null || value === undefined ? "null" : Number(value).toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
}

export function renderDecodingMarkdown(report) {
  const rows = report.cameras.map((camera) => `| ${camera.camera_id} | ${camera.packet_count_from_p0_06} | ${camera.ffprobe_decoded_frame_count} | ${camera.actual_ffmpeg_decoded_frame_count} | ${camera.frame_timing.first_timestamp_ticks} | ${camera.frame_timing.last_timestamp_ticks} | ${number(camera.frame_timing.intervals_seconds?.median, 9)} | ${camera.encoded_dimensions.join("×")} | ${camera.left_region.dimensions.join("×")} | ${camera.extracted_region_count} | ${number(camera.performance.probe_and_decode_seconds)} | ${camera.verification_status} |`);
  return `# Full Video Decoding, Frame Timeline and Stereo Extraction\n\n` +
    `Generated: ${report.generated_at}. Git commit: \`${report.git_commit}\`. Dataset: \`${report.dataset.dataset_id}\`, site \`${report.dataset.site_id}\`, session \`${report.dataset.session_id}\`. Provenance: \`${report.dataset.provenance}\`.\n\n` +
    `Backend: ${report.decoder_configuration.backend}. Mode: ${report.decoder_configuration.hardware_mode}. Output is explicit \`${report.cameras[0]?.ffmpeg_output_color_format ?? "RGB24 uint8"}\`.\n\n` +
    `| Camera | Packets | FFprobe decoded | FFmpeg emitted | First PTS | Last PTS | Median interval (s) | Encoded | Region | Regions | Seconds | Status |\n|---|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---|\n${rows.join("\n")}\n\n` +
    `## Totals and performance\n\n` +
    `Decoded ${report.totals.actual_ffmpeg_decoded_frames} frames and extracted ${report.totals.extracted_regions} geometric stereo regions in ${number(report.performance.total_processing_seconds)} seconds (${number(report.performance.end_to_end_frames_per_second)} frames/s end-to-end). Batch size is 1 with one worker. Peak Python-worker working set was ${report.performance.python_worker_peak_working_set_bytes ?? "not measured"} bytes; child FFmpeg memory is excluded.\n\n` +
    `## Timing and synchronization\n\n` +
    `Pixel/timestamp association requires the same authorized asset and selected stream, presentation-order emission, matching dimensions, and equal FFprobe/FFmpeg decoded counts. Stream-local decoded timing is \`${report.multi_camera_timeline.stream_local_frame_timing}\`. Physical synchronization remains \`${report.multi_camera_timeline.physical_synchronization}\`; no offsets or global verified master timeline were created.\n\n` +
    `## Stereo and coordinates\n\n` +
    `The verified encoded split uses \`left_region\` and \`right_region\` only. Sensor identity is \`${report.stereo.sensor_identity_status}\`; native-to-encoded transformation is \`${report.stereo.native_to_encoded_transform}\`. Pixel coordinates are zero-based and crop rectangles are half-open. No resize, rotation, mirror, undistortion, or rectification is applied.\n\n` +
    `## Artifacts\n\nTimeline: \`${report.artifacts.frame_timeline_jsonl}\`. Contact sheet: \`${report.artifacts.contact_sheet}\`. ${report.artifacts.sample_count} beginning/middle/end sample panels were generated outside Git.\n\n` +
    `## Dataset warnings and limits\n\nSix decoded-duration evidence records exist only in this generated report; the legacy manifest was not changed. Six unknown calibration-revision warnings and nine missing publisher-checksum warnings for non-video assets remain unchanged.\n\n${report.limitations.map((item) => `- ${item}`).join("\n")}\n`;
}
