import { pointInPolygon } from '../anonymous_spatial_analytics/core.mjs';

const CLASSIFICATION = 'SIMULATED_DATA';
const NODES = [
  ['entrance', 'Lối vào', 1, 4], ['front', 'Hàng nổi bật', 3.5, 2], ['crossing', 'Lối giữa', 4.5, 4],
  ['essentials', 'Hàng thiết yếu', 6.5, 2], ['rear', 'Hàng đặc sản', 6.5, 6],
  ['junction', 'Nút hành lang', 8, 4], ['checkout', 'Điểm bàn giao tính tiền', 9.2, 4], ['exit', 'Lối ra', 11, 4],
];
const LINKS = [
  ['entrance', 'front'], ['entrance', 'crossing'], ['front', 'crossing'], ['front', 'essentials'],
  ['crossing', 'rear'], ['crossing', 'junction'], ['essentials', 'junction'], ['rear', 'junction'],
  ['junction', 'checkout'], ['junction', 'exit'], ['checkout', 'exit'],
];
const ZONES = [
  ['entrance', 'Lối vào', 'entrance', 0, 3, 2, 5],
  ['product-featured', 'Hàng nổi bật', 'product', 2.5, 1, 5, 3],
  ['product-essentials', 'Hàng thiết yếu', 'product', 5.5, 1, 8, 3],
  ['product-low', 'Hàng đặc sản', 'product', 5.5, 5, 8, 7],
  ['checkout', 'Tính tiền', 'checkout', 8.5, 3, 10, 5],
  ['exit', 'Lối ra', 'exit', 10.25, 3, 12, 5],
];
const MISSION_ROUTES = {
  featured: ['entrance', 'front', 'essentials', 'junction'],
  essentials: ['entrance', 'crossing', 'junction', 'essentials', 'junction'],
  specialty: ['entrance', 'crossing', 'rear', 'junction'],
  passthrough: ['entrance', 'crossing', 'junction'],
};
const POSITIONS = new Map(NODES.map(([id, , x, y]) => [id, [x, y]]));
const distanceBetween = (from, to) => Math.hypot(...POSITIONS.get(to).map((value, axis) => value - POSITIONS.get(from)[axis]));
const EDGE_DISTANCES = new Map(LINKS.flatMap(([from, to]) => {
  const distance = distanceBetween(from, to);
  return [[`${from}:${to}`, distance], [`${to}:${from}`, distance]];
}));

function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function plannedRoute(mission, promotion, interested, checkout) {
  const route = [...MISSION_ROUTES[mission]];
  if (interested && !route.includes(promotion)) {
    if (promotion === 'front') route.splice(1, 0, 'front');
    else route.splice(route.lastIndexOf('junction') + 1, 0, 'rear', 'junction');
  }
  route.push(checkout ? 'checkout' : 'exit');
  return route;
}

function routeJourney({ arrivalSeconds, id, route, horizon, speed, mission, promotionNode, promotionDwell, missionDwell }) {
  let time = arrivalSeconds;
  let distanceMetres = 0;
  let promotionDwellSeconds = 0;
  let promotionExposed = false;
  let endpoint = null;
  const initial = route[0];
  const points = [[time, ...POSITIONS.get(initial)]];
  const visitedRoute = [initial];
  for (let index = 1; index < route.length; index += 1) {
    const from = route[index - 1];
    const to = route[index];
    const distance = EDGE_DISTANCES.get(`${from}:${to}`);
    if (!Number.isFinite(distance)) throw new Error(`Disconnected fixture route ${from}:${to}`);
    const travel = Math.max(1, Math.ceil(distance / speed));
    const arrived = time + travel;
    if (arrived > horizon) {
      const fraction = (horizon - time) / travel;
      const coordinate = POSITIONS.get(from).map((value, axis) => value + (POSITIONS.get(to)[axis] - value) * fraction);
      if (horizon > time) points.push([horizon, ...coordinate]);
      distanceMetres += distance * fraction;
      break;
    }

    time = arrived;
    distanceMetres += distance;
    points.push([time, ...POSITIONS.get(to)]);
    visitedRoute.push(to);
    if (to === 'checkout' || to === 'exit') {
      endpoint = { name: to, seconds: time };
      break;
    }
    const exposed = to === promotionNode && time < horizon && !promotionExposed;
    promotionExposed ||= exposed;
    const naturalDwell = to === mission ? missionDwell : 0;
    const promoSeconds = Math.min(exposed ? promotionDwell : 0, horizon - time);
    const totalDwell = Math.min(promoSeconds + naturalDwell, horizon - time);
    promotionDwellSeconds += promoSeconds;
    if (totalDwell > 0) {
      time += totalDwell;
      points.push([time, ...POSITIONS.get(to)]);
    }
    if (time >= horizon) break;
  }
  return {
    id, mission, arrivalSeconds, route: visitedRoute, points, promotionExposed, promotionDwellSeconds, distanceMetres,
    checkout: endpoint?.name === 'checkout' ? { arrivedAt: endpoint.seconds, potentialExitNode: 'exit' } : null,
    exitSeconds: endpoint?.name === 'exit' ? endpoint.seconds : null,
    status: endpoint?.name === 'checkout' ? 'CHECKOUT_HANDOFF' : endpoint?.name === 'exit' ? 'NONCHECKOUT_EXIT' : 'WINDOW_CENSORED',
  };
}

