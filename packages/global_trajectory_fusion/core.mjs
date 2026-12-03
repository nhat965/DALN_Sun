import { isDeepStrictEqual } from "node:util";

export class FusionCoreError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "FusionCoreError";
    this.code = code;
    this.details = details;
  }
}

const meanVector = (items, weights) => {
  const total = weights.reduce((sum, value) => sum + value, 0);
  return [0, 1, 2].map((axis) => items.reduce((sum, item, index) => sum + item.position[axis] * weights[index], 0) / total);
};

const finiteVector = (value) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
const euclideanDistance = (left, right) => Math.sqrt(left.reduce((sum, value, axis) => sum + (value - right[axis]) ** 2, 0));

function spatialConsistency(valid) {
  if (valid.length === 0) return { status: "NOT_APPLICABLE_NO_VALID_POSITION" };
  if (valid.length === 1) return { status: "NOT_APPLICABLE_SINGLE_SOURCE" };
  let maximum = 0;
  for (let left = 0; left < valid.length; left += 1) {
    for (let right = left + 1; right < valid.length; right += 1) maximum = Math.max(maximum, euclideanDistance(valid[left].position, valid[right].position));
  }
  return {
    status: "UNASSESSED_NO_CALIBRATED_THRESHOLD",
    max_pairwise_distance: maximum,
    unit: valid[0].unit,
  };
}

function canonicalObservation(value) {
  if (Array.isArray(value)) return value.map(canonicalObservation);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalObservation(value[key])]));
}

export function suppressExactDuplicates(observations) {
  const byId = new Map();
  let suppressed = 0;
  for (const observation of [...observations].sort((a, b) => a.id.localeCompare(b.id))) {
    const existing = byId.get(observation.id);
    if (!existing) {
      byId.set(observation.id, observation);
      continue;
    }
    if (!isDeepStrictEqual(canonicalObservation(existing), canonicalObservation(observation))) {
      throw new FusionCoreError("FUSION_CONFLICTING_DUPLICATE", `Source '${observation.id}' has conflicting duplicate content.`);
    }
    suppressed += 1;
  }
  return { observations: [...byId.values()], input_count: observations.length, unique_count: byId.size, suppressed_count: suppressed };
}

export function fuseCompatibleObservations(observations) {
  if (!Array.isArray(observations) || observations.length === 0) throw new FusionCoreError("FUSION_EMPTY_GROUP", "A fusion group requires at least one observation.");
  const deduplicated = suppressExactDuplicates(observations);
  const rows = deduplicated.observations;
  const sessions = new Set(rows.map((row) => row.sessionId));
  const globalIds = new Set(rows.map((row) => row.globalId));
  const frames = new Set(rows.map((row) => row.frameIndex));
  if (sessions.size !== 1) throw new FusionCoreError("FUSION_CROSS_SESSION_FORBIDDEN", "Fusion cannot cross dataset sessions.");
  if (globalIds.size !== 1) throw new FusionCoreError("FUSION_GLOBAL_ID_MISMATCH", "Fusion group contains multiple Global IDs.");
  if (frames.size !== 1) throw new FusionCoreError("FUSION_FRAME_MISMATCH", "Fusion group contains multiple computational frames.");

  const valid = rows.filter((row) => row.valid);
  if (valid.some((row) => !finiteVector(row.position))) throw new FusionCoreError("FUSION_POSITION_INVALID", "Valid observations require finite 3D positions.");
  if (valid.length === 0) {
    return {
      status: "INVALID",
      method: null,
      sourceRefs: rows.map((row) => row.id).sort(),
      excludedRefs: rows.map((row) => ({ source_ref: row.id, reason: row.invalidReason ?? "INVALID_SPATIAL_OBSERVATION" })),
      duplicateSuppression: deduplicated,
      reliability: { status: "UNKNOWN", interpretation: "HEURISTIC_RELIABILITY_NOT_CALIBRATED_PROBABILITY" },
      uncertainty: { status: "UNKNOWN", reason: "NO_VALID_SOURCE_POSITION" },
      spatialConsistency: spatialConsistency(valid),
    };
  }
  const framesOfReference = new Set(valid.map((row) => row.coordinateFrame));
  const units = new Set(valid.map((row) => row.unit));
  if (framesOfReference.size !== 1) throw new FusionCoreError("FUSION_COORDINATE_FRAME_MISMATCH", "Coordinate frames are incompatible.");
  if (units.size !== 1) throw new FusionCoreError("FUSION_UNIT_MISMATCH", "Position units are incompatible.");
  if (valid.length > 1 && valid.some((row) => row.associationStatus !== "MATCHED" || row.mergeStatus !== "MERGED")) {
    throw new FusionCoreError("FUSION_UNAUTHORIZED_GROUP", "Multi-source fusion requires accepted MATCHED/MERGED association authority.");
  }

  const allWeightsKnown = valid.every((row) => Number.isFinite(row.reliability) && row.reliability > 0);
  const weights = allWeightsKnown ? valid.map((row) => row.reliability) : valid.map(() => 1);
  const position = valid.length === 1 ? [...valid[0].position] : meanVector(valid, weights);
  const method = valid.length === 1
    ? "SINGLE_SOURCE_PASSTHROUGH"
    : allWeightsKnown ? "EXPLICIT_RELIABILITY_WEIGHTED_MEAN" : "EQUAL_WEIGHT_ARITHMETIC_MEAN";
  const uncertaintyKnown = valid.every((row) => Number.isFinite(row.uncertainty) && row.uncertainty >= 0);
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const uncertainty = uncertaintyKnown
    ? {
      status: "AVAILABLE",
      representation: "ISOTROPIC_STANDARD_DEVIATION",
      value: Math.sqrt(valid.reduce((sum, row, index) => sum + ((weights[index] / totalWeight) * row.uncertainty) ** 2, 0)),
      unit: valid[0].unit,
      assumption: "INDEPENDENT_SOURCE_ERRORS",
    }
    : { status: "UNKNOWN", reason: "SOURCE_MEASUREMENT_UNCERTAINTY_UNAVAILABLE" };
  return {
    status: "VALID",
    method,
    position,
    coordinateFrame: valid[0].coordinateFrame,
    unit: valid[0].unit,
    sourceRefs: rows.map((row) => row.id).sort(),
    excludedRefs: rows.filter((row) => !row.valid).map((row) => ({ source_ref: row.id, reason: row.invalidReason ?? "INVALID_SPATIAL_OBSERVATION" })),
    duplicateSuppression: deduplicated,
    reliability: allWeightsKnown
      ? { status: "AVAILABLE", value: totalWeight, interpretation: "HEURISTIC_RELIABILITY_NOT_CALIBRATED_PROBABILITY" }
      : { status: "UNKNOWN", interpretation: "HEURISTIC_RELIABILITY_NOT_CALIBRATED_PROBABILITY" },
    uncertainty,
    spatialConsistency: spatialConsistency(valid),
  };
}

