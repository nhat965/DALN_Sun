import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  inspectManifestVideos,
  inspectVideoAsset,
  renderInspectionMarkdown
} from "../packages/video_inspection/index.mjs";

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "smartstore-video-synthetic-"));
  t.after(() => {
    const resolved = path.resolve(root);
    const temp = path.resolve(os.tmpdir());
    if (resolved.startsWith(`${temp}${path.sep}`) && path.basename(resolved).startsWith("smartstore-video-synthetic-")) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  });
  return root;
}

function ffprobePayload({ streamIndex = 0, secondVideoStream = false, timeBase = "1/1000" } = {}) {
  const streams = [
    ...(secondVideoStream ? [{ codec_type: "video", index: 0, time_base: "1/500", width: 10, height: 10 }] : []),
    {
      codec_type: "video", index: streamIndex, codec_name: "h264", profile: "High", pix_fmt: "yuv420p",
      width: 20, height: 10, sample_aspect_ratio: "1:1", display_aspect_ratio: "2:1",
      time_base: timeBase, r_frame_rate: "10/1", avg_frame_rate: "10/1", start_time: "0.000000",
      duration: "0.300000", nb_frames: "3"
    }
  ];
  return JSON.stringify({
    streams,
    packets: [0, 100, 200].map((pts) => ({ stream_index: streamIndex, pts, dts: pts, duration: 100, flags: pts === 0 ? "K__" : "___" })),
    format: { format_name: "mov,mp4", start_time: "0.000000", duration: "0.301000", size: "12", bit_rate: "320" }
  });
}

function baseArguments(root, relativePath, runner) {
  return {
    camera: { id: "camera-1", video: relativePath, sha256: "0".repeat(64) },
    manifest: { provenance: "synthetic", timebase: { fps: 10, expected_frames: 3 } },
    canonicalRoot: fs.realpathSync.native(root),
    ffprobe: { path: path.join(root, "ffprobe.exe"), source: "synthetic fixture" },
    runner
  };
}

test("inspects a Unicode and whitespace asset path through argument-array execution", (t) => {
  const root = temporaryRoot(t);
  const relative = path.join("thư mục có khoảng trắng", "video thử nghiệm.mp4");
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), "synthetic-not-a-real-video");
  let called = 0;
  const result = inspectVideoAsset(baseArguments(root, relative, (_executable, args) => {
    called += 1;
    assert.equal(args.at(-1), fs.realpathSync.native(path.join(root, relative)));
    return { ok: true, exitCode: 0, stdout: ffprobePayload(), stderr: "", error: null };
  }));
  assert.equal(called, 1);
  assert.equal(result.packets.packet_count, 3);
  assert.equal(result.frame_count_semantics.decoded_frame_count, null);
  assert.equal(result.duration_comparison.tolerance_seconds, 0.001);
});

test("blocks an unsafe path before FFprobe is invoked", (t) => {
  const root = temporaryRoot(t);
  let called = false;
  assert.throws(() => inspectVideoAsset(baseArguments(root, "../escape.mp4", () => {
    called = true;
  })), (error) => error.code === "PATH_TRAVERSAL");
  assert.equal(called, false);
});

test("propagates FFprobe process failure", (t) => {
  const root = temporaryRoot(t);
  fs.writeFileSync(path.join(root, "video.mp4"), "synthetic");
  assert.throws(() => inspectVideoAsset(baseArguments(root, "video.mp4", () => ({
    ok: false, exitCode: 7, stdout: "", stderr: "invalid container", error: null
  }))), (error) => error.code === "FFPROBE_FAILED" && error.details.exit_code === 7);
});

test("classifies FFprobe timeout", (t) => {
  const root = temporaryRoot(t);
  fs.writeFileSync(path.join(root, "video.mp4"), "synthetic");
  assert.throws(() => inspectVideoAsset(baseArguments(root, "video.mp4", () => ({
    ok: false, exitCode: null, stdout: "", stderr: "", error: "spawnSync ETIMEDOUT"
  }))), (error) => error.code === "FFPROBE_TIMEOUT");
});

test("rejects malformed FFprobe output", (t) => {
  const root = temporaryRoot(t);
  fs.writeFileSync(path.join(root, "video.mp4"), "synthetic");
  assert.throws(() => inspectVideoAsset(baseArguments(root, "video.mp4", () => ({
    ok: true, exitCode: 0, stdout: "not-json", stderr: "", error: null
  }))), (error) => error.code === "MALFORMED_FFPROBE_JSON");
});

test("rejects a selected stream with missing timebase metadata", (t) => {
  const root = temporaryRoot(t);
  fs.writeFileSync(path.join(root, "video.mp4"), "synthetic");
  const payload = JSON.parse(ffprobePayload());
  delete payload.streams[0].time_base;
  assert.throws(() => inspectVideoAsset(baseArguments(root, "video.mp4", () => ({
    ok: true, exitCode: 0, stdout: JSON.stringify(payload), stderr: "", error: null
  }))), (error) => error.code === "INVALID_TIMEBASE");
});

