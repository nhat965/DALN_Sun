const BOUNDS = [0, 0, 12, 8];
const WIDTH = 800;
const HEIGHT = 600;
const FOCAL = 600;
const CX = WIDTH / 2;
const CY = HEIGHT / 2;
const CAMERA_Z = 6;
const SCALE = FOCAL / CAMERA_Z;
const CAMERAS = [
  { id: 'synthetic-camera-a', label: 'Camera mô phỏng A', x: 3, y: 4 },
  { id: 'synthetic-camera-b', label: 'Camera mô phỏng B', x: 8, y: 4 },
];
// Hand-calculated ruler/control pairs, held out of the intrinsic and extrinsic derivation.
const CONTROLS = [
  ['A1', 'synthetic-camera-a', [1, 6], [200, 100]],
  ['A2', 'synthetic-camera-a', [5, 2], [600, 500]],
  ['B1', 'synthetic-camera-b', [6, 6], [200, 100]],
  ['B2', 'synthetic-camera-b', [10, 2], [600, 500]],
];

const rectangle = ([x1, y1, x2, y2]) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
const positiveArea = ([x1, y1, x2, y2]) => Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
const intersection = ([ax1, ay1, ax2, ay2], [bx1, by1, bx2, by2]) => [
  Math.max(ax1, bx1), Math.max(ay1, by1), Math.min(ax2, bx2), Math.min(ay2, by2),
];
const within = (tuple, [x1, y1, x2, y2]) => Array.isArray(tuple) && tuple.length === 2 && tuple.every(Number.isFinite)
  && tuple[0] >= x1 && tuple[0] <= x2 && tuple[1] >= y1 && tuple[1] <= y2;
const unavailable = reason => ({ status: 'UNAVAILABLE', reason });

function cameraModel({ id, label, x, y }) {
  // Camera looks down -Z. Its right direction is +X and its image-down direction is -Y.
  const extrinsics = [[1, 0, 0, -x], [0, -1, 0, y], [0, 0, -1, CAMERA_Z]];
  const intrinsics = [[FOCAL, 0, CX], [0, FOCAL, CY], [0, 0, 1]];
  const projection = intrinsics.map(row => extrinsics[0].map((_, column) => row.reduce((sum, value, axis) =>
    sum + value * extrinsics[axis][column], 0)));
  const floorHomography = projection.map(row => [row[0], row[1], row[3]]);
  const inverseFloorHomography = [[1 / FOCAL, 0, (x - CX / SCALE) / CAMERA_Z],
    [0, -1 / FOCAL, (y + CY / SCALE) / CAMERA_Z], [0, 0, 1 / CAMERA_Z]];
  const footprintBounds = intersection(BOUNDS, [x - CX / SCALE, y - (HEIGHT - CY) / SCALE,
    x + (WIDTH - CX) / SCALE, y + CY / SCALE]);
  return { id, label, calibrationRef: `r12-nadir-v1-${id}`, position: [x, y, CAMERA_Z], image: { width: WIDTH, height: HEIGHT },
    intrinsics, extrinsics, projection, floorHomography, inverseFloorHomography, footprintBounds };
}

function transform(matrix, [x, y]) {
  const [a, b, w] = matrix.map(row => row[0] * x + row[1] * y + row[2]);
  return [a / w, b / w];
}

export function projectStoreFloor(cameraId, world) {
  const camera = CAMERAS.find(({ id }) => id === cameraId);
  if (!camera) return unavailable('UNKNOWN_SYNTHETIC_CAMERA');
  if (!within(world, BOUNDS)) return unavailable('OUTSIDE_SYNTHETIC_FLOOR');
  const model = cameraModel(camera);
  if (!within(world, model.footprintBounds)) return unavailable('OUTSIDE_CAMERA_FOOTPRINT');
  return { status: 'VALID', image: transform(model.floorHomography, world) };
}

