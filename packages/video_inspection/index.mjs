import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { ffmpegDiscoveries, runProcess } from "../environment_doctor/index.mjs";
import {
  prepareAuthorizedDatasetRoot,
  resolveSecureAssetPath
} from "../dataset_validation/secure_path.mjs";

export class VideoInspectionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "VideoInspectionError";
    this.code = code;
    this.details = details;
  }
}

const asNullableNumber = (value) => {
  if (value === undefined || value === null || value === "N/A" || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const asNullableInteger = (value) => {
  if (value === undefined || value === null || value === "N/A" || value === "") return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
};

export function parseRational(value, { allowZeroNumerator = true } = {}) {
  if (typeof value !== "string" || !/^-?\d+\/[1-9]\d*$/.test(value)) {
    throw new VideoInspectionError("INVALID_RATIONAL", `Invalid rational value '${value}'.`);
  }
  let numerator = BigInt(value.split("/")[0]);
  let denominator = BigInt(value.split("/")[1]);
  if (denominator <= 0n || (!allowZeroNumerator && numerator <= 0n)) {
    throw new VideoInspectionError("INVALID_RATIONAL", `Invalid rational value '${value}'.`);
  }
  const divisor = gcd(numerator < 0n ? -numerator : numerator, denominator);
  numerator /= divisor;
  denominator /= divisor;
  return {
    raw: value,
    numerator: numerator.toString(),
    denominator: denominator.toString(),
    value: Number(numerator) / Number(denominator)
  };
}

function gcd(left, right) {
  while (right !== 0n) [left, right] = [right, left % right];
  return left === 0n ? 1n : left;
}

function optionalRational(value, options) {
  if (value === undefined || value === null || value === "" || value === "N/A" || value === "0/0") return null;
  return parseRational(String(value), options);
}

export function normalizeTimestamp(ticks, timeBase) {
  const tickValue = asNullableInteger(ticks);
  if (tickValue === null) return null;
  const rational = typeof timeBase === "string"
    ? parseRational(timeBase, { allowZeroNumerator: false })
    : timeBase;
  if (!rational || BigInt(rational.numerator) <= 0n || BigInt(rational.denominator) <= 0n) {
    throw new VideoInspectionError("INVALID_TIMEBASE", "A positive rational timebase is required.");
  }
  const numerator = tickValue * BigInt(rational.numerator);
  const denominator = BigInt(rational.denominator);
  return {
    ticks: tickValue.toString(),
    time_base: `${rational.numerator}/${rational.denominator}`,
    seconds: Number(numerator) / Number(denominator),
    exact_seconds: `${numerator}/${denominator}`
  };
}

function numericStats(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  const median = sorted.length % 2 === 1
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  const mean = total / sorted.length;
  const variance = sorted.reduce((sum, value) => sum + ((value - mean) ** 2), 0) / sorted.length;
  return {
    minimum: sorted[0],
    maximum: sorted.at(-1),
    mean,
    median,
    standard_deviation: Math.sqrt(variance)
  };
}

export function analyzePacketTimestamps(packets, timeBase, { discontinuityFactor = 1.5 } = {}) {
  const rational = typeof timeBase === "string"
    ? parseRational(timeBase, { allowZeroNumerator: false })
    : timeBase;
  const unitSeconds = rational.value;
  const ptsEntries = [];
  const dtsEntries = [];
  let missingPts = 0;
  let missingDts = 0;
  let missingDuration = 0;
  let negativePts = 0;
  let negativeDts = 0;
  let ptsOrderDecreases = 0;
  let dtsOrderDecreases = 0;
  let keyframes = 0;
  const packetFlagCounts = {};
  let previousPts = null;
  let previousDts = null;

  packets.forEach((packet, packetIndex) => {
    const pts = asNullableInteger(packet.pts);
    const dts = asNullableInteger(packet.dts);
    const duration = asNullableInteger(packet.duration);
    const flags = typeof packet.flags === "string" ? packet.flags : null;
    if (flags !== null) {
      packetFlagCounts[flags] = (packetFlagCounts[flags] ?? 0) + 1;
      if (flags.includes("K")) keyframes += 1;
    }
    if (pts === null) missingPts += 1;
    else {
      if (pts < 0n) negativePts += 1;
      if (previousPts !== null && pts < previousPts) ptsOrderDecreases += 1;
      ptsEntries.push({ packetIndex, pts, duration });
      previousPts = pts;
    }
    if (dts === null) missingDts += 1;
    else {
      if (dts < 0n) negativeDts += 1;
      if (previousDts !== null && dts < previousDts) dtsOrderDecreases += 1;
      dtsEntries.push(dts);
      previousDts = dts;
    }
    if (duration === null) missingDuration += 1;
  });

  const presentation = [...ptsEntries].sort((a, b) => a.pts < b.pts ? -1 : a.pts > b.pts ? 1 : a.packetIndex - b.packetIndex);
  const intervalTicks = [];
  let duplicatePts = 0;
  for (let index = 1; index < presentation.length; index += 1) {
    const delta = presentation[index].pts - presentation[index - 1].pts;
    if (delta === 0n) duplicatePts += 1;
    else if (delta > 0n) intervalTicks.push(Number(delta));
  }
  let duplicateDts = 0;
  const dtsKeys = new Set();
  for (const dts of dtsEntries) {
    const key = dts.toString();
    if (dtsKeys.has(key)) duplicateDts += 1;
    dtsKeys.add(key);
  }

  const tickStats = numericStats(intervalTicks);
  const intervalStats = tickStats && Object.fromEntries(
    Object.entries(tickStats).map(([key, value]) => [key, value * unitSeconds])
  );
  const suspectedDiscontinuities = tickStats
    ? intervalTicks.filter((value) => value > tickStats.median * discontinuityFactor).length
    : 0;
  const variability = intervalStats?.standard_deviation ?? null;
  const timingClassification = intervalTicks.length < 2
    ? "INSUFFICIENT_PACKET_EVIDENCE"
    : variability <= Math.max(unitSeconds * 0.5, 1e-9)
      ? "CFR_LIKE_PACKET_TIMING"
      : "VFR_LIKE_PACKET_TIMING";
  const first = presentation[0] ?? null;
  const last = presentation.at(-1) ?? null;
  const presentationSpan = first && last ? Number(last.pts - first.pts) * unitSeconds : null;
  const lastDuration = last?.duration === null || last?.duration === undefined ? null : Number(last.duration) * unitSeconds;

  return {
    evidence_level: "packet",
    packet_count: packets.length,
    timestamp_time_base: rational,
    missing: { pts: missingPts, dts: missingDts, duration: missingDuration },
    duplicates: { pts: duplicatePts, dts: duplicateDts },
    negative: { pts: negativePts, dts: negativeDts },
    ordering: {
      pts_decreases_in_decode_order: ptsOrderDecreases,
      dts_decreases_in_decode_order: dtsOrderDecreases,
      b_frame_reordering_evidence: ptsOrderDecreases > 0 && dtsOrderDecreases === 0,
      suspected_decode_timestamp_resets: dtsOrderDecreases
    },
    flags: { keyframe_packets: keyframes, counts: packetFlagCounts },
    intervals: {
      count: intervalTicks.length,
      ticks: tickStats,
      seconds: intervalStats,
      suspected_discontinuities: suspectedDiscontinuities,
      discontinuity_rule: `positive presentation interval > ${discontinuityFactor} × median packet PTS interval`
    },
    presentation: {
      first: first ? normalizeTimestamp(first.pts, rational) : null,
      last: last ? normalizeTimestamp(last.pts, rational) : null,
      span_seconds: presentationSpan,
      coverage_seconds: presentationSpan === null || lastDuration === null ? null : presentationSpan + lastDuration,
      last_packet_duration_seconds: lastDuration
    },
    timing_classification: timingClassification,
    frame_level_verified: false
  };
}

export function parseFfprobeJson(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch (error) {
    throw new VideoInspectionError("MALFORMED_FFPROBE_JSON", "FFprobe output is not valid JSON.", error.message);
  }
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.streams) || !parsed.format || !Array.isArray(parsed.packets)) {
    throw new VideoInspectionError("INCOMPLETE_FFPROBE_OUTPUT", "FFprobe JSON must contain streams, format, and packets.");
  }
  return parsed;
}

