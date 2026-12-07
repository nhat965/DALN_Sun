
import { computeBehavior } from './behavior_metrics.mjs';
import { containsPoint } from './geometry.mjs';

export const dt02Timebase = { numerator: 1, denominator: 15360 };
export const dt02Ticks = 1024;
export const dt02FrameCount = 500;
export const dt02Bounds = [-6, -3, 3, 10];
export const dt02Scope = { siteId: 'site03', sceneId: 'site03_scene03',
  sessionId: '007_site03_sparse_tracks', coordinateFrame: 'dataset_world' };
export const finiteTuple = (value, length) =>
  Array.isArray(value) && value.length === length && value.every(Number.isFinite);
export const dt02InBounds = xy => xy[0] >= dt02Bounds[0] && xy[0] <= dt02Bounds[2] &&
  xy[1] >= dt02Bounds[1] && xy[1] <= dt02Bounds[3];

const checked = (ok, message) => { if (!ok) throw new TypeError(message); };
const named = value => typeof value === 'string' && value.length > 0 && value.length <= 120;
const polygon = value => Array.isArray(value) && value.length >= 3 && value.length <= 128 &&
  value.every(point => finiteTuple(point, 2) && dt02InBounds(point));
const signedDoubleArea = points => points.reduce((sum, [x, y], index) => {
  const [nextX, nextY] = points[(index + 1) % points.length];
  return sum + x * nextY - nextX * y;
}, 0);
const status = new Set(['VERIFIED', 'RECONSTRUCTED', 'MANUALLY_ANNOTATED', 'APPROXIMATE', 'UNKNOWN']);
const analytical = object => object.analysisQualified === true && polygon(object.coordinates) &&
  ['VERIFIED', 'RECONSTRUCTED'].includes(object.geometryStatus);

export function validateDT02Objects(objects) {
  checked(Array.isArray(objects) && objects.length > 0 && objects.length <= 100, 'DT02_OBJECTS');
  const ids = new Set();
  for (const object of objects) {
    checked(named(object?.id) && !ids.has(object.id) && named(object.label) && named(object.type) &&
      status.has(object.geometryStatus) && typeof object.analysisQualified === 'boolean' &&
      (object.heightMetres === null || Number.isFinite(object.heightMetres) && object.heightMetres >= 0 && object.heightMetres <= 10) &&
      (object.coordinates === null || polygon(object.coordinates) && Math.abs(signedDoubleArea(object.coordinates)) > 1e-8),
    'DT02_OBJECT_GEOMETRY');
    checked(!object.analysisQualified || analytical(object), 'DT02_UNQUALIFIED_ANALYSIS');
    ids.add(object.id);
  }
}

export function validateDT02Geometry(geometry) {
  checked(geometry?.schemaVersion === 1 && named(geometry.geometryRevision) &&
    Object.entries(dt02Scope).every(([key, value]) => geometry.scope?.[key] === value) &&
    geometry.scope.unit === 'metre' && finiteTuple(geometry.bounds, 4) &&
    geometry.bounds.every((value, index) => value === dt02Bounds[index]) &&
    Array.isArray(geometry.cameras) && Array.isArray(geometry.displayZones), 'DT02_GEOMETRY_SCOPE');
  validateDT02Objects(geometry.objects);
  validateDT02Objects(geometry.displayZones.length ? geometry.displayZones : geometry.objects);
  const objectsById = new Map(geometry.objects.map(object => [object.id, object]));
  checked(geometry.displayZones.every(zone => objectsById.has(zone.objectId) &&
    (!zone.analysisQualified || analytical(objectsById.get(zone.objectId)))), 'DT02_DISPLAY_ZONE_BINDING');
  if (geometry.coverage) {
    checked(geometry.coverage.cellSize === 0.5 && typeof geometry.coverage.byCamera === 'object' &&
      Object.values(geometry.coverage.byCamera).every(cells => Array.isArray(cells) &&
        cells.every(cell => finiteTuple(cell, 2) && dt02InBounds(cell))), 'DT02_COVERAGE');
  }
  return geometry;
}

export function dt02Polygon(value) {
  return polygon(value) && Math.abs(signedDoubleArea(value)) > 1e-8;
}

export const dt02EngagementPolicy = { minimumStopSeconds: 2, maximumApproachMetres: 0.75 };

function segmentDistance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const at = length ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
  return Math.hypot(x - ax - at * dx, y - ay - at * dy);
}

