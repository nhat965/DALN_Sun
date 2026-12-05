import { simulateSpatial } from './whatif_spatial.mjs';

const walls = [
  { id: 'wall-south', from: [0, 0], to: [12, 0] },
  { id: 'wall-north', from: [0, 8], to: [12, 8] },
  { id: 'wall-west-south', from: [0, 0], to: [0, 3] },
  { id: 'wall-west-north', from: [0, 5], to: [0, 8] },
  { id: 'wall-east-south', from: [12, 0], to: [12, 3] },
  { id: 'wall-east-north', from: [12, 5], to: [12, 8] },
];

const furnishings = [
  { id: 'featured-display', zoneId: 'product-featured', label: 'Kệ trưng bày nổi bật', kind: 'display', bounds: [2.95, 1.18, 4.6, 1.55], heightMetres: .65 },
  { id: 'essentials-shelf', zoneId: 'product-essentials', label: 'Kệ hàng thiết yếu', kind: 'shelf', bounds: [5.8, 1.2, 7.65, 1.55], heightMetres: 1.05 },
  { id: 'specialty-shelf', zoneId: 'product-low', label: 'Kệ đặc sản', kind: 'shelf', bounds: [5.8, 6.5, 7.6, 6.85], heightMetres: 1.05 },
  { id: 'checkout-counter-1', zoneId: 'checkout', label: 'Quầy thanh toán 1', kind: 'counter', bounds: [8.8, 4.35, 9.75, 4.75], heightMetres: .9 },
  { id: 'checkout-counter-2', zoneId: 'checkout', label: 'Quầy thanh toán 2', kind: 'counter', bounds: [8.8, 3.22, 9.75, 3.62], heightMetres: .9 },
];

function intersects([x1, y1], [x2, y2], [left, bottom, right, top]) {
  let start = 0;
  let end = 1;
  for (const [a, b, lower, upper] of [[x1, x2, left, right], [y1, y2, bottom, top]]) {
    if (a === b) {
      if (a < lower || a > upper) return false;
      continue;
    }
    const p = (lower - a) / (b - a);
    const q = (upper - a) / (b - a);
    start = Math.max(start, Math.min(p, q));
    end = Math.min(end, Math.max(p, q));
    if (start > end) return false;
  }
  return true;
}

export function buildStoreDisplayGeometry(fixture) {
  const { scope, layout, journeys } = fixture;
  if (scope.mode !== 'SIMULATION' || scope.classification !== 'SIMULATED_DATA' ||
    scope.layoutVersion !== 'r11-graph-v1' || scope.storeId !== 'r12-synthetic-store' || scope.floorId !== 'floor-main' ||
    scope.startSeconds !== 0 || layout.coordinateUnit !== 'metre' || layout.bounds.join() !== '0,0,12,8') {
    throw new TypeError('Display geometry needs the accepted simulation layout');
  }
  const zones = new Map(layout.zones.map(zone => [zone.id, zone]));
  const nodes = new Map(layout.nodes.map(node => [node.id, [node.x, node.y]]));
  const segments = layout.edges.map(({ from, to }) => [nodes.get(from), nodes.get(to)]);
  // Include both scenario variants and the supplied baseline. Furnishings do not drive routing or optics.
  for (const paths of [journeys, ...['front', 'rear'].map(placement =>
    simulateSpatial({ seed: 2026, horizonSeconds: scope.endSeconds, placement }).journeys)]) {
    for (const { points } of paths) {
      for (let i = 1; i < points.length; i += 1) segments.push([points[i - 1].slice(1), points[i].slice(1)]);
    }
  }
  for (const { id, zoneId, bounds: [left, bottom, right, top] } of furnishings) {
    const vertices = zones.get(zoneId)?.vertices;
    const covered = vertices?.length === 4 && [[left, bottom], [right, top]].every(([x, y]) =>
      x > Math.min(...vertices.map(point => point[0])) && x < Math.max(...vertices.map(point => point[0])) &&
      y > Math.min(...vertices.map(point => point[1])) && y < Math.max(...vertices.map(point => point[1])));
    if (!covered || segments.some(([a, b]) => !a || !b || intersects(a, b, [left - .12, bottom - .12, right + .12, top + .12]))) {
      throw new TypeError(`Display fixture conflicts with its zone or modeled paths: ${id}`);
    }
  }
  return {
    schemaVersion: 1, scope: { ...scope }, classification: 'SIMULATED_DATA', unit: 'metre',
    provenance: 'R14_SYNTHETIC_FURNISHINGS_DISPLAY_ONLY',
    walls: walls.map(({ id, from, to }) => ({ id, from: [...from], to: [...to], heightMetres: .8 })),
    furnishings: furnishings.map(item => ({ ...item, bounds: [...item.bounds] })),
  };
}
