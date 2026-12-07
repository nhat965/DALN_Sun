import {
  assignZoneMembership,
  buildOccupancyObservations,
  extractDwellIntervals,
  extractPathFeatures,
  extractTransitionEvents,
  timestampSeconds,
  validateZones,
} from '../anonymous_spatial_analytics/core.mjs';

const FIXTURE_ID = 'retail-floor-simulation-v1';
const ANALYTICS_SCOPE = {
  dataset_id: FIXTURE_ID, site_id: 'simulated-store', scene_id: 'simulated-floor', session_id: FIXTURE_ID,
};
const BOUNDS = [0, 0, 12, 8];
const START = 0;
const END = 16;
const SAMPLE = 1;
const CELL_SIZE = 1;

const RECTANGLES = [
  ['entrance', 'Lối vào', 'entrance', 0, 3, 2, 5],
  ['product-featured', 'Hàng nổi bật', 'product', 2.5, 1, 5, 3],
  ['product-essentials', 'Hàng thiết yếu', 'product', 5.5, 1, 8, 3],
  ['product-low', 'Hàng đặc sản', 'product', 5.5, 5, 8, 7],
  ['checkout', 'Tính tiền', 'checkout', 8.5, 3, 10, 5],
  ['exit', 'Lối ra', 'exit', 10.25, 3, 12, 5],
];

// Each path starts at the stated second and contains one exact sample per second.
// The fixture supplies every simulated subject present on the floor during the sampled window.
const PATHS = [
  ['A', 1, [[1, 4], [2, 4], [3, 2], [3.5, 2], [4, 2], [6, 2], [6.5, 2], [8, 4], [9, 4], [9.25, 4], [9.5, 4], [9.75, 4], [11, 4]]],
  ['B', 2, [[1, 4], [1.5, 4], [3, 2], [3.5, 2], [4.5, 2], [6, 2], [6.5, 2], [9, 3.5], [9.25, 3.5], [9.5, 3.5], [11, 3.5], [11.5, 3.5], [11.75, 3.5]]],
  ['C', 4, [[1, 4], [3, 2.5], [4, 2.5], [6, 2.5], [8, 4], [9, 4.5], [9.25, 4.5], [9.5, 4.5], [9.75, 4.5], [11, 4.5], [11.5, 4.5], [11.75, 4.5]]],
  ['D', 6, [[1, 4], [3, 2], [5, 4], [6, 6], [6.5, 6], [7, 6], [8, 4], [9, 4], [11, 4], [11.5, 4]]],
];

function readFixture() {
  const zones = RECTANGLES.map(([id, label, kind, x1, y1, x2, y2]) => ({
    id, label, kind, vertices: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]],
  }));
  const trajectories = PATHS.map(([suffix, start, positions]) => ({
    id: `sim-${suffix}`,
    points: positions.map(([x, y], index) => [start + index * SAMPLE, x, y]),
  }));
  const points = trajectories.flatMap(({ id, points }) => points.map(([second, x, y]) => ({
    globalId: id,
    continuitySegmentId: id,
    sessionId: ANALYTICS_SCOPE.session_id,
    timelineId: FIXTURE_ID,
    cameraId: 'simulated-floor-coverage',
    sensorId: 'synthetic-fixture',
    frameIndex: second,
    sourceRef: `${id}:${second}`,
    timestamp: { status: 'AVAILABLE', ticks: second, timebase: { numerator: 1, denominator: 1, unit: 'second' } },
    observationState: 'OBSERVED',
    lifecycleState: 'ACTIVE',
    coordinateFrame: 'dataset_world',
    unit: 'metre',
    originalPosition: [x, y],
    uncertaintyStatus: 'AVAILABLE',
  })));
  return { zones, trajectories, points };
}

function countSamples(counts) {
  return Array.from({ length: (END - START) / SAMPLE + 1 }, (_, index) => {
    const seconds = START + index * SAMPLE;
    return { seconds, count: counts.get(seconds) ?? 0 };
  });
}

function calculateZones(zones, memberships, visitorCount) {
  const byZone = new Map(zones.map(({ id }) => [id, {
    visits: 0, visitors: new Set(), dwellSeconds: 0, occupancy: new Map(),
  }]));
  const zoneVisits = [];
  const visitsByStart = new Map();
  const visitKey = (id, zone, time) => `${id}:${zone}:${time}`;
  const previous = new Map();
  for (const sample of memberships) {
    const last = previous.get(sample.globalId);
    const time = timestampSeconds(sample.timestamp);
    const active = new Map();
    for (const zoneId of sample.zoneIds) {
      const zone = byZone.get(zoneId);
      const continuation = last?.sample.continuitySegmentId === sample.continuitySegmentId
        && last.sample.frameIndex + SAMPLE === sample.frameIndex && last.active.get(zoneId);
      const visit = continuation || {
        trajectoryId: sample.globalId, zoneId, startSeconds: time, endSeconds: time,
        samples: 0, dwellSeconds: 0, leftCensored: !last, rightCensored: false,
      };
      if (!continuation) {
        zone.visits += 1;
        zoneVisits.push(visit);
        visitsByStart.set(visitKey(sample.globalId, zoneId, time), visit);
      }
      visit.endSeconds = time;
      visit.samples += 1;
      active.set(zoneId, visit);
      zone.visitors.add(sample.globalId);
      zone.occupancy.set(time, (zone.occupancy.get(time) ?? 0) + 1);
    }
    previous.set(sample.globalId, { sample, active });
  }
  for (const { active } of previous.values()) {
    for (const visit of active.values()) visit.rightCensored = true;
  }
  for (const interval of extractDwellIntervals(memberships)) {
    byZone.get(interval.zoneId).dwellSeconds += interval.observedDuration;
    const key = visitKey(interval.globalId, interval.zoneId, timestampSeconds(interval.startTimestamp));
    visitsByStart.get(key).dwellSeconds = interval.observedDuration;
  }
  const zoneMetrics = [...byZone].map(([zoneId, zone]) => ({
    zoneId, visits: zone.visits, visitors: zone.visitors.size, dwellSeconds: zone.dwellSeconds,
    averageDwellSeconds: zone.visits ? zone.dwellSeconds / zone.visits : null,
    engagement: zone.visitors.size / visitorCount,
  }));
  const zoneOccupancy = [...byZone].map(([zoneId, zone]) => ({ zoneId, samples: countSamples(zone.occupancy) }));
  return { zoneMetrics, zoneOccupancy, zoneVisits };
}

