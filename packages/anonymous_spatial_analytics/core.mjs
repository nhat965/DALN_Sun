export class SpatialAnalyticsError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "SpatialAnalyticsError";
    this.code = code;
    this.details = details;
  }
}

const finitePoint = (value) => Array.isArray(value) && value.length >= 2 && value.every(Number.isFinite);
const distance = (a, b) => Math.hypot(...a.map((value, index) => value - b[index]));
const keyOf = (row) => `${row.globalId}\u0000${row.continuitySegmentId}`;

export function timestampSeconds(timestamp) {
  if (timestamp?.status !== "AVAILABLE") throw new SpatialAnalyticsError("ANALYTICS_TIMESTAMP_UNAVAILABLE", "Duration requires an available timestamp.");
  const ticks = timestamp.ticks;
  const timebase = timestamp.timebase;
  if (!Number.isInteger(ticks) || !Number.isInteger(timebase?.numerator) || !Number.isInteger(timebase?.denominator)
      || timebase.numerator <= 0 || timebase.denominator <= 0 || timebase.unit !== "second") {
    throw new SpatialAnalyticsError("ANALYTICS_TIMEBASE_INVALID", "Timestamp requires positive rational seconds.");
  }
  const seconds = ticks * timebase.numerator / timebase.denominator;
  if (!Number.isFinite(seconds)) throw new SpatialAnalyticsError("ANALYTICS_TIMESTAMP_INVALID", "Timestamp conversion is non-finite.");
  return seconds;
}

function selectedPosition(row, mode) {
  if (mode === "ORIGINAL") return row.originalPosition;
  if (mode === "SMOOTHED_DERIVED") return row.smoothedPosition;
  throw new SpatialAnalyticsError("ANALYTICS_POSITION_MODE_INVALID", `Unsupported position mode '${mode}'.`);
}

function assertCompatible(left, right) {
  if (left.globalId !== right.globalId) throw new SpatialAnalyticsError("ANALYTICS_CROSS_IDENTITY_FORBIDDEN", "Path intervals cannot cross Global IDs.");
  if (left.sessionId !== right.sessionId) throw new SpatialAnalyticsError("ANALYTICS_CROSS_SESSION_FORBIDDEN", "Path intervals cannot cross sessions.");
  if (left.continuitySegmentId !== right.continuitySegmentId) throw new SpatialAnalyticsError("ANALYTICS_CROSS_SEGMENT_FORBIDDEN", "Path intervals cannot cross continuity segments.");
  if (left.coordinateFrame !== right.coordinateFrame || left.unit !== right.unit) throw new SpatialAnalyticsError("ANALYTICS_SPATIAL_DOMAIN_MISMATCH", "Path intervals require compatible coordinate frame and unit.");
  if (left.timelineId !== right.timelineId) throw new SpatialAnalyticsError("ANALYTICS_TIMELINE_MISMATCH", "Path intervals require one compatible timeline.");
}