export function selectVideoStream(streams, streamOrdinal = 0) {
  if (!Number.isInteger(streamOrdinal) || streamOrdinal < 0) {
    throw new VideoInspectionError("INVALID_STREAM_SELECTION", "Video stream ordinal must be a non-negative integer.");
  }
  const videoStreams = streams.filter((stream) => stream.codec_type === "video");
  if (videoStreams.length === 0) throw new VideoInspectionError("VIDEO_STREAM_MISSING", "No video stream was reported.");
  if (!videoStreams[streamOrdinal]) {
    throw new VideoInspectionError(
      "VIDEO_STREAM_SELECTION_MISSING",
      `Requested video stream ordinal ${streamOrdinal}, but ${videoStreams.length} video stream(s) exist.`
    );
  }
  return { stream: videoStreams[streamOrdinal], videoStreamCount: videoStreams.length };
}

function ffprobeArgs(relativePath) {
  return [
    "-v", "error",
    "-select_streams", "v",
    "-show_entries",
    "format=format_name,duration,start_time,size,bit_rate:stream=index,codec_type,codec_name,profile,pix_fmt,width,height,sample_aspect_ratio,display_aspect_ratio,start_time,duration,time_base,r_frame_rate,avg_frame_rate,nb_frames,color_range,color_space,color_transfer,color_primaries:stream_tags=rotate:stream_side_data=rotation:packet=stream_index,pts,dts,pts_time,dts_time,duration,duration_time,flags",
    "-show_format", "-show_streams", "-show_packets", "-of", "json", relativePath
  ];
}

