import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import { createPhysicalaiDemoServer } from '../packages/replay2d/physicalai.mjs';
import { loadPhysicalaiExperiment } from '../packages/replay2d/physicalai-experiment.mjs';

const experimentEnabled = process.env.SMARTSTORE_PHYSICALAI_EXPERIMENT === '1';
const optIn = { skip: !experimentEnabled && 'requires locally approved FULL-02 and scoring artifacts' };

test('experiment mode projects sealed predictions and the approved scoring report', optIn, () => {
  const data = loadPhysicalaiExperiment();
  assert.equal(data.provenance, 'SYNTHETIC');
  assert.equal(data.evidence_class, 'MODEL_PREDICTION');
  assert.equal(data.scientific_accuracy_status, 'ANNOTATION_RELATIVE_EVALUATED');
  assert.equal(data.physical_synchronization_status, 'UNVERIFIED');
  assert.equal(data.cameras.length, 10);
  assert.ok(data.cameras.every(camera => camera.frames.length === 300 && camera.frames.at(-1).timestamp.ticks === 153088));
  const frames = data.cameras.flatMap(camera => camera.frames);
  assert.equal(frames.filter(frame => frame.observation.status === 'PROCESSED_EMPTY').length, 44);
  assert.equal(frames.reduce((count, frame) => count + frame.observation.boxes.length, 0), 19185);
  const { evaluation } = data;
  assert.equal(evaluation.eligible_frames, 2980);
  assert.equal(evaluation.excluded_frames, 20);
  assert.deepEqual(evaluation.policies.map(policy => [policy.id, policy.pooled.tp]),
    [['B_IMAGE_CLIPPED', 15448], ['A_RAW_GT_SAME_PREDICTIONS', 15447]]);
});

test('experiment HTTP routes keep the approved view separate from the fixture', optIn, async t => {
  const server = createPhysicalaiDemoServer({ experiment: true });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.match(await (await fetch(url)).text(), /data-replay-mode="experiment"/);
  assert.equal((await fetch(`${url}/fixture.json`)).status, 404);
  assert.equal((await fetch(`${url}/reports/generated/`)).status, 404);
  const response = await fetch(`${url}/experiment.json`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.cameras[0].binding.camera_id, 'camera_0361');
  assert.equal(data.cameras[9].binding.camera_id, 'camera_0370');
  assert.equal(data.evaluation.semantic_sha256, '29634bd724c2b2b334ad30f8e02fd48f6f1e3ab3f6ed85f96ae314b614f88472');
});

const playwright = process.env.SMARTSTORE_REPLAY_PLAYWRIGHT;
test('Chrome displays the separate experiment mode on desktop and mobile', {
  skip: (!experimentEnabled || !playwright) && 'requires local FULL-02 artifacts and Playwright',
}, async t => {
  const { chromium } = createRequire(import.meta.url)(playwright);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const server = createPhysicalaiDemoServer({ experiment: true });
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(url);
  await page.locator('#workspace').waitFor();
  assert.match(await page.locator('#mode-label').textContent(), /Scene041/);
  assert.equal(await page.locator('#camera option').count(), 10);
  await page.locator('#camera').selectOption('camera_0370');
  await page.locator('#seek').fill('299');
  assert.equal(await page.locator('#source-frame').textContent(), '299');
  assert.equal(await page.locator('#source-pts').textContent(), '9.966667 s');
  assert.equal(await page.locator('#overlay rect').count(), 1);
  assert.match(await page.locator('#evaluation-denominator').textContent(), /2,980 of 3,000/);
  assert.match(await page.locator('#evaluation-rows').textContent(), /camera_0370.*Primary/);
  assert.equal(await page.locator('#sync-status').textContent(), 'UNVERIFIED');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});
