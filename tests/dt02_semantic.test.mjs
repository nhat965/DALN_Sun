
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRetailProductServer } from '../packages/retail_dashboard/server.mjs';
import { analyzeDT02, validateDT02Objects } from '../packages/spatial_foundation/dt02_analysis.mjs';

const polygon = [[0,0],[2,0],[2,2],[0,2]];
const geometry = { geometryRevision: 'fixture', objects: [{ id:'aisle', type:'walkable_region', label:'Aisle',
  coordinates:polygon, heightMetres:null, analysisQualified:true, geometryStatus:'RECONSTRUCTED' }],
displayZones: [{ id:'exploratory', objectId:'aisle', label:'Proximity test', coordinates:polygon,
  analysisQualified:false, geometryStatus:'APPROXIMATE' }] };
const observed = x => ({ localId:'CAM:sensor0:local-1', floorPoint:[x,1,0] });

test('DT-02 preserves unknown frames and separates exploratory activity from qualified engagement', () => {
  const events = new Map([[1,observed(-0.25)], [2,observed(0.25)], [3,observed(0.5)],
    [4,observed(-0.25)], [6,observed(0.5)], [7,observed(0.75)]]);
  const frames = Array.from({ length:500 }, (_, index) => ({
    index, processed: index !== 5, boxes: events.has(index) ? [events.get(index)] : [],
  }));
  const analysis = analyzeDT02({ cameraId:'CAM', frames }, geometry);
  assert.equal(analysis.occupancy.series[5].count, null);
  assert.equal(analysis.quality.eligiblePairs, 4);
  assert.equal(analysis.heat.seconds, 4 / 15);
  assert.deepEqual(analysis.engagement.qualified, []);
  const [display] = analysis.engagement.exploratory;
  assert.deepEqual([display.approaches, display.passes, display.stops, display.dwellFragments], [1, 1, 0, 2]);
  assert.equal(display.observedSeconds, 2 / 15);
  assert.throws(() => validateDT02Objects([{ ...geometry.objects[0], geometryStatus:'APPROXIMATE' }]),
    /DT02_UNQUALIFIED_ANALYSIS/);
});

const bundle = process.env.SMARTSTORE_DT02_TEST_BUNDLE;
test('DT-02 real bundle, projection, range and persistent candidate revisions', { skip: !bundle }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'smartstore-dt02-'));
  t.after(() => rm(root, { recursive:true, force:true }));
  const start = async () => {
    const server = createRetailProductServer(root, { dt02: { bundle, candidates: root, python: process.env.SMARTSTORE_PYTHON } });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return server;
  };
  let server = await start();
  const request = (route, settings) => fetch('http://127.0.0.1:' + server.address().port + route, settings);
  const stop = () => new Promise(resolve => server.close(resolve));
  const submit = (method, value) => ({ method, headers:{ 'Content-Type':'application/json' },body:JSON.stringify(value) });
  try {
    const overview = await (await request('/twin/dt02.json')).json();
    assert.equal(overview.status, 'AVAILABLE');
    assert.equal(overview.cameras.length, 6);
    assert.equal(overview.physicalSynchronization, 'UNVERIFIED');
    const affected = overview.cameras.find(camera => camera.id === 'C0001053_v5');
    const { replay, analysis } = await (await request(affected.replayUrl)).json();
    assert.deepEqual([replay.frames[0].processed, replay.frames[0].boxes.length, analysis.occupancy.series[0].count], [false,0,null]);
    const range = await request(affected.videoUrl, { headers:{Range:'bytes=0-15'} });
    assert.equal(range.status, 206);
    assert.equal((await range.arrayBuffer()).byteLength, 16);
    const annotated = await request('/twin/dt02-ground.json',
      submit('POST', { cameraId:'C0001056_v2', sourceFrame:45, pixel:[244,327], plane:'z=0' }));
    const point = await annotated.json();
    assert.equal(annotated.status, 200, JSON.stringify(point));
    assert.equal(point.world[2], 0);
    assert.equal(point.pts, 46080);
    assert.ok(Math.hypot(point.pixel[0]-244, point.pixel[1]-327) < 1e-6);
    assert.equal((await request('/twin/dt02-ground.json', submit('POST',
      { cameraId:affected.id, sourceFrame:0, pixel:[244,327], plane:'z=0' }))).status, 400);
    const editor = '/twin/dt02-candidate.json';
    const pristine = await (await request(editor)).json();
    const modified = structuredClone(pristine.objects);
    const table = modified.find(object => object.id === 'D01');
    table.heightMetres = 1.05;
    const result = await request(editor, submit('PUT', { revision:pristine.revision, objects:modified }));
    assert.equal(result.status, 200);
    const saved = await result.json();
    assert.equal(saved.revision, 1);
    const candidateTable = saved.objects.find(object => object.id === table.id);
    assert.deepEqual([candidateTable.heightMetres,candidateTable.analysisQualified,candidateTable.geometryStatus],
      [1.05,false,'MANUALLY_ANNOTATED']);
    assert.equal((await request(editor, submit('PUT', { revision:0, objects:modified }))).status, 409);
    assert.deepEqual((await (await request('/twin/dt02.json')).json()).geometry, overview.geometry);
    await stop();
    server = await start();
    assert.deepEqual(await (await request(editor)).json(), saved);
  } finally {
    if (server.listening) await stop();
  }
});