export function extractPathFeatures(points, { positionMode = "ORIGINAL" } = {}) {
  const groups = new Map();
  for (const point of points) {
    const key = keyOf(point);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  const features = [];
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.frameIndex - b.frameIndex || a.sourceRef.localeCompare(b.sourceRef));
    let span = [];
    let spanIndex = 0;
    const emit = () => {
      if (span.length === 0) return;
      let length = 0;
      let duration = 0;
      let zeroDurationIntervals = 0;
      for (let index = 1; index < span.length; index += 1) {
        const previous = span[index - 1];
        const current = span[index];
        assertCompatible(previous, current);
        const delta = timestampSeconds(current.timestamp) - timestampSeconds(previous.timestamp);
        if (delta < 0) throw new SpatialAnalyticsError("ANALYTICS_TIMESTAMP_NON_MONOTONIC", "Timestamps must be monotonic.");
        if (delta === 0) {
          zeroDurationIntervals += 1;
          continue;
        }
        length += distance(selectedPosition(previous, positionMode), selectedPosition(current, positionMode));
        duration += delta;
      }
      const first = span[0];
      const last = span.at(-1);
      const displacement = span.length === 1 ? 0 : distance(selectedPosition(first, positionMode), selectedPosition(last, positionMode));
      features.push({
        globalId: first.globalId,
        continuitySegmentId: first.continuitySegmentId,
        observedSpanId: `${first.continuitySegmentId}:observed-span:${String(spanIndex).padStart(4, "0")}`,
        positionSource: positionMode,
        coordinateFrame: first.coordinateFrame,
        unit: first.unit,
        timelineId: first.timelineId,
        timebase: first.timestamp.timebase,
        startTimestamp: first.timestamp,
        endTimestamp: last.timestamp,
        validPositionCount: span.length,
        sourceObservationCount: rows.length,
        missingObservationCount: rows.filter((row) => row.observationState === "MISSING").length,
        observedIntervalCount: Math.max(0, span.length - 1 - zeroDurationIntervals),
        zeroDurationIntervalCount: zeroDurationIntervals,
        observedPathLength: length,
        observedDuration: duration,
        netDisplacement: displacement,
        meanObservedSpeed: duration > 0 ? length / duration : null,
        observationCoverage: span.length / rows.length,
        uncertaintyStatus: span.every((row) => row.uncertaintyStatus === "AVAILABLE") ? "AVAILABLE" : "UNKNOWN",
        sourceRefs: span.map((row) => row.sourceRef),
      });
      span = [];
      spanIndex += 1;
    };
    for (const row of rows) {
      const position = selectedPosition(row, positionMode);
      if (row.observationState === "MISSING" || !finitePoint(position)) {
        emit();
        continue;
      }
      if (span.length > 0) assertCompatible(span.at(-1), row);
      span.push(row);
    }
    emit();
  }
  return features.sort((a, b) => a.globalId.localeCompare(b.globalId) || a.observedSpanId.localeCompare(b.observedSpanId));
}

