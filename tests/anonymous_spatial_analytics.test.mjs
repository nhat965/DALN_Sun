import test from "node:test";
import assert from "node:assert/strict";
import {
  assignZoneMembership,
  buildOccupancyObservations,
  extractDwellIntervals,
  extractPathFeatures,
  extractTransitionEvents,
  pointInPolygon,
  timestampSeconds,
  validateZones,
} from "../packages/anonymous_spatial_analytics/core.mjs";

const ts = (ticks, overrides = {}) => ({ status: "AVAILABLE", source: "PRESENTATION_TIMESTAMP", ticks, timebase: { numerator: 1, denominator: 10, unit: "second" }, ...overrides });
const point = (frameIndex, position, overrides = {}) => ({
  globalId: "g1", continuitySegmentId: "g1:s0", frameIndex, cameraId: "c1", sensorId: "sensor0",
  sessionId: "session", timelineId: "timeline", timestamp: ts(frameIndex * 10),
  lifecycleState: "ACTIVE", observationState: position ? "OBSERVED" : "MISSING",
  originalPosition: position, smoothedPosition: position?.map((value) => value + 0.5) ?? null,
  coordinateFrame: "dataset_world", unit: "metre", uncertaintyStatus: "UNKNOWN", sourceRef: `trajectory:${frameIndex}:${overrides.globalId ?? "g1"}`,
  ...overrides,
});
const scope = { dataset_id: "synthetic-dataset", site_id: "synthetic-site", scene_id: "synthetic-scene", session_id: "session" };
const zone = (id = "zone-a", vertices = [[0, 0], [2, 0], [2, 2], [0, 2]], overrides = {}) => ({
  zone_id: id, scope, coordinate_frame: "dataset_world", unit: "metre", provenance_classification: "SYNTHETIC", vertices, ...overrides,
});

test("straight-line path has analytical distance, duration, and speed", () => {
  const result = extractPathFeatures([point(0, [0, 0, 0]), point(1, [3, 4, 0])])[0];
  assert.equal(result.observedPathLength, 5);
  assert.equal(result.observedDuration, 1);
  assert.equal(result.meanObservedSpeed, 5);
});

test("multi-segment paths are not connected", () => {
  const rows = [point(0, [0, 0, 0]), point(1, [1, 0, 0]), point(2, [100, 0, 0], { continuitySegmentId: "g1:s1" }), point(3, [101, 0, 0], { continuitySegmentId: "g1:s1" })];
  assert.deepEqual(extractPathFeatures(rows).map((row) => row.observedPathLength), [1, 1]);
});

test("single valid point has zero path and unavailable mean speed", () => {
  const result = extractPathFeatures([point(0, [1, 1, 0])])[0];
  assert.equal(result.observedPathLength, 0);
  assert.equal(result.observedDuration, 0);
  assert.equal(result.meanObservedSpeed, null);
});

test("missing observation splits observed spans", () => {
  const result = extractPathFeatures([point(0, [0, 0, 0]), point(1, null), point(2, [10, 0, 0])]);
  assert.equal(result.length, 2);
  assert.equal(result.reduce((sum, row) => sum + row.observedPathLength, 0), 0);
});

test("continuity break creates separate features", () => {
  assert.equal(extractPathFeatures([point(0, [0, 0, 0]), point(1, [1, 0, 0], { continuitySegmentId: "g1:s1" })]).length, 2);
});

test("incompatible coordinate frames fail closed", () => {
  assert.throws(() => extractPathFeatures([point(0, [0, 0, 0]), point(1, [1, 0, 0], { coordinateFrame: "other" })]), { code: "ANALYTICS_SPATIAL_DOMAIN_MISMATCH" });
});

test("rational timebase converts ticks to seconds", () => {
  assert.equal(timestampSeconds({ status: "AVAILABLE", ticks: 15360, timebase: { numerator: 1, denominator: 15360, unit: "second" } }), 1);
});

test("zero-duration interval is accounted without dividing by zero", () => {
  const result = extractPathFeatures([point(0, [0, 0, 0]), point(1, [1, 0, 0], { timestamp: ts(0) })])[0];
  assert.equal(result.zeroDurationIntervalCount, 1);
  assert.equal(result.meanObservedSpeed, null);
});