export function unprojectStoreFloor(cameraId, image) {
  const camera = CAMERAS.find(({ id }) => id === cameraId);
  if (!camera) return unavailable('UNKNOWN_SYNTHETIC_CAMERA');
  if (!within(image, [0, 0, WIDTH, HEIGHT])) return unavailable('OUTSIDE_IMAGE_PLANE');
  const world = transform(cameraModel(camera).inverseFloorHomography, image);
  return within(world, BOUNDS) ? { status: 'VALID', world } : unavailable('OUTSIDE_SYNTHETIC_FLOOR');
}

function rectangleZone(zone) {
  const vertices = zone?.vertices;
  if (typeof zone?.id !== 'string' || !zone.id || !Array.isArray(vertices) || vertices.length !== 4
      || !vertices.every(vertex => within(vertex, BOUNDS))) throw new TypeError('Expected synthetic rectangle in floor bounds');
  const xs = vertices.map(vertex => vertex[0]);
  const ys = vertices.map(vertex => vertex[1]);
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const corners = new Set(rectangle(bounds).map(vertex => vertex.join(':')));
  if (corners.size !== 4 || new Set(vertices.map(vertex => vertex.join(':'))).size !== 4 ||
      vertices.some((vertex, index) => !corners.has(vertex.join(':')) ||
        vertex.every((value, axis) => value !== vertices[(index + 1) % 4][axis]))) {
    throw new TypeError('Expected connected axis-aligned synthetic rectangle');
  }
  return bounds;
}

export function buildSyntheticStoreProjection({ zones = [] } = {}) {
  if (!Array.isArray(zones) || zones.length > 100 || new Set(zones.map(zone => zone?.id)).size !== zones.length) {
    throw new TypeError('Expected at most 100 distinctly named synthetic zones');
  }
  const checkedZones = zones.map(zone => ({ id: zone.id, bounds: rectangleZone(zone) }));
  const cameras = CAMERAS.map(cameraModel).map(model => {
    const footprint = rectangle(model.footprintBounds);
    return { ...model, footprint, footprintAreaSquareMetres: positiveArea(model.footprintBounds),
      zoneCoverage: checkedZones.map(({ id: zoneId, bounds }) => {
        const areaSquareMetres = positiveArea(intersection(model.footprintBounds, bounds));
        return { zoneId, areaSquareMetres, fraction: areaSquareMetres / positiveArea(bounds) };
      }) };
  });
  const overlap = intersection(cameras[0].footprintBounds, cameras[1].footprintBounds);
  const controls = CONTROLS.map(([id, cameraId, world, image]) => {
    const projected = projectStoreFloor(cameraId, world).image;
    const recovered = unprojectStoreFloor(cameraId, image).world;
    return { id, cameraId, world: [...world], image: [...image], projected, recovered,
      projectionResidualPixels: Math.hypot(...projected.map((value, index) => value - image[index])),
      floorResidualMetres: Math.hypot(...recovered.map((value, index) => value - world[index])) };
  });
  return {
    schemaVersion: 1, classification: 'SIMULATED_DATA',
    scope: { id: 'r12-synthetic-store', siteId: 'r12-synthetic-store', floorId: 'floor-main', layoutVersion: 'r11-graph-v1',
      coordinateFrame: 'synthetic_store_floor', unit: 'metre', axes: { x: 'RIGHT', y: 'UP', z: 'UP_FROM_FLOOR' } },
    floor: { bounds: [...BOUNDS], planeZ: 0 },
    timeline: { unit: 'second', source: 'SYNTHETIC_CLOCK' },
    cameras,
    overlap: { status: 'AVAILABLE', polygon: rectangle(overlap), areaSquareMetres: positiveArea(overlap) },
    validation: { status: 'SYNTHETIC_CONTROLS_VERIFIED', controls,
      method: 'Hand-calculated control pixels for ideal nadir pinhole cameras, withheld from matrix derivation.',
      maxProjectionResidualPixels: Math.max(...controls.map(row => row.projectionResidualPixels)),
      maxFloorResidualMetres: Math.max(...controls.map(row => row.floorResidualMetres)) },
    realSite03: { status: 'NOT_EVALUATED', physicalSynchronization: 'UNVERIFIED',
      reason: 'The publisher coordinate grid does not contain independent image-to-floor control points or a same-site registered layout.' },
  };
}
