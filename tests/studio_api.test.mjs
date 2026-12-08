import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createStudioHandler } from '../packages/spatial_foundation/studio_api.mjs';

async function api(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'smartstore-studio-'));
  const handler = createStudioHandler(root, root);
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    void handler(request, response, url.pathname, url.search.slice(1));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  return (route, init) => fetch(base + route, init);
}

const original = {
  id: 'measured-room', revision: 0, schemaVersion: 1, name: 'Measured Room', provenance: 'real', workflow: 'measured',
  coordinateSystem: { unit: 'metre', floorZ: 0, frame: 'store-local-xy' },
  design: { bounds: [0, 0, 4, 3], objects: [{ id: 'floor-1', label: 'Sàn', type: 'floor_surface',
    geometryStatus: 'MANUALLY_ANNOTATED', analysisQualified: true, heightMetres: 0,
    coordinates: [[0, 0], [4, 0], [4, 3], [0, 3]] }] },
  cameras: [],
};

const put = payload => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });

test('Studio saves concurrent revisions once and keeps a reopenable metric candidate', async t => {
  const fetch = await api(t);
  const first = await fetch('/studio/stores', put(original));
  assert.equal(first.status, 200);
  const saved = await first.json();
  assert.equal(saved.revision, 1);
  assert.equal(saved.design.objects[0].analysisQualified, false);
  assert.deepEqual(saved.design.objects[0].coordinates, original.design.objects[0].coordinates);
  const both = await Promise.all(['Revision A', 'Revision B'].map(name => fetch('/studio/stores', put({ ...saved, name }))));
  assert.deepEqual(both.map(response => response.status).sort(), [200, 409]);
  const loaded = await (await fetch('/studio/stores?storeId=measured-room')).json();
  assert.equal(loaded.revision, 2);
  assert.match(loaded.name, /^Revision [AB]$/u);
  const entries = await (await fetch('/studio/stores')).json();
  assert.deepEqual(entries.map(({ id, revision }) => ({ id, revision })), [{ id: original.id, revision: 2 }]);
});

test('Studio rejects external media pointers and cross-scope coordinate contracts', async t => {
  const fetch = await api(t);
  const source = { id: 'camera-a', sourceType: 'local-file', width: 640, height: 480, fps: 15, coverageNotes: '' };
  const foreign = { id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', url: '/studio/asset?storeId=other-store' };
  const foreignMedia = await fetch('/studio/stores', put({ ...original, cameras: [{ ...source, video: foreign }] }));
  assert.equal(foreignMedia.status, 404);
  const crossedFloor = { ...original.design, objects: [{ ...original.design.objects[0],
    coordinates: [[0, 0], [4, 3], [0, 3], [4, 0]] }] };
  const ambiguous = await fetch('/studio/stores', put({ ...original, design: crossedFloor }));
  assert.equal(ambiguous.status, 422);
  const old = await fetch('/studio/stores', put({ ...original, coordinateSystem: { ...original.coordinateSystem, frame: 'dataset_world' } }));
  assert.equal(old.status, 422);
  const crossed = await fetch('/studio/stores', put({ ...original, workflow: 'site03-candidate',
    provenance: 'reconstructed', site03: { baseGeometryRevision: 'baseline' },
    coordinateSystem: { ...original.coordinateSystem, frame: 'dataset_world' }, cameras: [source] }));
  assert.equal(crossed.status, 422);
  const missing = await fetch('/studio/inference?storeId=other&cameraId=camera-a&revision=1', { method: 'POST' });
  assert.equal(missing.status, 409);
});
