import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPilotPreflight } from '../packages/retail_dashboard/pilot_preflight.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const repository = fileURLToPath(new URL('../', import.meta.url));
const root = path.join(path.parse(repository).root, 'synthetic-metadata-only', 'no-files');
const period = { windowStart: '2026-12-01T00:00:00Z', windowEnd: '2026-12-02T00:00:00Z' };
const scope = { organizationId: 'org-test', storeId: 'store-test', floorId: 'floor-1', layoutVersion: 'plan-2',
  geometryVersion: 'geometry-3', coordinateRef: 'frame-test', clockId: 'clock-test' };
const asset = evidenceId => ({ ...scope, evidenceId, sha256: sha(evidenceId) });
const windowAsset = key => ({ ...asset(key), ...period });

// Synthetic descriptors only. The real-mode literal exercises the contract without attaching any data.
function fixture() {
  const cameraId = 'camera-test';
  return {
    schemaVersion: 'pilot-handoff-metadata-1.0.0',
    scope: { ...scope, ...period, mode: 'RETAIL_PILOT', classification: 'real', unit: 'metre', timeZone: 'UTC' },
    layout: { ...asset('layout'), zoneRevision: 'zones-v1' },
    cameras: [{ ...asset('camera'), cameraId, width: 800, height: 600, fps: 15,
      timestampSource: 'HARDWARE_TIMESTAMP', calibration: { ...asset('calibration'), cameraId, revision: 'r1',
        controlPointEvidenceId: 'control', validRegionEvidenceId: 'region' } }],
    pos: windowAsset('pos'), inventory: windowAsset('inventory'), placements: windowAsset('placements'),
    coverageEvidence: windowAsset('coverage'),
    clockEvidence: { ...windowAsset('clock'), physicalClockVerified: true, measuredOffsetMs: 0 },
    businessIdMapping: { ...windowAsset('mapping'), zoneIds: ['a'], zoneRevision: 'zones-v1' },
    zoneAuthorization: { ...windowAsset('authorization'), zoneIds: ['a', 'b'], zoneRevision: 'zones-v1' },
    independentEvidence: { ...windowAsset('inspection'), independent: true, modelOutputAllowed: false },
    authorizedUseEvidenceId: 'owner-test', retentionPolicyId: 'retention-test',
    deidentification: { status: 'PASS', personalFieldsRemoved: true, productIdsTokenized: true,
      receiptSha256: sha('privacy') },
  };
}

function review(manifest) {
  const keys = new Set();
  JSON.stringify(manifest, (key, value) => { keys.add(key); return value; });
  return { root, asOf: '2026-12-03T00:00:00Z', approval: {
    approvedRoot: root, authorizedUseEvidenceId: 'owner-test', permission: 'GRANTED',
    permissionDocumentSha256: sha('permission'), privacyReview: 'PASS', privacyDocumentSha256: sha('privacy'),
    validFrom: '2026-12-01T00:00:00Z', retainUntil: '2027-01-01T00:00:00Z',
    manifestSha256: sha(JSON.stringify(manifest, [...keys].sort())),
  } };
}

function unreleased(result) {
  assert.equal(result.releaseState, 'BLOCKED_PREFLIGHT');
  assert.equal(result.realDataReplay, 'NOT_RUN');
  assert.equal(result.physicalSynchronization, 'UNVERIFIED');
  assert.equal(result.physicalAccuracy, 'NOT_EVALUATED');
  assert.equal(result.materialized, false);
  assert.equal(result.groundTruthRelease, 'BLOCKED');
  assert.equal(result.businessImpactRelease, 'CANDIDATE_OR_BLOCKED');
  const text = JSON.stringify(result);
  assert.doesNotMatch(text, /store-test|camera-test|no-files|sensitive-marker|[a-f0-9]{64}/u);
}

function blocked(manifest, context, code) {
  const result = inspectPilotPreflight(manifest, context);
  unreleased(result);
  assert.equal(result.status, 'BLOCKED');
  assert.ok([...result.gaps, ...result.blockers].includes(code), JSON.stringify(result));
}

test('no external handoff leaves all eight gates closed and does not inspect a payload', () => {
  const absent = inspectPilotPreflight();
  assert.deepEqual(absent.blockers, ['POS_HANDOFF_MISSING', 'INVENTORY_HANDOFF_MISSING',
    'OWNER_APPROVAL_REQUIRED', 'DEIDENTIFICATION_UNREVIEWED', 'MAPPING_MISSING', 'BUSINESS_CLOCK_UNVERIFIED',
    'ZONE_UNAUTHORIZED', 'INDEPENDENT_EVIDENCE_MISSING']);
  assert.deepEqual(inspectPilotPreflight(new Proxy({}, { get() { assert.fail('read'); } })), absent);
  unreleased(absent);
});

test('complete in-memory metadata can only request review and preserves the original object', () => {
  const manifest = fixture();
  const before = structuredClone(manifest);
  const context = review(manifest);
  const result = inspectPilotPreflight(manifest, context);
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(result.blockers, []);
  assert.equal(result.status, 'EVIDENCE_REVIEW_REQUIRED');
  assert.deepEqual(inspectPilotPreflight(Object.fromEntries(Object.entries(manifest).reverse()), context), result);
  assert.deepEqual(manifest, before);
  unreleased(result);
});