function summarizeOccupancy(journeys, horizonSeconds) {
  const deltas = Array(horizonSeconds + 1).fill(0);
  for (const journey of journeys) {
    const end = journey.checkout?.arrivedAt ?? journey.exitSeconds ?? horizonSeconds;
    deltas[journey.arrivalSeconds] += 1;
    deltas[end] -= 1;
  }
  let shopping = 0;
  return deltas.map((delta, seconds) => ({ seconds, shopping: (shopping += delta) }));
}

function summarizeSpatial(journeys, zones) {
  const cellSize = 1;
  const cells = new Map();
  const edges = new Map();
  const byZone = new Map(zones.map(({ id }) => [id, { visitors: new Set(), visits: 0, stationaryDwellSeconds: 0 }]));
  const zoneByNode = new Map(NODES.map(([id, , x, y]) => [id, zones.find(zone => pointInPolygon([x, y], zone.vertices))?.id]));
  const zoneByCoordinate = new Map(NODES.map(([id, , x, y]) => [`${x}:${y}`, zoneByNode.get(id)]));
  for (const journey of journeys) {
    let lastZone;
    for (const [index, node] of journey.route.entries()) {
      const zoneId = zoneByNode.get(node);
      if (zoneId && zoneId !== lastZone) {
        const zone = byZone.get(zoneId);
        zone.visits += 1;
        zone.visitors.add(journey.id);
      }
      lastZone = zoneId;
      if (index > 0) {
        const from = journey.route[index - 1];
        const key = `${from}:${node}`;
        if (!edges.has(key)) edges.set(key, { from, to: node, count: 0 });
        edges.get(key).count += 1;
      }
    }
    for (let index = 1; index < journey.points.length; index += 1) {
      const [start, x, y] = journey.points[index - 1];
      const [end, nextX, nextY] = journey.points[index];
      const duration = end - start;
      const zoneId = zoneByCoordinate.get(`${x}:${y}`);
      if (x === nextX && y === nextY && zoneId) byZone.get(zoneId).stationaryDwellSeconds += duration;
      for (let second = start; second < end; second += 1) {
        const fraction = (second + 0.5 - start) / duration;
        const cellX = Math.floor(x + fraction * (nextX - x));
        const cellY = Math.floor(y + fraction * (nextY - y));
        const key = `${cellX}:${cellY}`;
        if (!cells.has(key)) cells.set(key, { x: cellX, y: cellY, personSeconds: 0 });
        cells.get(key).personSeconds += 1;
      }
    }
  }
  return {
    zones: [...byZone].map(([zoneId, zone]) => ({ zoneId, visitors: zone.visitors.size, visits: zone.visits,
      engagement: zone.visitors.size / journeys.length, stationaryDwellSeconds: zone.stationaryDwellSeconds })),
    flow: { edges: [...edges.values()].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to)) },
    heatmap: { cellSize, cells: [...cells.values()].sort((a, b) => a.y - b.y || a.x - b.x) },
    definitions: {
      zones: 'Count completed route-node arrivals inside named polygons. Visitors are distinct journeys, and engagement uses all entrance arrivals as the denominator.',
      dwell: 'Count modeled stationary seconds between consecutive equal endpoints at a named node inside the zone. Walking time and post-handoff checkout time are excluded.',
      flow: 'Count completed directed graph traversals. Window-censored partial edges do not count.',
      heatmap: 'Assign each modeled shopping person-second to the one-metre grid cell containing the linearly interpolated midpoint. Cell coordinates are lower-left corners.',
    },
  };
}