test("selects the requested video stream when multiple streams exist", (t) => {
  const root = temporaryRoot(t);
  fs.writeFileSync(path.join(root, "video.mp4"), "synthetic");
  const result = inspectVideoAsset({
    ...baseArguments(root, "video.mp4", () => ({
      ok: true, exitCode: 0, stdout: ffprobePayload({ streamIndex: 1, secondVideoStream: true }), stderr: "", error: null
    })),
    streamOrdinal: 1
  });
  assert.equal(result.stream.index, 1);
  assert.equal(result.stream.video_stream_count, 2);
});

test("multi-camera metadata alignment never upgrades physical synchronization", (t) => {
  const repoRoot = temporaryRoot(t);
  const datasetRoot = path.join(repoRoot, "dataset root");
  fs.mkdirSync(datasetRoot);
  fs.writeFileSync(path.join(repoRoot, "fake-ffprobe.exe"), "synthetic executable marker");
  for (const name of ["one.mp4", "two.mp4"]) fs.writeFileSync(path.join(datasetRoot, name), "synthetic");
  const manifestPath = path.join(repoRoot, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    $schema_version: "1.0.0", dataset_id: "synthetic-dataset", dataset_revision: "fixture",
    site_id: "synthetic-site", session_id: "synthetic-session", provenance: "synthetic", root: "dataset root",
    timebase: { fps: 10, expected_frames: 3, epoch: null, master: "unverified" },
    cameras: [{ id: "one", video: "one.mp4" }, { id: "two", video: "two.mp4" }]
  }));
  const runner = (_executable, args) => args[0] === "-version"
    ? { ok: true, exitCode: 0, stdout: "ffprobe synthetic 1.0", stderr: "", error: null }
    : { ok: true, exitCode: 0, stdout: ffprobePayload(), stderr: "", error: null };
  const report = inspectManifestVideos({
    manifestPath, authorizedRoot: datasetRoot, repoRoot,
    env: { ...process.env, SMARTSTORE_FFPROBE_PATH: path.join(repoRoot, "fake-ffprobe.exe") },
    runner, now: () => new Date("2026-01-01T00:00:00.000Z")
  });
  assert.equal(report.multi_camera.stream_local_timing_status, "ALIGNED_BY_REPORTED_METADATA");
  assert.equal(report.multi_camera.physical_synchronization_status, "UNVERIFIED");
  assert.match(renderInspectionMarkdown(report), /Physical synchronization is `UNVERIFIED`/);
});

test("returns a non-successful partial result when one camera asset is missing", (t) => {
  const repoRoot = temporaryRoot(t);
  const datasetRoot = path.join(repoRoot, "dataset");
  fs.mkdirSync(datasetRoot);
  fs.writeFileSync(path.join(datasetRoot, "present.mp4"), "synthetic");
  const fakeProbe = path.join(repoRoot, "ffprobe.exe");
  fs.writeFileSync(fakeProbe, "synthetic executable marker");
  const manifestPath = path.join(repoRoot, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    dataset_id: "synthetic", site_id: "site", session_id: "session", provenance: "synthetic", root: "dataset",
    timebase: { fps: 10, expected_frames: 3 },
    cameras: [{ id: "present", video: "present.mp4" }, { id: "missing", video: "missing.mp4" }]
  }));
  const runner = (_executable, args) => args[0] === "-version"
    ? { ok: true, exitCode: 0, stdout: "ffprobe synthetic 1.0", stderr: "", error: null }
    : { ok: true, exitCode: 0, stdout: ffprobePayload(), stderr: "", error: null };
  const report = inspectManifestVideos({
    manifestPath, authorizedRoot: datasetRoot, repoRoot,
    env: { PATH: "", SMARTSTORE_FFPROBE_PATH: fakeProbe }, runner
  });
  assert.equal(report.verification_status, "PARTIAL");
  assert.deepEqual(report.inspection_completion, { requested_assets: 2, passed_assets: 1, failed_assets: 1, status: "PARTIAL" });
  assert.equal(report.failures[0].error.code, "VIDEO_ASSET_MISSING");
  assert.match(renderInspectionMarkdown(report), /Failed assets/);
});

test("fails clearly when FFprobe cannot be discovered", (t) => {
  const repoRoot = temporaryRoot(t);
  const datasetRoot = path.join(repoRoot, "dataset");
  fs.mkdirSync(datasetRoot);
  const manifestPath = path.join(repoRoot, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({
    dataset_id: "synthetic", root: "dataset", cameras: [{ id: "one", video: "one.mp4" }]
  }));
  assert.throws(() => inspectManifestVideos({
    manifestPath, authorizedRoot: datasetRoot, repoRoot, env: { PATH: "" }
  }), (error) => error.code === "FFPROBE_NOT_FOUND");
});