function processFfprobe({ executable, assetPath, displayPath, timeoutMs, runner }) {
  const args = ffprobeArgs(assetPath);
  const result = runner(executable, args, { timeout: timeoutMs });
  if (!result.ok) {
    const timedOut = /timed out|ETIMEDOUT/i.test(`${result.error ?? ""} ${result.stderr ?? ""}`);
    throw new VideoInspectionError(
      timedOut ? "FFPROBE_TIMEOUT" : "FFPROBE_FAILED",
      timedOut ? `FFprobe timed out for '${displayPath}'.` : `FFprobe failed for '${displayPath}'.`,
      { exit_code: result.exitCode, stderr: result.stderr, error: result.error }
    );
  }
  return { parsed: parseFfprobeJson(result.stdout), args: ffprobeArgs(displayPath) };
}

function normalizeStream(stream, videoStreamCount) {
  const timeBase = optionalRational(stream.time_base, { allowZeroNumerator: false });
  if (!timeBase) throw new VideoInspectionError("INVALID_TIMEBASE", "Selected video stream has no valid positive time_base.");
  const rotation = asNullableNumber(stream.tags?.rotate)
    ?? asNullableNumber(stream.side_data_list?.find((item) => item.rotation !== undefined)?.rotation);
  return {
    provenance: "stream-reported by FFprobe",
    video_stream_count: videoStreamCount,
    index: asNullableNumber(stream.index),
    codec_name: stream.codec_name ?? null,
    codec_profile: stream.profile ?? null,
    pixel_format: stream.pix_fmt ?? null,
    width: asNullableNumber(stream.width),
    height: asNullableNumber(stream.height),
    sample_aspect_ratio: stream.sample_aspect_ratio ?? null,
    display_aspect_ratio: stream.display_aspect_ratio ?? null,
    rotation_degrees: rotation,
    color: {
      range: stream.color_range ?? null,
      space: stream.color_space ?? null,
      transfer: stream.color_transfer ?? null,
      primaries: stream.color_primaries ?? null
    },
    start_time_seconds: asNullableNumber(stream.start_time),
    duration_seconds: asNullableNumber(stream.duration),
    time_base: timeBase,
    r_frame_rate: optionalRational(stream.r_frame_rate),
    avg_frame_rate: optionalRational(stream.avg_frame_rate),
    nb_frames: asNullableNumber(stream.nb_frames)
  };
}

