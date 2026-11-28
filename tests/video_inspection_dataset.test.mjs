import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { inspectManifestVideos } from "../packages/video_inspection/index.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("FFprobe inspects all six real Site03 video streams and packets", () => {
  const report = inspectManifestVideos({
    manifestPath: path.join(repoRoot, "datasets", "manifests", "perceive-site03-scenario007.json"),
    authorizedRoot: path.join(repoRoot, "datasets", "raw", "perceive"),
    repoRoot
  });
  assert.equal(report.videos.length, 6);
  assert.equal(report.multi_camera.physical_synchronization_status, "UNVERIFIED");
  for (const video of report.videos) {
    assert.equal(video.inspection_status, "PASS");
    assert.equal(video.stream.width, 1792);
    assert.equal(video.stream.height, 672);
    assert.equal(video.stream.nb_frames, 500);
    assert.equal(video.packets.packet_count, 500);
    assert.equal(video.frame_count_semantics.decoded_frame_count, null);
    assert.equal(video.packets.missing.pts, 0);
    assert.equal(video.packets.missing.dts, 0);
    assert.equal(video.packets.ordering.dts_decreases_in_decode_order, 0);
    assert.equal(video.packets.ordering.suspected_decode_timestamp_resets, 0);
    assert.ok(video.packets.flags.keyframe_packets > 0);
  }
});
