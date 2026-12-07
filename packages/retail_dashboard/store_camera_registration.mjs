import { buildStoreDisplayGeometry } from './r14_store_geometry.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { buildSyntheticStoreProjection } from './store_projection.mjs';

const ID = /^[a-z][a-z0-9-]{0,63}$/u;
const zoneKinds = new Set(['entrance', 'exit', 'aisle', 'product', 'checkout', 'queue', 'storage']);
const provenance = 'R11_R12_R14_SYNTHETIC_STORE';

function rectangle(vertices) {
  const x = vertices.map(point => point[0]);
  const y = vertices.map(point => point[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}

function buildDemo() {
  const fixture = buildUnifiedStoreFixture();
  const { layout, placements, scope } = fixture;
  const { furnishings } = buildStoreDisplayGeometry(fixture);
  const { cameras } = buildSyntheticStoreProjection({ zones: layout.zones });
  return {
    schemaVersion: 1,
    mode: 'SIMULATION', classification: 'synthetic', provenance,
    store: { id: scope.storeId, name: 'Cửa hàng SmartStore mô phỏng' },
    floor: { id: scope.floorId, layoutVersion: scope.layoutVersion, coordinateRef: 'r11-floor-metres',
      unit: 'metre', origin: 'bottom-left', axes: ['right', 'up'], bounds: layout.bounds },
    zones: layout.zones.map(({ id, label, kind, vertices }) => ({ id, name: label, kind, bounds: rectangle(vertices) })),
    shelves: furnishings.filter(row => row.kind === 'shelf' || row.kind === 'display').map(({ id, label, zoneId, bounds }) => ({
      id, name: label, zoneId, bounds, sku: placements.find(row => row.zoneId === zoneId)?.sku ?? null,
    })),
    checkouts: furnishings.filter(row => row.kind === 'counter').map(({ id, label, zoneId, bounds }) => ({
      id, name: label, zoneId, bounds, queueZoneId: null,
    })),
    cameras: cameras.map(({ id, label, position, footprintBounds, calibrationRef }) => ({
      id, name: label, position: position.slice(0, 2), orientationDegrees: null, sourceRef: id, calibrationRef,
      coverage: { kind: 'SIMULATED', bounds: footprintBounds },
    })),
    business: { posRef: 'r12-synthetic-pos', inventoryRef: 'r12-synthetic-inventory', checkoutZoneId: 'checkout' },
  };
}

const demo = buildDemo();
const seedCameras = new Map(demo.cameras.map(camera => [camera.id, camera]));
const seedSkus = new Map(demo.shelves.filter(shelf => shelf.sku).map(shelf => [shelf.sku, shelf.zoneId]));
const same = (left, right) => Array.isArray(left) && left.length === right.length && left.every((value, i) => value === right[i]);
const matches = (input, keys) => input !== null && typeof input === 'object' && !Array.isArray(input) &&
  Object.keys(input).length === keys.length && keys.every(key => Object.hasOwn(input, key));
const isId = value => typeof value === 'string' && ID.test(value);
const isName = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 100;
const pointOnFloor = (point, [left, bottom, right, top]) => Array.isArray(point) && point.length === 2 &&
  point.every(Number.isFinite) && point[0] >= left && point[0] <= right && point[1] >= bottom && point[1] <= top;
const boundsInside = (box, container) => Array.isArray(box) && box.length === 4 &&
  pointOnFloor(box.slice(0, 2), container) && pointOnFloor(box.slice(2), container) && box[0] < box[2] && box[1] < box[3];

export function demoStoreConfiguration() {
  return structuredClone(demo);
}

/** The single editable profile is synthetic. Research and pilot ingestion retain their own gates. */
export function validateStoreCameraConfig(config) {
  const issues = [];
  const check = (valid, field, code) => { if (!valid) issues.push({ field, code }); };
  const result = () => ({ valid: issues.length === 0, issues });
  const rows = (key, maximum, keys, inspect) => {
    const collection = config[key];
    if (!Array.isArray(collection) || collection.length > maximum) {
      check(false, key, 'COLLECTION');
      return [];
    }
    const ids = new Set();
    return collection.filter((row, index) => {
      const field = `${key}.${index}`;
      if (!matches(row, ['id', 'name', ...keys])) {
        check(false, field, 'FIELDS');
        return false;
      }
      check(isId(row.id) && !ids.has(row.id), `${field}.id`, 'IDENTITY');
      ids.add(row.id);
      check(isName(row.name), `${field}.name`, 'NAME');
      inspect(row, field);
      return true;
    });
  };

  if (!matches(config, Object.keys(demo))) {
    check(false, 'configuration', 'FIELDS');
    return result();
  }
  check(config.schemaVersion === 1, 'schemaVersion', 'VERSION');
  check(config.mode === demo.mode && config.classification === demo.classification && config.provenance === provenance, 'mode', 'SCOPE');
  check(matches(config.store, ['id', 'name']) && config.store.id === demo.store.id && isName(config.store.name), 'store', 'IDENTITY');
  const floor = config.floor;
  check(matches(floor, Object.keys(demo.floor)) && floor.id === demo.floor.id && floor.layoutVersion === demo.floor.layoutVersion &&
    floor.coordinateRef === demo.floor.coordinateRef && floor.unit === demo.floor.unit && floor.origin === demo.floor.origin &&
    same(floor.axes, demo.floor.axes) && same(floor.bounds, demo.floor.bounds), 'floor', 'COORDINATES');

  const zones = new Map(rows('zones', 64, ['kind', 'bounds'], (zone, field) => {
    check(zoneKinds.has(zone.kind), `${field}.kind`, 'ZONE_KIND');
    check(boundsInside(zone.bounds, demo.floor.bounds), `${field}.bounds`, 'GEOMETRY');
  }).map(zone => [zone.id, zone]));

  function checkPlacement(row, field, kind) {
    const zone = zones.get(row.zoneId);
    check(zone?.kind === kind, `${field}.zoneId`, 'ZONE_REFERENCE');
    if (zone && boundsInside(zone.bounds, demo.floor.bounds)) {
      check(boundsInside(row.bounds, zone.bounds), `${field}.bounds`, 'GEOMETRY');
    }
  }

  rows('shelves', 64, ['zoneId', 'bounds', 'sku'], (row, field) => {
    checkPlacement(row, field, 'product');
    check(row.sku === null || seedSkus.get(row.sku) === row.zoneId, `${field}.sku`, 'BUSINESS_REFERENCE');
  });
  rows('checkouts', 32, ['zoneId', 'bounds', 'queueZoneId'], (row, field) => {
    checkPlacement(row, field, 'checkout');
    check(row.queueZoneId === null || zones.get(row.queueZoneId)?.kind === 'queue', `${field}.queueZoneId`, 'ZONE_REFERENCE');
  });
  rows('cameras', 32, ['position', 'orientationDegrees', 'sourceRef', 'calibrationRef', 'coverage'], (row, field) => {
    const seed = seedCameras.get(row.id);
    check(pointOnFloor(row.position, demo.floor.bounds), `${field}.position`, 'GEOMETRY');
    check(row.orientationDegrees === null || Number.isFinite(row.orientationDegrees) && row.orientationDegrees >= 0 && row.orientationDegrees < 360,
      `${field}.orientationDegrees`, 'ANGLE');
    check(row.sourceRef === null || Boolean(seed && row.sourceRef === seed.sourceRef), `${field}.sourceRef`, 'SOURCE_REFERENCE');
    const model = seed && row.sourceRef === seed.sourceRef && same(row.position, seed.position) && row.orientationDegrees === null;
    check(row.calibrationRef === null || Boolean(model && row.calibrationRef === seed.calibrationRef), `${field}.calibrationRef`, 'CALIBRATION_REFERENCE');
    const { coverage } = row;
    check(coverage === null || matches(coverage, ['kind', 'bounds']) && boundsInside(coverage.bounds, demo.floor.bounds) &&
      (coverage.kind === 'MANUAL' || coverage.kind === 'SIMULATED' && model && row.calibrationRef === seed.calibrationRef &&
        same(coverage.bounds, seed.coverage.bounds)), `${field}.coverage`, 'COVERAGE');
  });

  const { business } = config;
  check(matches(business, Object.keys(demo.business)) && (business.posRef === null || business.posRef === demo.business.posRef) &&
    (business.inventoryRef === null || business.inventoryRef === demo.business.inventoryRef) &&
    (business.checkoutZoneId === null || business.checkoutZoneId === demo.business.checkoutZoneId &&
      zones.get(business.checkoutZoneId)?.kind === 'checkout'), 'business', 'BUSINESS_REFERENCE');
  return result();
}