function normalizeFormat(format) {
  return {
    provenance: "container-reported by FFprobe",
    format_name: format.format_name ?? null,
    duration_seconds: asNullableNumber(format.duration),
    start_time_seconds: asNullableNumber(format.start_time),
    size_bytes: asNullableNumber(format.size),
    bit_rate: asNullableNumber(format.bit_rate)
  };
}

function durationComparison(manifestFps, declaredFrames, format, stream, packetAnalysis) {
  const declaredDuration = manifestFps && declaredFrames ? declaredFrames / manifestFps : null;
  const values = {
    manifest_derived_cfr_seconds: declaredDuration,
    container_reported_seconds: format.duration_seconds,
    stream_reported_seconds: stream.duration_seconds,
    packet_presentation_span_seconds: packetAnalysis.presentation.span_seconds,
    packet_coverage_seconds: packetAnalysis.presentation.coverage_seconds,
    decoded_duration_seconds: null
  };
  const reference = packetAnalysis.presentation.coverage_seconds;
  const differences = Object.fromEntries(Object.entries(values).map(([key, value]) => [
    key,
    value === null || reference === null ? null : value - reference
  ]));
  return {
    values,
    difference_from_packet_coverage_seconds: differences,
    tolerance_seconds: stream.time_base.value,
    tolerance_basis: "one selected-stream timebase tick; comparison only, not equality proof"
  };
}

export function inspectVideoAsset({
  camera,
  manifest,
  publisherVideo = null,
  calibrationMetadata = null,
  canonicalRoot,
  ffprobe,
  streamOrdinal = 0,
  timeoutMs = 30_000,
  runner = runProcess
}) {
  const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath: camera.video });
  if (!resolved.exists) throw new VideoInspectionError("VIDEO_ASSET_MISSING", `Video asset '${camera.video}' does not exist.`);
  if (!fs.statSync(resolved.canonicalPath).isFile()) {
    throw new VideoInspectionError("VIDEO_ASSET_NOT_FILE", `Video asset '${camera.video}' is not a regular file.`);
  }
  const { parsed, args } = processFfprobe({
    executable: ffprobe.path,
    assetPath: resolved.canonicalPath,
    displayPath: camera.video,
    timeoutMs,
    runner
  });
  const { stream: selected, videoStreamCount } = selectVideoStream(parsed.streams, streamOrdinal);
  const stream = normalizeStream(selected, videoStreamCount);
  const format = normalizeFormat(parsed.format);
  const packets = parsed.packets.filter((packet) => packet.stream_index === selected.index);
  const packetAnalysis = analyzePacketTimestamps(packets, stream.time_base);
  const manifestFps = asNullableNumber(manifest.timebase?.fps);
  const declaredFrames = asNullableNumber(manifest.timebase?.expected_frames);
  return {
    camera_id: camera.id,
    source_asset_id: `video:${camera.id}`,
    source_path: camera.video,
    asset_provenance: manifest.provenance ?? null,
    publisher_sha256: camera.sha256 ?? null,
    manifest_declared: {
      provenance: "tracked manifest declaration",
      fps: manifestFps,
      expected_frames: declaredFrames,
      epoch: manifest.timebase?.epoch ?? null,
      master: manifest.timebase?.master ?? null
    },
    publisher_declared: publisherVideo ? {
      provenance: "publisher source manifest",
      camera_id: publisherVideo.camera ?? null,
      file: publisherVideo.file ?? null,
      recording_timestamp: publisherVideo.timestamp ?? null,
      fps: asNullableNumber(publisherVideo.fps)
    } : null,
    calibration_declared: calibrationMetadata,
    container: format,
    stream,
    packets: packetAnalysis,
    duration_comparison: durationComparison(manifestFps, declaredFrames, format, stream, packetAnalysis),
    frame_count_semantics: {
      manifest_declared_expected_frames: declaredFrames,
      stream_reported_nb_frames: stream.nb_frames,
      packet_count: packetAnalysis.packet_count,
      decoded_frame_count: null,
      statement: "Packet count and stream nb_frames are not treated as decoded frame count. Full decoding is deferred to P0-07."
    },
    command: { executable_source: ffprobe.source, arguments: args },
    inspection_status: "PASS"
  };
}

