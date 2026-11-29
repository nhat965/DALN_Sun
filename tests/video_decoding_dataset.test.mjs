import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decodeManifestVideos } from "../packages/video_decoding/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("fully decodes all six real Site03 streams and extracts stereo regions", { timeout: 180_000 }, () => {
  const report = decodeManifestVideos({
    manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
    repoRoot,
    artifactRoot: null,
    timeoutSecondsPerAsset: 120,
    workerTimeoutMs: 180_000
  });
  assert.equal(report.completion.status, "COMPLETE");
  assert.equal(report.totals.ffprobe_decoded_frames, 3000);
  assert.equal(report.totals.actual_ffmpeg_decoded_frames, 3000);
  assert.equal(report.totals.successfully_emitted_frames, 3000);
  assert.equal(report.totals.extracted_regions, 6000);
  assert.equal(report.multi_camera_timeline.physical_synchronization, "UNVERIFIED");
  for (const camera of report.cameras) {
    assert.equal(camera.packet_count_from_p0_06, 500);
    assert.equal(camera.ffprobe_decoded_frame_count, 500);
    assert.equal(camera.actual_ffmpeg_decoded_frame_count, 500);
    assert.deepEqual(camera.encoded_dimensions, [1792, 672]);
    assert.deepEqual(camera.left_region.dimensions, [896, 672]);
    assert.deepEqual(camera.right_region.dimensions, [896, 672]);
    assert.equal(camera.extracted_region_count, 1000);
    assert.equal(camera.frame_timing.missing_effective_timestamp, 0);
    assert.equal(camera.frame_timing.duplicate_presentation_timestamps, 0);
    assert.equal(camera.frame_timing.non_monotonic_presentation_timestamps, 0);
    assert.equal(camera.frame_timing.first_timestamp_ticks, "0");
    assert.equal(camera.frame_timing.last_timestamp_ticks, "510976");
    assert.equal(camera.frame_timing.decoded_coverage_seconds, 100 / 3);
    assert.equal(camera.decoder_exit_status, 0);
  }
});