test("invalid and non-monotonic timestamps fail closed", () => {
  assert.throws(() => timestampSeconds({ status: "MISSING" }), { code: "ANALYTICS_TIMESTAMP_UNAVAILABLE" });
  assert.throws(() => timestampSeconds({ status: "AVAILABLE", ticks: 1, timebase: { numerator: 1, denominator: 0, unit: "second" } }), { code: "ANALYTICS_TIMEBASE_INVALID" });
  assert.throws(() => extractPathFeatures([point(0, [0, 0, 0], { timestamp: ts(10) }), point(1, [1, 0, 0], { timestamp: ts(0) })]), { code: "ANALYTICS_TIMESTAMP_NON_MONOTONIC" });
});

test("per-camera occupancy never aggregates cameras", () => {
  const result = buildOccupancyObservations([point(0, [0, 0, 0]), point(0, [1, 0, 0], { cameraId: "c2", sourceRef: "trajectory:c2" })]);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map((row) => row.validPositionObservations), [1, 1]);
});

test("missing evidence remains distinct from observed absence", () => {
  const result = buildOccupancyObservations([point(0, null)])[0];
  assert.equal(result.missingPositionObservations, 1);
  assert.equal(result.validPositionObservations, 0);
  assert.equal(result.uniquePersonCountStatus, "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE");
});

test("terminated lifecycle without position is excluded from valid occupancy", () => {
  const result = buildOccupancyObservations([point(0, null, { lifecycleState: "TERMINATED" })])[0];
  assert.equal(result.terminatedLifecycleObservations, 1);
  assert.equal(result.validPositionObservations, 0);
});

test("anonymous identities remain separate observations without unique-person claim", () => {
  const result = buildOccupancyObservations([point(0, [0, 0, 0]), point(0, [1, 0, 0], { globalId: "g2", sourceRef: "trajectory:g2" })])[0];
  assert.equal(result.anonymousGlobalIdObservationCount, 2);
  assert.match(result.uniquePersonCountStatus, /^UNAVAILABLE/);
});

test("valid polygon membership is deterministic", () => {
  const zones = validateZones([zone()]);
  assert.equal(pointInPolygon([1, 1], zones[0].vertices), true);
  assert.equal(pointInPolygon([3, 3], zones[0].vertices), false);
});

test("polygon boundary policy is explicit", () => {
  const vertices = zone().vertices;
  assert.equal(pointInPolygon([0, 1], vertices, "INCLUDE"), true);
  assert.equal(pointInPolygon([0, 1], vertices, "EXCLUDE"), false);
});

test("invalid, degenerate, non-finite, and self-intersecting polygons are rejected", () => {
  assert.throws(() => validateZones([zone("bad", [[0, 0], [1, 1]])]), { code: "ANALYTICS_ZONE_GEOMETRY_INVALID" });
  assert.throws(() => validateZones([zone("flat", [[0, 0], [1, 0], [2, 0]])]), { code: "ANALYTICS_ZONE_DEGENERATE" });
  assert.throws(() => validateZones([zone("nan", [[0, 0], [1, Number.NaN], [0, 1]])]), { code: "ANALYTICS_ZONE_GEOMETRY_INVALID" });
  assert.throws(() => validateZones([zone("cross", [[0, 0], [2, 2], [0, 2], [2, 0]])]), { code: "ANALYTICS_ZONE_DEGENERATE" });
});

test("overlapping zones use sorted multi-membership", () => {
  const zones = validateZones([zone("b"), zone("a", [[1, 1], [3, 1], [3, 3], [1, 3]])]);
  const result = assignZoneMembership([point(0, [1.5, 1.5, 0])], zones)[0];
  assert.deepEqual(result.zoneIds, ["a", "b"]);
});

test("known dwell duration uses only intervals with both endpoints in zone", () => {
  const zones = validateZones([zone()]);
  const samples = assignZoneMembership([point(0, [1, 1, 0]), point(1, [1, 1, 0]), point(2, [1, 1, 0])], zones);
  const dwell = extractDwellIntervals(samples)[0];
  assert.equal(dwell.observedDuration, 2);
  assert.equal(dwell.observedIntervalCount, 2);
});

