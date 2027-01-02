// Independent implementation of the version 1 interchange used by M05, M07, M20 and Core2.
import { area, cameraParameters, check, finite, footprint, intersection, rectangle, vector } from './geometry.mjs';

export const coordinates = 'X right, Y back, Z up. metres (approx.). glTF = (X, Z, -Y)';
export const isId = x => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(x);
export const validFraction = v => finite(v) && v >= 0 && v <= 1;
const entered = new WeakMap();
const distinct = values => new Set(values).size === values.length;
const textField = x => typeof x === 'string' && x.length <= 512;
const ids = (list, n) => Array.isArray(list) && list.length <= n && list.every(isId) && distinct(list);
export function compatibleFields(value, expected) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.entries(expected).every(([k,v]) => !Object.hasOwn(value,k) || value[k] === v);
}
async function digest(text) {
  const bytes = new TextEncoder().encode(text);
  const result = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, '0')).join('');
}

export async function importScene(text, storeId, { synthetic = false } = {}) {
  check(typeof text === 'string' && text.length > 0 && text.length <= 4_000_000 && isId(storeId), 'SCENE_INPUT');
  const doc = JSON.parse(text.replace(/^\uFEFF/, ''));
  check(doc?.version === 1 && textField(doc.source), 'SCENE_HEADER');
  check(typeof synthetic === 'boolean' && (synthetic
    ? doc.asset_type === 'synthetic' && doc.synthetic_fixture === true
    : (doc.asset_type === undefined || doc.asset_type === 'reconstructed') &&
      (doc.synthetic_fixture === undefined || doc.synthetic_fixture === false)), 'SCENE_ORIGIN');
  check(typeof doc.coordinate_system === 'string' &&
    doc.coordinate_system.replaceAll(' ', '') === coordinates.replaceAll(' ', ''), 'COORDINATES');
  const { width, depth, walls, quality: q, warnings = [] } = doc;
  check([width, depth].every(n => finite(n) && n > 0 && n <= 100) && ids(walls, 4) &&
    walls.every(w => ['left','right','front','back'].includes(w)), 'FLOOR');
  check(typeof q?.connected === 'boolean' && (q.usable_for_review == null ||
    typeof q.usable_for_review === 'boolean') && (q.floor_inlier_fraction == null ||
    validFraction(q.floor_inlier_fraction)) && Array.isArray(warnings) && warnings.length <= 256 &&
    warnings.every(textField), 'QUALITY');
  check(Array.isArray(doc.cameras) && doc.cameras.length && ids(doc.cameras.map(c => c?.id), 64), 'CAMERAS');
  const origin = synthetic ? 'synthetic' : 'reconstructed';
  const declarations = { provenance:origin, asset_type:origin, store_id:storeId, measurement_unit:'m',
    image_space:'shopmap_input', synthetic_fixture:synthetic };
  check(compatibleFields(doc,declarations), 'SCENE_ORIGIN');
  const cameras = doc.cameras.map(c => {
    check(compatibleFields(c,declarations), 'CAMERA_ORIGIN');
    check(c.source_camera == null || isId(c.source_camera), 'SOURCE_CAMERA');
    return { camera_id: c.id, source_camera: c.source_camera ?? null, camera_parameters: cameraParameters(c) };
  });
  const available = new Set(cameras.map(c => c.camera_id));
  check(Array.isArray(doc.objects) && ids(doc.objects.map(o => o?.id), 250), 'OBJECTS');
  check(doc.objects.every(o => compatibleFields(o,declarations)), 'OBJECT_ORIGIN');
  const obstacles = doc.objects.map(({ id, kind, rect, height, views = [], assumed_depth = true }) => {
    check(isId(kind) && vector(rect, 4) && rect[0] >= 0 && rect[1] >= 0 &&
      rect[2] > rect[0] && rect[3] > rect[1] && rect[2] <= width && rect[3] <= depth &&
      finite(height) && height > 0 && height <= 100 && typeof assumed_depth === 'boolean' &&
      ids(views, cameras.length) && views.every(v => available.has(v)), 'OBJECT');
    return { id, kind, rect, height, views, assumed_depth };
  });
  const views = cameras.map(camera => ({ camera_id: camera.camera_id, polygon: footprint(camera,width,depth) }));
  const overlaps = [];
  for (const [i, left] of views.entries()) {
    for (const right of views.slice(i+1)) {
      const polygon = intersection(left.polygon, right.polygon);
      const size = area(polygon);
      if (size > 1e-10) overlaps.push({ cameras: [left.camera_id,right.camera_id], polygon,
        area_model_units2:size, area_m2:synthetic ? size : null });
    }
  }
  const version = await digest(text);
  const polygon = rectangle(width, depth);
  const usable = synthetic && q.connected && q.usable_for_review === true && q.floor_inlier_fraction >= 0.6;
  const map = {
    schema_version: '1.0.0', store_id: storeId, map_version: version,
    calibration_version: await digest(JSON.stringify(cameras)),
    provenance: synthetic ? 'synthetic' : 'reconstructed', source: doc.source,
    coordinate_system: { frame_id: 'shopmap:' + version, axes: 'X_RIGHT_Y_BACK_Z_UP', ground_z: 0 },
    measurement_unit: 'm', scale_verified: false, physical_sync_verified: false,
    floor_geometry: { width, depth, polygon, walls, boundary_status:synthetic ? 'synthetic' : 'reconstruction_extent' },
    walkable_areas: synthetic ? [{ polygon, exclude: obstacles.map(o => o.id), status: 'candidate' }] : [],
    obstacles, shelves: obstacles.filter(o => o.kind === 'shelf').map(o => o.id), entrances: null, exits: null,
    cameras, camera_visibility: views, camera_overlap: overlaps,
    geometry_confidence: { connected: q.connected, floor_inlier_fraction: q.floor_inlier_fraction ?? null,
      usable_for_review: q.usable_for_review ?? null, physical_accuracy: null },
    validation_status: usable ? 'SYNTHETIC_ONLY' : 'MAP_ONLY', warnings,
  };
  // Keep map objects compatible with diagnostic callers. A changed map must be imported again.
  entered.set(map, JSON.stringify(map));
  return map;
}

export function scopeOf(map) {
  const { store_id, map_version, calibration_version, measurement_unit, provenance, coordinate_system } = map;
  return { store_id, map_version, calibration_version, frame_id: coordinate_system.frame_id, measurement_unit, provenance };
}

export function requireSyntheticMap(map) {
  check(map?.validation_status === 'SYNTHETIC_ONLY' && map.provenance === 'synthetic', 'MAP_ONLY');
  check(map.coordinate_system?.axes === 'X_RIGHT_Y_BACK_Z_UP' && map.coordinate_system.ground_z === 0 &&
    map.coordinate_system.frame_id === 'shopmap:' + map.map_version && map.measurement_unit === 'm', 'COORDINATES');
  check(map.cameras.every(c => c.camera_parameters.image_space === 'shopmap_input' &&
    c.camera_parameters.distortion_parameters === null), 'IMAGE_SPACE');
  check(entered.has(map) && entered.get(map) === JSON.stringify(map), 'MAP_CHANGED');
}