function inspectVersion(executable, runner) {
  const result = runner(executable.path, ["-version"], { timeout: 20_000 });
  if (!result.ok) throw new VideoInspectionError("FFPROBE_UNUSABLE", "FFprobe executable failed its version check.", result);
  return result.stdout.split(/\r?\n/, 1)[0];
}

function gitCommit(repoRoot) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8", windowsHide: true });
  return result.status === 0 ? result.stdout.trim() : "unavailable";
}

function alignmentSummary(videos) {
  const signatures = (selector) => new Set(videos.map(selector));
  const equalTimebase = signatures((video) => video.stream.time_base.raw).size === 1;
  const equalStart = signatures((video) => String(video.stream.start_time_seconds)).size === 1;
  const equalPackets = signatures((video) => String(video.packets.packet_count)).size === 1;
  const equalCoverage = signatures((video) => String(video.packets.presentation.coverage_seconds)).size === 1;
  const equalFps = signatures((video) => String(video.stream.avg_frame_rate?.raw ?? null)).size === 1;
  const publisherTimestamps = videos.map((video) => video.publisher_declared?.recording_timestamp ?? null);
  const publisherTimestampAvailable = publisherTimestamps.every((value) => value !== null);
  const equalPublisherTimestamp = publisherTimestampAvailable && new Set(publisherTimestamps).size === 1;
  return {
    metadata_level_alignment: { equal_timebase: equalTimebase, equal_stream_start: equalStart, equal_packet_count: equalPackets, equal_packet_coverage: equalCoverage, equal_average_frame_rate: equalFps, equal_publisher_timestamp: equalPublisherTimestamp },
    stream_local_timing_status: equalTimebase && equalStart && equalPackets && equalCoverage && equalFps ? "ALIGNED_BY_REPORTED_METADATA" : "METADATA_DIFFERENCES_DETECTED",
    session_relative_time_status: "DECLARED_BY_PUBLISHER_METADATA_NOT_INDEPENDENTLY_VERIFIED",
    physical_synchronization_status: "UNVERIFIED",
    rationale: "Equal relative timestamps, FPS, counts, and anonymized publisher timestamps do not prove the cameras observed the same physical instant. No independent clock/trigger evidence was available."
  };
}

function readJsonAsset(canonicalRoot, relativePath, code) {
  if (!relativePath) return null;
  const resolved = resolveSecureAssetPath({ canonicalRoot, relativePath });
  if (!resolved.exists) throw new VideoInspectionError(code, `Metadata asset '${relativePath}' does not exist.`);
  try {
    return JSON.parse(fs.readFileSync(resolved.canonicalPath, "utf8"));
  } catch (error) {
    throw new VideoInspectionError(code, `Metadata asset '${relativePath}' is not valid JSON.`, error.message);
  }
}

function calibrationSummary(calibration) {
  if (!calibration) return null;
  const sensors = ["sensor0", "sensor1"].filter((key) => calibration[key]).map((key) => ({
    calibration_key: key,
    sensor_id: calibration[key]["sensor-id"] ?? null,
    model: calibration[key].model ?? null,
    native_format: Array.isArray(calibration[key].format) ? calibration[key].format : null
  }));
  return {
    provenance: "publisher calibration JSON",
    camera_id: calibration["camera-id"] ?? null,
    sensors,
    sensor_to_encoded_half_mapping: "UNVERIFIED"
  };
}