test('rejects relative, repository, parent, device, encoded and traversal roots before processing metadata', () => {
  const manifest = fixture();
  for (const candidate of ['', '.', 'relative', path.parse(root).root, path.resolve(repository),
    path.join(repository, 'reports'), path.dirname(path.resolve(repository)), root + path.sep + '..',
    root + path.sep + 'CON', root + path.sep + '%2e%2e', root + ':stream', '\\\\host\\share', 'C:relative']) {
    const context = review(manifest);
    context.root = context.approval.approvedRoot = candidate;
    blocked(manifest, context, 'EXTERNAL_HANDOFF_REQUIRED');
  }
});

test('approval must be separate, current and bound to the exact approved root, use and manifest', () => {
  const manifest = fixture();
  for (const change of [c => { delete c.approval; }, c => { c.approval.permission = 'REQUESTED'; },
    c => { c.root += '-other'; }, c => { c.approval.authorizedUseEvidenceId = 'other'; },
    c => { c.asOf = c.approval.retainUntil; }, c => { c.asOf = '2026-11-30T23:59:59Z'; },
    c => { c.asOf = '2026-12-02'; }, c => { c.approval.retainUntil = '2027-02-30T00:00:00Z'; }]) {
    const context = review(manifest);
    change(context);
    blocked(manifest, context, 'OWNER_APPROVAL_REQUIRED');
  }
  const context = review(manifest);
  manifest.inventory.sha256 = sha('altered');
  blocked(manifest, context, 'CHECKSUM_MANIFEST_UNVERIFIED');
});

test('missing proofs, self approval, incomplete privacy and undeclared payloads cannot be promoted', () => {
  for (const [field, code] of Object.entries({ pos: 'POS_HANDOFF_MISSING', inventory: 'INVENTORY_HANDOFF_MISSING',
    deidentification: 'DEIDENTIFICATION_UNREVIEWED', businessIdMapping: 'MAPPING_MISSING',
    clockEvidence: 'BUSINESS_CLOCK_UNVERIFIED', zoneAuthorization: 'ZONE_UNAUTHORIZED',
    independentEvidence: 'INDEPENDENT_EVIDENCE_MISSING' })) {
    const manifest = fixture();
    delete manifest[field];
    blocked(manifest, review(manifest), code);
  }
  for (const change of [m => { m.approval = review(m).approval; }, m => { m.pos.rows = ['sensitive-marker']; },
    m => { m.cameras[0].calibration.note = 'sensitive-marker'; }, m => { m.deidentification.status = 'PENDING'; },
    m => { m.deidentification.productIdsTokenized = false; }, m => { m.inventory.sha256 = '0'.repeat(64); },
    m => { m.scope.classification = 'synthetic'; }, m => { m.clockEvidence.physicalClockVerified = false; },
    m => { delete m.scope.geometryVersion; }, m => { delete m.cameras[0].calibration.revision; }]) {
    const manifest = fixture();
    change(manifest);
    blocked(manifest, review(manifest), 'INVALID_METADATA');
  }
  const manifest = fixture();
  const context = review(manifest);
  blocked(manifest, { ...context, approval: { ...context.approval, privacyReview: 'PENDING' } },
    'DEIDENTIFICATION_UNREVIEWED');
  context.approval.privacyDocumentSha256 = sha('different');
  blocked(manifest, context, 'DEIDENTIFICATION_UNREVIEWED');
});

test('rejects scope, calendar, zone and calibration conflicts even when the manifest digest matches', () => {
  for (const [code, change] of [
    ['POS_HANDOFF_MISSING', m => { m.pos.storeId = 'other'; }],
    ['INVENTORY_HANDOFF_MISSING', m => { m.inventory.windowEnd = period.windowStart; }],
    ['GEOMETRY_OR_SCOPE_MISMATCH', m => { m.layout.geometryVersion = 'other'; }],
    ['CAMERA_0_CALIBRATION', m => { m.cameras[0].calibration.cameraId = 'other'; }],
    ['CAMERA_REGISTRY', m => { m.cameras.push(structuredClone(m.cameras[0])); }],
    ['BUSINESS_CLOCK_UNVERIFIED', m => { m.clockEvidence.clockId = 'other'; }],
    ['BUSINESS_TIME_AND_UTC_WINDOW', m => { m.scope.timeZone = 'unknown/unknown'; }],
    ['ZONE_UNAUTHORIZED', m => { m.businessIdMapping.zoneIds.push('c'); }],
    ['ZONE_UNAUTHORIZED', m => { m.zoneAuthorization.zoneRevision = 'other'; }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.sha256 = m.pos.sha256; }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.evidenceId = m.inventory.evidenceId; }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.sha256 = sha('privacy'); }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.sha256 = sha('permission'); }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.independent = false; }],
    ['INDEPENDENT_EVIDENCE_MISSING', m => { m.independentEvidence.modelOutputAllowed = true; }],
  ]) {
    const manifest = fixture();
    change(manifest);
    blocked(manifest, review(manifest), code);
  }
});
