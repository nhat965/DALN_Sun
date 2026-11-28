import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzePacketTimestamps,
  normalizeTimestamp,
  parseFfprobeJson,
  parseRational,
  selectVideoStream,
  VideoInspectionError
} from "../packages/video_inspection/index.mjs";

test("parses and reduces rational timebases", () => {
  assert.deepEqual(parseRational("2/30720"), {
    raw: "2/30720", numerator: "1", denominator: "15360", value: 1 / 15360
  });
});

test("rejects malformed rationals", () => {
  for (const value of ["1/0", "abc", "1", "1/-2", null]) {
    assert.throws(() => parseRational(value), (error) => error.code === "INVALID_RATIONAL");
  }
});

test("normalizes integer ticks while retaining exact representation", () => {
  assert.deepEqual(normalizeTimestamp("1024", "1/15360"), {
    ticks: "1024", time_base: "1/15360", seconds: 1 / 15, exact_seconds: "1024/15360"
  });
});

test("records missing timestamps instead of replacing them with zero", () => {
  const result = analyzePacketTimestamps([{ pts: null, dts: "0", duration: null }], "1/1000");
  assert.deepEqual(result.missing, { pts: 1, dts: 0, duration: 1 });
  assert.equal(result.presentation.first, null);
});

test("detects duplicate presentation timestamps", () => {
  const result = analyzePacketTimestamps([
    { pts: "0", dts: "0", duration: "1" }, { pts: "0", dts: "1", duration: "1" }
  ], "1/10");
  assert.equal(result.duplicates.pts, 1);
});

test("retains negative timestamps as evidence", () => {
  const result = analyzePacketTimestamps([{ pts: "-1", dts: "-2", duration: "1" }], "1/10");
  assert.deepEqual(result.negative, { pts: 1, dts: 1 });
});

test("classifies stable packet timing as CFR-like", () => {
  const result = analyzePacketTimestamps([0, 2, 4, 6].map((pts) => ({ pts, dts: pts, duration: 2, flags: pts === 0 ? "K__" : "___" })), "1/30");
  assert.equal(result.timing_classification, "CFR_LIKE_PACKET_TIMING");
  assert.equal(result.intervals.seconds.median, 2 / 30);
  assert.deepEqual(result.flags, { keyframe_packets: 1, counts: { K__: 1, ___: 3 } });
});

test("classifies variable packet timing as VFR-like", () => {
  const result = analyzePacketTimestamps([0, 1, 3, 7].map((pts) => ({ pts, dts: pts, duration: 1 })), "1/30");
  assert.equal(result.timing_classification, "VFR_LIKE_PACKET_TIMING");
  assert.ok(result.intervals.suspected_discontinuities > 0);
});

test("distinguishes B-frame PTS reordering from DTS disorder", () => {
  const result = analyzePacketTimestamps([
    { pts: 0, dts: -2, duration: 1 }, { pts: 2, dts: -1, duration: 1 },
    { pts: 1, dts: 0, duration: 1 }, { pts: 3, dts: 1, duration: 1 }
  ], "1/15");
  assert.equal(result.ordering.pts_decreases_in_decode_order, 1);
  assert.equal(result.ordering.dts_decreases_in_decode_order, 0);
  assert.equal(result.ordering.suspected_decode_timestamp_resets, 0);
  assert.equal(result.ordering.b_frame_reordering_evidence, true);
  assert.equal(result.intervals.seconds.median, 1 / 15);
});

test("keeps different stream timebases distinct", () => {
  assert.notEqual(normalizeTimestamp(1, "1/1000").seconds, normalizeTimestamp(1, "1/90000").seconds);
});

test("parses the required FFprobe object shape", () => {
  assert.deepEqual(parseFfprobeJson('{"streams":[],"packets":[],"format":{}}').packets, []);
});

test("rejects malformed or incomplete FFprobe JSON", () => {
  assert.throws(() => parseFfprobeJson("{"), (error) => error.code === "MALFORMED_FFPROBE_JSON");
  assert.throws(() => parseFfprobeJson('{"streams":[]}'), (error) => error.code === "INCOMPLETE_FFPROBE_OUTPUT");
});

test("requires a valid explicit video stream ordinal", () => {
  const streams = [{ codec_type: "audio", index: 0 }, { codec_type: "video", index: 1 }];
  assert.equal(selectVideoStream(streams, 0).stream.index, 1);
  assert.throws(() => selectVideoStream(streams, 1), (error) => error.code === "VIDEO_STREAM_SELECTION_MISSING");
});

test("reports a missing video stream", () => {
  assert.throws(() => selectVideoStream([{ codec_type: "audio", index: 0 }], 0),
    (error) => error instanceof VideoInspectionError && error.code === "VIDEO_STREAM_MISSING");
});
