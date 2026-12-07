import { validateStoreCameraConfig } from './store_camera_registration.mjs';
import { compareStoreCheckout } from './store_checkout.mjs';
import { checkoutHandoffSource } from './store_fixture.mjs';

const frameCount = 240;
const sourceClock = 'sim-clock-v1';
const rectangle = ([left, bottom, right, top]) => [
  [left, bottom], [right, bottom], [right, top], [left, top],
];

function sampleJourney({ points, arrivalSeconds }, bounds) {
  let previous = -1;
  for (const [seconds, x, y] of points) {
    if (!Number.isSafeInteger(seconds) || seconds <= previous || seconds > frameCount ||
        !Number.isFinite(x) || !Number.isFinite(y) ||
        x < bounds[0] || x > bounds[2] || y < bounds[1] || y > bounds[3]) {
      throw new TypeError('Invalid seeded journey waypoint');
    }
    previous = seconds;
  }
  const first = points[0]?.[0];
  if (first !== arrivalSeconds || first >= frameCount) throw new TypeError('Invalid seeded journey arrival');

  let segmentIndex = 1;
  const samples = [];
  // The fixture models straight travel between waypoints and stationary intervals at equal endpoints.
  for (let frame = first; frame <= previous && frame < frameCount; frame += 1) {
    while (segmentIndex < points.length && points[segmentIndex][0] < frame) segmentIndex += 1;
    const [start, x, y] = points[segmentIndex - 1];
    const [end, nextX, nextY] = points[segmentIndex] ?? points[segmentIndex - 1];
    const ratio = end === start ? 0 : (frame - start) / (end - start);
    samples.push({
      frame, segment: 1, state: 'OBSERVED',
      position: [x + ratio * (nextX - x), y + ratio * (nextY - y)],
      mappingStatus: 'VALID',
    });
  }
  return samples;
}

export function simulationBehaviorInput(fixture, snapshot) {
  const { configuration, revision } = snapshot ?? {};
  if (!Number.isSafeInteger(revision) || revision < 0 || !validateStoreCameraConfig(configuration).valid) {
    throw new TypeError('Invalid saved simulation configuration');
  }

  const { floor, store } = configuration;
  const { scope: fixtureScope, layout, journeys } = fixture ?? {};
  if (fixtureScope?.mode !== 'SIMULATION' || fixtureScope.classification !== 'SIMULATED_DATA' ||
      fixtureScope.storeId !== store.id || fixtureScope.floorId !== floor.id ||
      fixtureScope.layoutVersion !== floor.layoutVersion || fixtureScope.clockId !== sourceClock ||
      fixtureScope.startSeconds !== 0 || fixtureScope.endSeconds !== frameCount ||
      layout?.coordinateUnit !== floor.unit || layout.bounds?.length !== floor.bounds.length ||
      !floor.bounds.every((value, index) => value === layout.bounds[index]) ||
      !Array.isArray(journeys)) {
    throw new TypeError('Simulation configuration and journey fixture are incompatible');
  }

  const bounds = [...floor.bounds];
  const handoff = checkoutHandoffSource(fixture);
  const comparison = compareStoreCheckout(fixtureScope, handoff, { counters: 2, serviceSeconds: 45 });
  const journeyIds = new Set();
  const tracks = journeys.map(journey => {
    if (typeof journey?.id !== 'string' || !journey.id || journeyIds.has(journey.id) || !journey.points?.length) {
      throw new TypeError('Invalid seeded journey');
    }
    journeyIds.add(journey.id);
    return { id: journey.id, points: sampleJourney(journey, bounds) };
  });
  const zones = configuration.zones
    .map(({ id, name, bounds: zoneBounds }) => ({ id, label: name, polygon: rectangle(zoneBounds) }))
    .sort((left, right) => left.id < right.id ? -1 : Number(left.id > right.id));
  return {
    scope: {
      mode: 'SIMULATION', classification: 'synthetic', datasetId: 'r12-synthetic-store',
      sourceRevision: 'r11-graph-v1-seed-2026-front', siteId: store.id, floorId: floor.id,
      coordinateRef: floor.coordinateRef, unit: floor.unit, verticalAxis: 'up', layoutRevision: revision,
      layoutVersion: floor.layoutVersion, cameraId: null, identityScope: 'SIMULATION_JOURNEY',
      artifact: 'R11_SEEDED_JOURNEYS', coverageRef: 'R11_MODELED_FLOOR',
      timebase: { numerator: 1, denominator: 1 }, ticksPerFrame: 1, maxFrame: frameCount, sourceClock,
      provenance: { geometry: 'synthetic', observations: 'synthetic', aggregation: 'synthetic' },
    },
    bounds,
    coverage: rectangle(bounds),
    zones,
    tracks,
    frames: Array.from({ length: frameCount }, (_, index) => ({ index, processed: true, detections: null })),
    capabilities: {
      footfall: { status: 'AVAILABLE', arrivalSeconds: journeys.map(journey => journey.arrivalSeconds) },
      queue: {
        status: 'FIXTURE_ONLY', checkoutArrivals: comparison.arrivals.total, comparison,
      },
      engagement: { status: 'PRESENCE_ONLY' },
      layout: { operation: 'RECLASSIFICATION', source: 'SAVED_SS02_GEOMETRY', trajectoriesRegenerated: false },
    },
  };
}