export function inspectManifestVideos({
  manifestPath,
  authorizedRoot,
  repoRoot = process.cwd(),
  env = process.env,
  streamOrdinal = 0,
  timeoutMs = 30_000,
  runner = runProcess,
  now = () => new Date()
}) {
  const started = performance.now();
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(manifest.cameras) || manifest.cameras.length === 0) {
    throw new VideoInspectionError("MANIFEST_VIDEOS_MISSING", "Manifest contains no camera video assets.");
  }
  const root = prepareAuthorizedDatasetRoot({
    workspaceRoot: repoRoot,
    authorizedRoot,
    manifestDatasetRoot: manifest.root ?? "."
  });
  const discovery = ffmpegDiscoveries({ env, repoRoot });
  if (!discovery.ffprobe) throw new VideoInspectionError("FFPROBE_NOT_FOUND", "FFprobe executable was not discovered.");
  const ffprobeVersion = inspectVersion(discovery.ffprobe, runner);
  const publisherManifest = readJsonAsset(root.canonicalRoot, manifest.manifest_file, "PUBLISHER_MANIFEST_INVALID");
  const publisherVideos = new Map((publisherManifest?.videos ?? []).map((video) => [video.camera, video]));
  const inspectionResults = manifest.cameras.map((camera) => {
    try {
      const calibration = readJsonAsset(root.canonicalRoot, camera.calibration, "CALIBRATION_METADATA_INVALID");
      return { ok: true, video: inspectVideoAsset({
        camera,
        manifest,
        publisherVideo: publisherVideos.get(camera.id) ?? null,
        calibrationMetadata: calibrationSummary(calibration),
        canonicalRoot: root.canonicalRoot,
        ffprobe: discovery.ffprobe,
        streamOrdinal,
        timeoutMs,
        runner
      }) };
    } catch (error) {
      return {
        ok: false,
        failure: {
          camera_id: camera.id ?? null,
          source_path: camera.video ?? null,
          inspection_status: "FAIL",
          error: { code: error.code ?? "VIDEO_INSPECTION_FAILED", message: error.message, details: error.details ?? null }
        }
      };
    }
  });
  const videos = inspectionResults.filter((result) => result.ok).map((result) => result.video);
  const failures = inspectionResults.filter((result) => !result.ok).map((result) => result.failure);
  const nativeFormats = [...new Set(videos.flatMap((video) =>
    (video.calibration_declared?.sensors ?? [])
      .map((sensor) => sensor.native_format)
      .filter(Array.isArray)
      .map((format) => JSON.stringify(format))
  ))].map((value) => JSON.parse(value));
  const missingPublisherChecksums = [manifest.manifest_file, manifest.annotation_file, manifest.scene_calibration_file]
    .filter(Boolean).length + manifest.cameras.filter((camera) => camera.calibration && !camera.calibration_sha256).length;
  const report = {
    report_version: "1.0.0",
    report_type: "video-inspection-and-timebase-analysis",
    generated_at: now().toISOString(),
    git_commit: gitCommit(repoRoot),
    dataset: {
      dataset_id: manifest.dataset_id ?? null,
      dataset_revision: manifest.dataset_revision ?? null,
      manifest_schema_version: manifest.$schema_version ?? null,
      site_id: manifest.site_id ?? null,
      session_id: manifest.session_id ?? null,
      provenance: manifest.provenance ?? null
    },
    publisher_session_metadata: publisherManifest ? {
      provenance: "publisher source manifest",
      type: publisherManifest.type ?? null,
      scene_key: publisherManifest["scene-key"] ?? null,
      epoch: publisherManifest.epoch ?? null,
      video_count: Array.isArray(publisherManifest.videos) ? publisherManifest.videos.length : null
    } : null,
    inspection_configuration: {
      manifest_path: path.relative(repoRoot, path.resolve(manifestPath)),
      authorized_dataset_root: path.relative(repoRoot, root.canonicalRoot),
      selected_video_stream_ordinal: streamOrdinal,
      timeout_ms_per_asset: timeoutMs,
      ffprobe_version: ffprobeVersion,
      ffprobe_discovery_source: discovery.ffprobe.source,
      packet_data_retained: false
    },
    inspection_completion: {
      requested_assets: manifest.cameras.length,
      passed_assets: videos.length,
      failed_assets: failures.length,
      status: failures.length === 0 ? "COMPLETE" : videos.length === 0 ? "FAILED" : "PARTIAL"
    },
    videos,
    failures,
    multi_camera: videos.length > 0 ? alignmentSummary(videos) : {
      metadata_level_alignment: null,
      stream_local_timing_status: "NOT_EVALUATED",
      session_relative_time_status: "NOT_EVALUATED",
      physical_synchronization_status: "UNVERIFIED",
      rationale: "No video asset completed inspection."
    },
    stereo_metadata: {
      manifest_declared_layout: manifest.notes?.some((note) => /side-by-side stereo/i.test(note)) ? "side-by-side" : null,
      encoded_dimensions_consistent: videos.length > 0 ? videos.every((video) => video.stream.width === videos[0].stream.width && video.stream.height === videos[0].stream.height) : null,
      encoded_width_divisible_by_two: videos.length > 0 ? videos.every((video) => Number.isInteger(video.stream.width / 2)) : null,
      inferred_half_width_if_side_by_side: videos.length > 0 && videos.every((video) => Number.isInteger(video.stream.width / 2)) ? videos[0].stream.width / 2 : null,
      sensor_ordering: "UNVERIFIED",
      native_sensor_dimensions: nativeFormats,
      native_to_encoded_transform: "UNVERIFIED",
      limitation: "The half-width is a geometric consequence only when the publisher-declared side-by-side layout is accepted; left/right sensor identity is not inferred."
    },
    warning_evidence: {
      video_duration_warnings: { previous_count: manifest.cameras.length, inspected_count: videos.length, additional_evidence: "container, stream, and packet-level durations recorded for passed assets", resolved_in_manifest: false },
      calibration_revision_unknown: { count: manifest.cameras.length, status: "UNCHANGED" },
      publisher_checksum_missing_non_video_assets: { count: missingPublisherChecksums, status: "UNCHANGED" }
    },
    timeline_contract: {
      required_fields: ["dataset_id", "site_id", "session_id", "camera_id", "stream_id", "source_asset_id", "source_stream_index", "source_timestamp_ticks", "source_time_base", "presentation_timestamp", "relative_stream_time", "session_time", "frame_index", "synchronization_status", "timestamp_provenance", "validation_status"],
      rules: [
        "Source timestamps remain integer ticks with a rational timebase.",
        "Relative stream time is stream-local and does not imply physical synchronization.",
        "Session time and frame index remain null until independent evidence or decoding establishes them.",
        "No global master timeline is constructed by this inspection."
      ]
    },
    verification_status: failures.length === 0
      ? "PASS_WITH_UNVERIFIED_PHYSICAL_SYNCHRONIZATION"
      : videos.length === 0 ? "FAIL" : "PARTIAL",
    limitations: [
      "No frame was decoded; frame count, frame-level timing, and decoded duration remain unverified until P0-07.",
      "Packet timing is container evidence and is not detector, tracker, or visual synchronization evidence.",
      "Absolute recording time is unavailable; the declared 1970 epoch is anonymized.",
      "Physical synchronization lacks independent publisher trigger/clock evidence."
    ]
  };
  report.inspection_runtime_ms = Number((performance.now() - started).toFixed(3));
  return report;
}