export function buildOccupancyObservations(points) {
  const groups = new Map();
  for (const row of points) {
    const seconds = timestampSeconds(row.timestamp);
    const key = `${row.sessionId}\u0000${row.cameraId}\u0000${row.sensorId}\u0000${row.timelineId}\u0000${seconds}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map((rows) => {
    const first = rows[0];
    return {
      cameraId: first.cameraId,
      sensorId: first.sensorId,
      timelineId: first.timelineId,
      timestamp: first.timestamp,
      validPositionObservations: rows.filter((row) => row.observationState !== "MISSING" && finitePoint(row.originalPosition)).length,
      activeTrackObservations: rows.filter((row) => row.lifecycleState === "ACTIVE").length,
      missingPositionObservations: rows.filter((row) => row.observationState === "MISSING").length,
      terminatedLifecycleObservations: rows.filter((row) => row.lifecycleState === "TERMINATED").length,
      anonymousGlobalIdObservationCount: new Set(rows.map((row) => row.globalId)).size,
      uniquePersonCountStatus: "UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE",
      physicalSimultaneityStatus: "UNVERIFIED",
      sourceRefs: rows.map((row) => row.sourceRef).sort(),
    };
  }).sort((a, b) => a.cameraId.localeCompare(b.cameraId) || timestampSeconds(a.timestamp) - timestampSeconds(b.timestamp));
}

const orientation = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const onSegment = (point, a, b, epsilon = 1e-12) => Math.abs(orientation(a, b, point)) <= epsilon
  && point[0] >= Math.min(a[0], b[0]) - epsilon && point[0] <= Math.max(a[0], b[0]) + epsilon
  && point[1] >= Math.min(a[1], b[1]) - epsilon && point[1] <= Math.max(a[1], b[1]) + epsilon;

function intersects(a, b, c, d) {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (o1 === 0 && onSegment(c, a, b)) return true;
  if (o2 === 0 && onSegment(d, a, b)) return true;
  if (o3 === 0 && onSegment(a, c, d)) return true;
  if (o4 === 0 && onSegment(b, c, d)) return true;
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
}

export function validateZones(zones, expectedScope = null) {
  if (!Array.isArray(zones)) throw new SpatialAnalyticsError("ANALYTICS_ZONES_INVALID", "Zones must be an array.");
  const ids = new Set();
  return zones.map((zone) => {
    if (!zone || typeof zone.zone_id !== "string" || !zone.zone_id || ids.has(zone.zone_id)) throw new SpatialAnalyticsError("ANALYTICS_ZONE_ID_INVALID", "Zone identifiers must be non-empty and unique.");
    ids.add(zone.zone_id);
    if (zone.provenance_classification !== "SYNTHETIC" && zone.provenance_classification !== "REAL") throw new SpatialAnalyticsError("ANALYTICS_ZONE_PROVENANCE_INVALID", "Zone provenance must be REAL or SYNTHETIC.");
    if (expectedScope && ["dataset_id", "site_id", "scene_id", "session_id"].some((key) => zone.scope?.[key] !== expectedScope[key])) throw new SpatialAnalyticsError("ANALYTICS_ZONE_SCOPE_MISMATCH", "Zone scope is incompatible with the trajectory scope.");
    if (zone.coordinate_frame !== "dataset_world" || zone.unit !== "metre") throw new SpatialAnalyticsError("ANALYTICS_ZONE_SPATIAL_DOMAIN_MISMATCH", "Zones must use the authorized trajectory frame and unit.");
    const vertices = zone.vertices;
    if (!Array.isArray(vertices) || vertices.length < 3 || vertices.length > 10_000 || vertices.some((point) => !finitePoint(point) || point.length !== 2)) throw new SpatialAnalyticsError("ANALYTICS_ZONE_GEOMETRY_INVALID", "Zone polygon requires at least three finite 2D vertices.");
    const area = Math.abs(vertices.reduce((sum, point, index) => {
      const next = vertices[(index + 1) % vertices.length];
      return sum + point[0] * next[1] - next[0] * point[1];
    }, 0)) / 2;
    if (!(area > 0)) throw new SpatialAnalyticsError("ANALYTICS_ZONE_DEGENERATE", "Zone polygon area must be positive.");
    for (let i = 0; i < vertices.length; i += 1) {
      const a = vertices[i], b = vertices[(i + 1) % vertices.length];
      for (let j = i + 1; j < vertices.length; j += 1) {
        if (j === i || (j + 1) % vertices.length === i || (i + 1) % vertices.length === j) continue;
        if (intersects(a, b, vertices[j], vertices[(j + 1) % vertices.length])) throw new SpatialAnalyticsError("ANALYTICS_ZONE_SELF_INTERSECTION", "Zone polygon must be simple.");
      }
    }
    return { ...zone, vertices: vertices.map((point) => [...point]), area };
  }).sort((a, b) => a.zone_id.localeCompare(b.zone_id));
}

export function pointInPolygon(point, vertices, boundaryPolicy = "INCLUDE") {
  if (!finitePoint(point) || point.length < 2) throw new SpatialAnalyticsError("ANALYTICS_POINT_INVALID", "Membership requires a finite point.");
  for (let i = 0; i < vertices.length; i += 1) {
    if (onSegment(point, vertices[i], vertices[(i + 1) % vertices.length])) return boundaryPolicy === "INCLUDE";
  }
  let inside = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const [xi, yi] = vertices[i], [xj, yj] = vertices[j];
    if (((yi > point[1]) !== (yj > point[1])) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function assignZoneMembership(points, zones, { positionMode = "ORIGINAL", boundaryPolicy = "INCLUDE" } = {}) {
  return points.map((row) => {
    const position = selectedPosition(row, positionMode);
    if (row.observationState === "MISSING" || !finitePoint(position)) return { ...row, membershipState: "MISSING", zoneIds: [] };
    if (row.uncertaintyStatus === "UNKNOWN") {
      return { ...row, membershipState: "KNOWN_POINT_ESTIMATE_UNCERTAINTY_UNKNOWN", zoneIds: zones.filter((zone) => pointInPolygon(position, zone.vertices, boundaryPolicy)).map((zone) => zone.zone_id) };
    }
    return { ...row, membershipState: "KNOWN", zoneIds: zones.filter((zone) => pointInPolygon(position, zone.vertices, boundaryPolicy)).map((zone) => zone.zone_id) };
  });
}

const sameZones = (left, right) => left.length === right.length && left.every((value, index) => value === right[index]);

export function extractDwellIntervals(samples) {
  const intervals = [];
  const groups = new Map();
  for (const sample of samples) {
    const key = keyOf(sample);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.frameIndex - b.frameIndex || a.sourceRef.localeCompare(b.sourceRef));
    const active = new Map();
    const close = (zoneId, rightCensored, endSample = null) => {
      const state = active.get(zoneId);
      if (!state) return;
      intervals.push({ ...state, rightCensored, endTimestamp: endSample?.timestamp ?? state.lastTimestamp, sourceRefs: [...state.sourceRefs] });
      active.delete(zoneId);
    };
    for (let index = 0; index < rows.length; index += 1) {
      const current = rows[index];
      const previous = rows[index - 1];
      if (!previous || current.membershipState === "MISSING" || previous.membershipState === "MISSING") {
        for (const zoneId of [...active.keys()]) close(zoneId, true, previous);
        continue;
      }
      assertCompatible(previous, current);
      const delta = timestampSeconds(current.timestamp) - timestampSeconds(previous.timestamp);
      if (delta < 0) throw new SpatialAnalyticsError("ANALYTICS_TIMESTAMP_NON_MONOTONIC", "Dwell timestamps must be monotonic.");
      const shared = previous.zoneIds.filter((zoneId) => current.zoneIds.includes(zoneId));
      for (const zoneId of [...active.keys()]) if (!shared.includes(zoneId)) close(zoneId, false, previous);
      if (delta <= 0) continue;
      for (const zoneId of shared) {
        if (!active.has(zoneId)) active.set(zoneId, {
          globalId: current.globalId, continuitySegmentId: current.continuitySegmentId, zoneId,
          startTimestamp: previous.timestamp, lastTimestamp: current.timestamp, observedDuration: 0,
          observedIntervalCount: 0, leftCensored: index - 1 === 0 && previous.zoneIds.includes(zoneId),
          boundaryTimeStatus: "INTERVAL_CENSORED_NO_CROSSING_INTERPOLATION", sourceRefs: [],
        });
        const state = active.get(zoneId);
        state.observedDuration += delta;
        state.observedIntervalCount += 1;
        state.lastTimestamp = current.timestamp;
        state.sourceRefs.push(previous.sourceRef, current.sourceRef);
        state.sourceRefs = [...new Set(state.sourceRefs)];
      }
    }
    for (const zoneId of [...active.keys()]) close(zoneId, true, rows.at(-1));
  }
  return intervals;
}

export function extractTransitionEvents(samples) {
  const events = new Map();
  const groups = new Map();
  for (const sample of samples) {
    const key = keyOf(sample);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(sample);
  }
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.frameIndex - b.frameIndex || a.sourceRef.localeCompare(b.sourceRef));
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1], current = rows[index];
      assertCompatible(previous, current);
      if (previous.membershipState === "MISSING" || current.membershipState === "MISSING" || sameZones(previous.zoneIds, current.zoneIds)) continue;
      const type = previous.zoneIds.length === 0 ? "ENTRY" : current.zoneIds.length === 0 ? "EXIT" : "OBSERVED_ZONE_CHANGE";
      const event = {
        globalId: current.globalId, continuitySegmentId: current.continuitySegmentId, eventType: type,
        fromZoneIds: previous.zoneIds, toZoneIds: current.zoneIds,
        intervalStart: previous.timestamp, intervalEnd: current.timestamp,
        exactCrossingTimeAvailable: false, sourceRefs: [previous.sourceRef, current.sourceRef],
      };
      const key = JSON.stringify([event.globalId, event.continuitySegmentId, type, event.fromZoneIds, event.toZoneIds, timestampSeconds(event.intervalStart), timestampSeconds(event.intervalEnd)]);
      events.set(key, event);
    }
  }
  return [...events.values()];
}