export function assignContinuity(points, { maximumConsecutiveFrameGap = 1 } = {}) {
  const grouped = new Map();
  for (const point of points) {
    if (!grouped.has(point.globalId)) grouped.set(point.globalId, []);
    grouped.get(point.globalId).push(point);
  }
  const result = [];
  for (const [globalId, rows] of [...grouped].sort(([a], [b]) => a.localeCompare(b))) {
    rows.sort((a, b) => a.frameIndex - b.frameIndex || a.sourceOrder.localeCompare(b.sourceOrder));
    let segment = 0;
    let previousFrame = null;
    let previousMissing = false;
    for (const row of rows) {
      const missing = row.lifecycleState === "MISSING";
      let reason = "CONSECUTIVE";
      if (previousFrame === null) reason = "TRACK_START";
      else if (missing) reason = "MISSING_OBSERVATION";
      else if (previousMissing) { segment += 1; reason = "TRACK_START"; }
      else if (row.frameIndex - previousFrame > maximumConsecutiveFrameGap) { segment += 1; reason = "FRAME_GAP"; }
      if (row.lifecycleState === "TERMINATED") reason = "TRACK_TERMINATED";
      result.push({ ...row, continuitySegmentId: `${globalId}:segment:${String(segment).padStart(4, "0")}`, continuityBreakReason: reason });
      previousFrame = row.frameIndex;
      previousMissing = missing;
    }
  }
  return result;
}

export function smoothWithinContinuity(points, windowSize = 3) {
  if (!Number.isInteger(windowSize) || windowSize < 1 || windowSize % 2 === 0) throw new FusionCoreError("FUSION_SMOOTHING_WINDOW_INVALID", "Smoothing window must be a positive odd integer.");
  const radius = Math.floor(windowSize / 2);
  const groups = new Map();
  for (const point of points.filter((row) => row.position)) {
    const key = `${point.globalId}\u0000${point.continuitySegmentId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(point);
  }
  const byKey = new Map();
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.frameIndex - b.frameIndex || a.sourceOrder.localeCompare(b.sourceOrder));
    rows.forEach((row, index) => {
      const neighbors = rows.slice(Math.max(0, index - radius), index + radius + 1);
      byKey.set(row.fusedId, {
        values: meanVector(neighbors.map((item) => ({ position: item.position })), neighbors.map(() => 1)),
        sourceRefs: neighbors.map((item) => item.fusedId),
      });
    });
  }
  return points.map((row) => ({ ...row, smoothing: byKey.get(row.fusedId) ?? null }));
}
