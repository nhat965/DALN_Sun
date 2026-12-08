import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { dt02Scope } from '../packages/spatial_foundation/dt02_analysis.mjs';
import { loadMultiviewDiagnostic } from '../packages/spatial_foundation/multiview_diagnostic.mjs';

test('Site03 multiview preview keeps private metadata and analytical authority out of its payload', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'smartstore-multiview-'));
  const file = path.join(directory, 'candidate.json');
  const baseline = { geometryRevision: 'site03-semantic-v1' };
  const doc = {
    schemaVersion: 1, status: 'AVAILABLE', scope: { ...dt02Scope, unit: 'metre' }, baseGeometryRevision: baseline.geometryRevision,
    revision: 'sample-preview-v1', provenance: 'reconstructed', sourcePath: 'private-source.png',
    objects: [], points: [[0, 1, 0]], lines: [{ id: 'test', label: 'Synthetic fixture', qualification: 'PREVIEW', points: [[0, 1, 0], [1, 1, 1]], sourcePath: 'private.png' }],
  };
  function load(value) {
    writeFileSync(file, JSON.stringify(value));
    return loadMultiviewDiagnostic(file, baseline);
  }
  try {
    const sanitized = load(doc);
    assert.equal(sanitized.status, 'AVAILABLE');
    assert.equal(sanitized.sourcePath, undefined);
    assert.equal(sanitized.lines[0].sourcePath, undefined);
    assert.deepEqual(sanitized.points, doc.points);
    assert.equal(load({ ...doc, scope: { ...doc.scope, siteId: 'other' } }).status, 'UNAVAILABLE');
    assert.equal(load({ ...doc, baseGeometryRevision: 'old' }).status, 'UNAVAILABLE');
    assert.equal(load({ ...doc, points: [[100, 0, 0]] }).status, 'UNAVAILABLE');
    assert.equal(load({ ...doc, objects: [{ id: 'S01', label: 'Fixture', type: 'shelf', heightMetres: 1,
      coordinates: [[0, 0], [0, 1], [1, 1]], geometryStatus: 'APPROXIMATE', analysisQualified: true }] }).status, 'UNAVAILABLE');
    assert.equal(loadMultiviewDiagnostic(file, undefined).status, 'UNAVAILABLE');
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