function countTransitions(memberships) {
  const edges = new Map();
  for (const event of extractTransitionEvents(memberships)) {
    if (event.eventType !== 'OBSERVED_ZONE_CHANGE') continue;
    const [from] = event.fromZoneIds;
    const [to] = event.toZoneIds;
    const key = `${from}:${to}`;
    if (!edges.has(key)) edges.set(key, { from, to, count: 0 });
    edges.get(key).count += 1;
  }
  return [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to));
}

const floorCell = (x, y) => [Math.floor(x / CELL_SIZE) * CELL_SIZE, Math.floor(y / CELL_SIZE) * CELL_SIZE];

function summarizeFloorIntervals(trajectories) {
  const cells = new Map();
  const edges = new Map();
  for (const trajectory of trajectories) {
    for (let index = 1; index < trajectory.points.length; index += 1) {
      const [time, x, y] = trajectory.points[index - 1];
      const [nextTime, nextX, nextY] = trajectory.points[index];
      const duration = nextTime - time;
      if (duration !== SAMPLE) continue;
      const from = floorCell(x, y);
      const to = floorCell(nextX, nextY);
      const cellKey = from.join(':');
      if (!cells.has(cellKey)) cells.set(cellKey, { x: from[0], y: from[1], personSeconds: 0 });
      cells.get(cellKey).personSeconds += duration;
      if (from[0] === to[0] && from[1] === to[1]) continue;
      const edgeKey = `${cellKey}:${to.join(':')}`;
      if (!edges.has(edgeKey)) edges.set(edgeKey, { from, to, count: 0 });
      edges.get(edgeKey).count += 1;
    }
  }
  return {
    heatmap: { cellSize: CELL_SIZE, cells: [...cells.values()].sort((a, b) => a.y - b.y || a.x - b.x) },
    flow: { cellSize: CELL_SIZE, edges: [...edges.values()].sort((a, b) => a.from[1] - b.from[1]
      || a.from[0] - b.from[0] || a.to[1] - b.to[1] || a.to[0] - b.to[0]) },
  };
}

export function loadRetailSimulation() {
  const { zones, trajectories, points } = readFixture();
  const polygons = validateZones(zones.map(({ id, vertices }) => ({
    zone_id: id, vertices, scope: ANALYTICS_SCOPE, coordinate_frame: 'dataset_world',
    unit: 'metre', provenance_classification: 'SYNTHETIC',
  })), ANALYTICS_SCOPE);
  const memberships = assignZoneMembership(points, polygons);
  const visitorCount = trajectories.length;
  const { zoneMetrics, zoneOccupancy, zoneVisits } = calculateZones(zones, memberships, visitorCount);
  const { heatmap, flow } = summarizeFloorIntervals(trajectories);
  const counts = buildOccupancyObservations(points).map(row => [timestampSeconds(row.timestamp), row.anonymousGlobalIdObservationCount]);
  const samples = countSamples(new Map(counts));
  return {
    schemaVersion: 1,
    scope: { id: FIXTURE_ID, label: 'Cửa hàng mô phỏng', mode: 'SIMULATION', classification: 'SIMULATED_DATA',
      startSeconds: START, endSeconds: END, sampleSeconds: SAMPLE },
    floor: { bounds: [...BOUNDS], zones },
    heatmap,
    flow,
    trajectories,
    zoneMetrics,
    zoneVisits,
    transitions: countTransitions(memberships),
    zoneOccupancy,
    occupancy: {
      definition: 'Observed fixture subjects per one-second sample across the simulated floor, including the unzoned aisle and known empty samples.',
      samples,
      peak: Math.max(...samples.map(sample => sample.count)),
      mean: samples.reduce((sum, sample) => sum + sample.count, 0) / samples.length,
    },
    totals: {
      visitors: visitorCount,
      visits: zoneMetrics.reduce((sum, zone) => sum + zone.visits, 0),
      observedPersonSeconds: extractPathFeatures(points).reduce((sum, feature) => sum + feature.observedDuration, 0),
    },
    provenance: { classification: 'SIMULATED_DATA', fixtureId: FIXTURE_ID, coordinateUnit: 'metre' },
    metricDefinitions: {
      visits: 'Consecutive zone membership by one fixture subject, including a single observed sample.',
      censoring: 'A visit is left-censored if the path starts inside the zone, and right-censored if the path ends inside it. The reported start and end are observed membership samples.',
      engagement: 'Distinct fixture subjects observed in the zone divided by all fixture subjects.',
      dwell: 'Observed interval seconds with both endpoints in the same zone. Average divides by zone visits.',
      transitions: 'Direct observed changes between named zones; unzoned aisle samples break a zone-to-zone transition.',
      heatmap: 'Each positive observed interval contributes person-seconds to the cell at its starting point.',
      flow: 'Count of directed changes between distinct cells across consecutive observed samples. Cell coordinates are their lower-left corners in metres. The path between samples is unspecified.',
    },
  };
}
