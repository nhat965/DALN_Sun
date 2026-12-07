const ID = /^[\w.-]{1,96}$/u;
const HASH = /^[a-f0-9]{64}$/u;
const validId = value => typeof value === 'string' && ID.test(value);
const validSha = value => typeof value === 'string' && HASH.test(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().replace('.000Z', 'Z') === value.replace('.000Z', 'Z');

/**
 * Check a pilot metadata handoff before any assets are consumed.
 * Declared hashes, fields and quality evidence still require independent review.
 */
export function inspectPilotHandoff(manifest = {}) {
  const gaps = [];
  const check = (condition, label) => { if (!condition) gaps.push(label); };
  const scope = manifest?.scope ?? {};
  check(scope.mode === 'RETAIL_PILOT' && scope.classification === 'real', 'REAL_PILOT_SCOPE');
  check(['organizationId', 'storeId', 'floorId', 'layoutVersion', 'coordinateRef', 'clockId'].every(key =>
    validId(scope[key])) && scope.unit === 'metre', 'IDENTITY_AND_COORDINATES');
  let zoneValid = false;
  if (typeof scope.timeZone === 'string') {
    try {
      new Intl.DateTimeFormat('en', { timeZone: scope.timeZone });
      zoneValid = true;
    } catch {
      zoneValid = false;
    }
  }
  check(zoneValid && timestamp(scope.windowStart) && timestamp(scope.windowEnd) &&
    Date.parse(scope.windowStart) < Date.parse(scope.windowEnd), 'BUSINESS_TIME_AND_UTC_WINDOW');
  const compatible = record => record && ['storeId', 'floorId', 'layoutVersion', 'clockId', 'coordinateRef']
    .every(key => validId(scope[key]) && record[key] === scope[key]);
  const asset = value => compatible(value) && validSha(value.sha256) && validId(value.evidenceId);
  check(asset(manifest?.layout) && validId(manifest.layout.zoneRevision), 'SAME_SITE_LAYOUT_ASSET');
  const cameras = Array.isArray(manifest?.cameras) && manifest.cameras.length <= 32 ? manifest.cameras : [];
  check(cameras.length > 0 && new Set(cameras.map(camera => camera?.cameraId)).size === cameras.length,
    'CAMERA_REGISTRY');
  for (const [i, camera] of cameras.entries()) {
    if (!asset(camera) || !validId(camera.cameraId) || !Number.isInteger(camera.width) || camera.width <= 0 ||
      !Number.isInteger(camera.height) || camera.height <= 0 || !Number.isFinite(camera.fps) || camera.fps <= 0 ||
      !['PRESENTATION_TIMESTAMP', 'HARDWARE_TIMESTAMP'].includes(camera.timestampSource)) gaps.push(`CAMERA_${i}_SOURCE`);
    const calibration = camera?.calibration;
    if (!asset(calibration) || calibration.cameraId !== camera.cameraId ||
      !validId(calibration.revision) || !validId(calibration.controlPointEvidenceId) ||
      !validId(calibration.validRegionEvidenceId)) gaps.push(`CAMERA_${i}_CALIBRATION`);
  }
  const windowAsset = record => asset(record) && record.windowStart === scope.windowStart && record.windowEnd === scope.windowEnd;
  check(windowAsset(manifest?.clockEvidence), 'CLOCK_AND_MEASURED_OFFSET_EVIDENCE');
  check(windowAsset(manifest?.coverageEvidence), 'COVERAGE_AND_OVERLAP_EVIDENCE');
  check(windowAsset(manifest?.placements) && windowAsset(manifest?.pos) &&
    windowAsset(manifest?.inventory), 'ALIGNED_PLACEMENT_POS_INVENTORY_EVIDENCE');
  check(validId(manifest?.authorizedUseEvidenceId) && validId(manifest?.retentionPolicyId),
    'AUTHORIZATION_AND_RETENTION_EVIDENCE');
  return {
    schemaVersion: 1, status: gaps.length ? 'BLOCKED' : 'EVIDENCE_REVIEW_REQUIRED', gaps,
    evaluated: 'METADATA_COMPATIBILITY_ONLY',
    physicalSynchronization: 'UNVERIFIED', physicalAccuracy: 'NOT_EVALUATED',
    materialized: false,
  };
}