function formatNumber(value, digits = 6) {
  return value === null || value === undefined ? "null" : Number(value).toFixed(digits).replace(/0+$/, "").replace(/\.$/, "");
}

export function renderInspectionMarkdown(report) {
  const rows = report.videos.map((video) => [
    video.camera_id,
    video.stream.codec_name,
    `${video.stream.width}×${video.stream.height}`,
    video.stream.nb_frames,
    video.packets.packet_count,
    video.stream.time_base.raw,
    video.stream.avg_frame_rate?.raw ?? "null",
    formatNumber(video.stream.duration_seconds),
    formatNumber(video.packets.presentation.coverage_seconds),
    video.packets.intervals.suspected_discontinuities,
    video.inspection_status
  ].join(" | "));
  const failureSection = report.failures.length === 0 ? "" :
    `## Failed assets\n\n${report.failures.map((failure) => `- \`${failure.camera_id}\`: \`${failure.error.code}\` — ${failure.error.message}`).join("\n")}\n\n`;
  return `# Video Inspection and Multi-Camera Timebase Analysis\n\n` +
    `Generated: ${report.generated_at}. Git commit: \`${report.git_commit}\`. Dataset: \`${report.dataset.dataset_id}\`, site \`${report.dataset.site_id}\`, session \`${report.dataset.session_id}\`. Asset provenance: \`${report.dataset.provenance}\`.\n\n` +
    `FFprobe: \`${report.inspection_configuration.ffprobe_version}\`. Selected video stream ordinal: ${report.inspection_configuration.selected_video_stream_ordinal}. Packet rows are summarized and are not stored in this report.\n\n` +
    `| Camera | Codec | Encoded size | Stream nb_frames | Packets | Timebase | avg FPS | Stream duration (s) | Packet coverage (s) | Suspected gaps | Status |\n` +
    `|---|---|---:|---:|---:|---|---|---:|---:|---:|---|\n` +
    `${rows.map((row) => `| ${row} |`).join("\n")}\n\n` + failureSection +
    `## Interpretation\n\n` +
    `The ${report.videos.length} inspected stream(s) are \`${report.multi_camera.stream_local_timing_status}\` at metadata/packet level. Physical synchronization is \`${report.multi_camera.physical_synchronization_status}\`: equal FPS, counts, start timestamps, and stream-local coverage are not independent evidence that each camera observed the same physical instant. The anonymized epoch is publisher metadata, not verified UTC recording time.\n\n` +
    `Packet PTS was analyzed in presentation order; DTS was checked in decode order. PTS decreases in packet order are retained as B-frame reordering evidence, not labeled as timestamp failure. Packet count and \`nb_frames\` are not decoded frame counts.\n\n` +
    `## Stereo metadata\n\n` +
    `Tracked manifest layout: \`${report.stereo_metadata.manifest_declared_layout ?? "not declared"}\`. If side-by-side, the encoded width is divisible into two ${report.stereo_metadata.inferred_half_width_if_side_by_side ?? "unknown"}×${report.videos[0]?.stream.height ?? "unknown"} regions. Calibration declares native sensor format(s) ${report.stereo_metadata.native_sensor_dimensions.map((format) => format.join("×")).join(", ") || "not available"}. Sensor ordering and the native-to-encoded transform remain unverified; no extraction, rectification, or calibration transform was performed.\n\n` +
    `## Warning evidence\n\n` +
    `${report.warning_evidence.video_duration_warnings.inspected_count} of ${report.warning_evidence.video_duration_warnings.previous_count} missing-duration warning(s) now have separate container-, stream-, and packet-reported evidence in this generated artifact, but the legacy manifest remains unchanged. ${report.warning_evidence.calibration_revision_unknown.count} calibration revision warning(s) and ${report.warning_evidence.publisher_checksum_missing_non_video_assets.count} missing publisher-checksum warning(s) remain unchanged.\n\n` +
    `## Limitations and next gate\n\n${report.limitations.map((item) => `- ${item}`).join("\n")}\n`;
}