test("missing interval interrupts dwell", () => {
  const zones = validateZones([zone()]);
  const samples = assignZoneMembership([point(0, [1, 1, 0]), point(1, null), point(2, [1, 1, 0])], zones);
  assert.equal(extractDwellIntervals(samples).length, 0);
});

test("dwell reports left and right censoring without extrapolation", () => {
  const zones = validateZones([zone()]);
  const dwell = extractDwellIntervals(assignZoneMembership([point(0, [1, 1, 0]), point(1, [1, 1, 0])], zones))[0];
  assert.equal(dwell.leftCensored, true);
  assert.equal(dwell.rightCensored, true);
  assert.equal(dwell.boundaryTimeStatus, "INTERVAL_CENSORED_NO_CROSSING_INTERPOLATION");
});

test("zone entry and exit events use timestamp intervals", () => {
  const zones = validateZones([zone()]);
  const samples = assignZoneMembership([point(0, [3, 3, 0]), point(1, [1, 1, 0]), point(2, [3, 3, 0])], zones);
  assert.deepEqual(extractTransitionEvents(samples).map((row) => row.eventType), ["ENTRY", "EXIT"]);
});

test("observed zone change is not assigned an exact crossing time", () => {
  const zones = validateZones([zone("a"), zone("b", [[3, 0], [5, 0], [5, 2], [3, 2]])]);
  const event = extractTransitionEvents(assignZoneMembership([point(0, [1, 1, 0]), point(1, [4, 1, 0])], zones))[0];
  assert.equal(event.eventType, "OBSERVED_ZONE_CHANGE");
  assert.equal(event.exactCrossingTimeAvailable, false);
});

test("missing interval between zones emits no transition", () => {
  const zones = validateZones([zone("a"), zone("b", [[3, 0], [5, 0], [5, 2], [3, 2]])]);
  const samples = assignZoneMembership([point(0, [1, 1, 0]), point(1, null), point(2, [4, 1, 0])], zones);
  assert.equal(extractTransitionEvents(samples).length, 0);
});

test("duplicate transition events are suppressed", () => {
  const zones = validateZones([zone()]);
  const samples = assignZoneMembership([
    point(0, [3, 3, 0], { sourceRef: "a" }),
    point(0, [3, 3, 0], { sourceRef: "a-duplicate" }),
    point(1, [1, 1, 0], { sourceRef: "b" }),
    point(1, [1, 1, 0], { sourceRef: "b-duplicate" }),
  ], zones);
  assert.equal(extractTransitionEvents(samples).length, 1);
});

test("unknown uncertainty is preserved in membership", () => {
  const result = assignZoneMembership([point(0, [1, 1, 0])], validateZones([zone()]))[0];
  assert.equal(result.membershipState, "KNOWN_POINT_ESTIMATE_UNCERTAINTY_UNKNOWN");
  assert.equal(result.uncertaintyStatus, "UNKNOWN");
});

test("original and smoothed position modes are never mixed", () => {
  const rows = [point(0, [0, 0, 0]), point(1, [1, 0, 0])];
  const original = extractPathFeatures(rows, { positionMode: "ORIGINAL" })[0];
  const smoothed = extractPathFeatures(rows, { positionMode: "SMOOTHED_DERIVED" })[0];
  assert.equal(original.positionSource, "ORIGINAL");
  assert.equal(smoothed.positionSource, "SMOOTHED_DERIVED");
  assert.deepEqual(rows[0].originalPosition, [0, 0, 0]);
});

test("cross-session identity reuse fails closed", () => {
  assert.throws(() => extractPathFeatures([point(0, [0, 0, 0]), point(1, [1, 0, 0], { sessionId: "other" })]), { code: "ANALYTICS_CROSS_SESSION_FORBIDDEN" });
});

test("zone scope mismatch fails closed", () => {
  assert.throws(() => validateZones([zone("bad", undefined, { scope: { ...scope, site_id: "other" } })], scope), { code: "ANALYTICS_ZONE_SCOPE_MISMATCH" });
});

test("deterministic replay produces identical results", () => {
  const rows = [point(0, [0, 0, 0]), point(1, [1, 0, 0]), point(2, [2, 0, 0])];
  assert.deepEqual(extractPathFeatures(rows), extractPathFeatures(structuredClone(rows)));
});