function zoneDistance(point, region) {
  return Math.min(...region.map((vertex, index) => segmentDistance(point, vertex, region[(index + 1) % region.length])));
}

function displayActivity(regions, source, byTrack, policy) {
  return regions.map(({ id, label, objectId, coordinates }) => {
    const [result] = computeBehavior({ ...source, zones: [{ id, label, polygon: coordinates }] },
      { start: 0, end: dt02FrameCount, cellSize: 0.5 }).dwell.zones;
    let approaches = 0;
    for (const visit of result.visits) {
      const previous = byTrack.get(visit.trackId).get(visit.startFrame - 1);
      if (visit.left === 'ZONE_CHANGE' && previous &&
          zoneDistance(previous.position, coordinates) <= policy.maximumApproachMetres) approaches++;
    }
    return { id, label, objectId, approaches,
      passes: result.visits.filter(visit => visit.complete && visit.seconds < policy.minimumStopSeconds).length,
      stops: result.visits.filter(visit => visit.seconds >= policy.minimumStopSeconds).length,
      observedSeconds: result.observedSeconds, dwellFragments: result.visits.length };
  });
}

export function analyzeDT02(replay, geometry, policy = dt02EngagementPolicy) {
  checked(Number.isFinite(policy.minimumStopSeconds) && policy.minimumStopSeconds > 0 &&
    Number.isFinite(policy.maximumApproachMetres) && policy.maximumApproachMetres > 0, 'DT02_ENGAGEMENT_POLICY');
  const byTrack = new Map();
  const floor = geometry.objects.filter(object => object.type === 'walkable_region' && analytical(object));
  const obstacles = geometry.objects.filter(object => !object.analysisQualified &&
    ['shelving', 'display_table', 'display_cluster', 'seating', 'wall', 'obstacle'].includes(object.type) && polygon(object.coordinates));
  let inObservedFloor = 0;
  let inApproximateObstacles = 0;
  let projected = 0;
  for (const frame of replay.frames) {
    for (const { localId, floorPoint } of frame.boxes) {
      if (!floorPoint) continue;
      if (!byTrack.has(localId)) byTrack.set(localId, new Map());
      const xy = floorPoint.slice(0, 2);
      projected++;
      if (floor.some(object => containsPoint(xy, object.coordinates))) inObservedFloor++;
      if (obstacles.some(object => containsPoint(xy, object.coordinates))) inApproximateObstacles++;
      byTrack.get(localId).set(frame.index, { frame: frame.index, state: 'OBSERVED', position: floorPoint, segment: 0 });
    }
  }
  const [x0, y0, x1, y1] = dt02Bounds;
  const source = { scope: { ...dt02Scope, cameraId: replay.cameraId, timebase: dt02Timebase,
    ticksPerFrame: dt02Ticks, maxFrame: dt02FrameCount },
  bounds: dt02Bounds, coverage: [[x0,y0], [x1,y0], [x1,y1], [x0,y1]],
  tracks: [...byTrack].map(([id, points]) => ({ id, points: [...points.values()] })),
  frames: replay.frames.map(frame => ({ index: frame.index, processed: frame.processed,
    detections: frame.processed ? frame.boxes.length : null })),
  capabilities: { footfall: { status: 'NOT_EVALUATED' } } };
  const summary = computeBehavior({ ...source, zones: floor.map(({ id, label, coordinates }) =>
    ({ id, label, polygon: coordinates })) }, { start: 0, end: dt02FrameCount, cellSize: 0.5 });
  const { heatmap, occupancy, quality, dwell, transitions, fragments } = summary;
  const qualified = geometry.displayZones.filter(analytical);
  const exploratory = geometry.displayZones.filter(zone => !zone.analysisQualified && polygon(zone.coordinates));
  return {
    sourceCameraId: replay.cameraId, geometryRevision: geometry.geometryRevision, occupancy, quality, dwell, transitions, fragments,
    placement: { projected, inObservedFloor, outsideObservedFloor: projected - inObservedFloor, inApproximateObstacles },
    heat: { cellSize: heatmap.cellSize, cells: heatmap.cells.map(({ x, y, seconds }) => ({ x,y,personSeconds: seconds })),
      maxValue: heatmap.max, seconds: heatmap.seconds, unit: 'track-seconds' },
    engagement: { policy, qualified: displayActivity(qualified, source, byTrack, policy),
      exploratory: displayActivity(exploratory, source, byTrack, policy) },
  };
}