export function simulateSpatial({ seed, horizonSeconds, placement }) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xFFFFFFFF || !Number.isSafeInteger(horizonSeconds) ||
      horizonSeconds < 1 || horizonSeconds > 3600 || !['front', 'rear'].includes(placement)) {
    throw new TypeError('Expected uint32 seed, integer horizon 1–3600 seconds, and a front or rear placement');
  }
  const random = seededRandom(seed);
  const journeys = [];
  const checkoutArrivals = [];
  for (let time = 0; time < horizonSeconds;) {
    const id = `arrival-${String(journeys.length + 1).padStart(4, '0')}`;
    const draw = random();
    const mission = draw < 0.3 ? 'featured' : draw < 0.7 ? 'essentials' : draw < 0.85 ? 'specialty' : 'passthrough';
    const interested = random() < 0.4;
    const wantsCheckout = random() < (mission === 'passthrough' ? 0.3 : 0.85);
    const speed = 0.8 + random() * 0.6;
    const missionDwell = 4 + Math.floor(random() * 9);
    const promotionDwell = interested ? 3 + Math.floor(random() * 5) : 0;
    const gap = 4 + Math.floor(random() * 8);
    const journey = routeJourney({ id, arrivalSeconds: time, route: plannedRoute(mission, placement, interested, wantsCheckout),
      horizon: horizonSeconds, speed, mission: { featured: 'front', specialty: 'rear' }[mission] ?? mission,
      promotionNode: placement, promotionDwell, missionDwell });
    journeys.push(journey);
    if (journey.checkout) checkoutArrivals.push({ id, arrivalSeconds: journey.checkout.arrivedAt });
    time += gap;
  }
  checkoutArrivals.sort((a, b) => a.arrivalSeconds - b.arrivalSeconds || a.id.localeCompare(b.id));
  const samples = summarizeOccupancy(journeys, horizonSeconds);
  const promotionExposures = journeys.filter(journey => journey.promotionExposed).length;
  const zones = ZONES.map(([id, label, kind, x1, y1, x2, y2]) => ({ id, label, kind,
    vertices: [[x1, y1], [x2, y1], [x2, y2], [x1, y2]] }));
  return {
    schemaVersion: 1, classification: CLASSIFICATION,
    scenario: { seed, horizonSeconds, placement },
    metrics: {
      arrivals: journeys.length,
      completedJourneys: journeys.filter(journey => journey.status !== 'WINDOW_CENSORED').length,
      promotionExposures, promotionExposureRate: promotionExposures / journeys.length,
      promotionDwellSeconds: journeys.reduce((sum, journey) => sum + journey.promotionDwellSeconds, 0),
      distanceMetres: journeys.reduce((sum, journey) => sum + journey.distanceMetres, 0),
      peakShoppingOccupancy: Math.max(...samples.map(sample => sample.shopping)),
      checkoutArrivals: checkoutArrivals.length,
      observedPersonSeconds: samples.reduce((sum, sample) => sum + sample.shopping, 0),
    },
    layout: {
      bounds: [0, 0, 12, 8], coordinateUnit: 'metre',
      nodes: NODES.map(([id, label, x, y]) => ({ id, label, x, y })),
      edges: LINKS.map(([from, to]) => ({ from, to, distanceMetres: EDGE_DISTANCES.get(`${from}:${to}`) })),
      zones,
      promotion: { placement, nodeId: placement, zoneId: placement === 'front' ? 'product-featured' : 'product-low' },
    },
    journeys, checkoutArrivals, occupancy: { samples },
    spatialSummary: summarizeSpatial(journeys, zones),
    definitions: {
      arrivals: 'Common seeded arrival times, mission, placement interest, speed and dwell draws across the paired scenarios.',
      promotion: 'Exposure is arrival at the promoted node within the window. Promotional dwell is the modeled intentional pause at that node, excluding mission dwell.',
      completedJourneys: 'Pre-service journeys reaching checkout handoff or noncheckout exit by the window boundary.',
      shoppingOccupancy: 'Shopping or entry presence from arrival until checkout handoff, noncheckout exit, or the window boundary. Checkout queue and service occupancy are excluded.',
      checkout: 'Checkout arrival events are handoff inputs for a separate service model. Potential egress after service is outside this model.',
      distance: 'Distance along observed graph segments, with the final partial segment prorated to the simulation window.',
    },
  };
}
