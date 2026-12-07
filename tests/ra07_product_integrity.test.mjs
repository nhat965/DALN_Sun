import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRetailActionHandler } from '../packages/retailaction_product/server.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sample = '000002';
const model = 'masked_mean_pair';
const configPath = path.join(root, 'configs/retailaction/product-source-1.0.0.json');
const canonicalPin = '4ede5f07e0b299a9721483c47b1cbff0bfe2ade85a5b95a3c9eef8e120e9078c';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

async function open(reviewDirectory) {
  const server = createServer(createRetailActionHandler(root, { reviewDirectory, reviewAssetClass: 'synthetic' }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  return {
    close: () => new Promise(resolve => server.close(resolve)),
    request: (route, init) => fetch(origin + '/retailaction/' + route, init),
    post: (body, changedHeaders = {}) => fetch(origin + '/retailaction/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...changedHeaders },
      body: JSON.stringify(body),
    }),
  };
}

function query(id = sample, key = model) {
  return new URLSearchParams({ split: 'validation', sample: id, model: key });
}

async function expectJson(response, status = 200) {
  const resolved = await response;
  assert.equal(resolved.status, status, await resolved.clone().text());
  return resolved.json();
}

test('real pinned snapshot with synthetic review writes preserves provenance across restart', async () => {
  const config = JSON.parse(await readFile(configPath));
  assert.equal(config.manifest_sha256, canonicalPin);
  const dir = path.join(root, config.product_root);
  const payloadNames = ['manifest.json', 'events.json', 'overview.json', 'samples.json', 'media.json'];
  const fingerprints = async () => Promise.all(payloadNames.map(async name => hash(await readFile(path.join(dir, name)))));
  const before = await fingerprints();
  assert.equal(before[0], canonicalPin);
  const reviewDirectory = await mkdtemp(path.join(os.tmpdir(), 'ra07-integrity-'));
  let server;
  try {
    server = await open(reviewDirectory);
    const original = await expectJson(server.request('sample.json?' + query()));
    assert.equal(original.model.revision, 'ra02-rgb-grid-mlp-1.0.0-masked_mean_pair');
    const view = await expectJson(server.request('reviews.json?' + query()));
    assert.equal(view.mode, 'RESEARCH');
    assert.equal(view.asset_class, 'synthetic');
    assert.equal(view.source_channel, 'HUMAN_REVIEW');
    assert.equal(view.snapshot_sha256, canonicalPin);
    assert.equal(view.history.length, 0);
    const pending = view.items[0];
    assert.ok(pending, 'fixture sample must include an actual baseline prediction');
    assert.equal(pending.status, 'PENDING');
    assert.equal(pending.version, 0);
    const body = {
      schema_version: '1.0.0', mode: 'RESEARCH', snapshot_sha256: canonicalPin,
      sample_id: sample, model_key: model, event_id: pending.event_id, event_sha256: pending.event_sha256,
      expected_version: 0, status: 'CONFIRMED', reviewer_id: 'qa-synthetic', note: 'Synthetic isolated HTTP fixture',
    };
    const deny = async (payload, headers) => {
      const response = await server.post(payload, headers);
      assert.ok(response.status >= 400 && response.status < 500, await response.text());
    };
    await deny({ ...body, mode: 'SIMULATION' });
    await deny({ ...body, mode: 'RETAIL_PILOT' });
    await deny({ ...body, snapshot_sha256: '0'.repeat(64) });
    await deny({ ...body, event_sha256: '0'.repeat(64) });
    await deny({ ...body, event_id: original.annotation.events[0].event_id });
    await deny(body, { Origin: 'http://127.0.0.1:1' });
    for (const mode of ['SIMULATION', 'RETAIL_PILOT']) {
      await expectJson(server.request('reviews.json?' + query() + '&mode=' + mode), 400);
      await expectJson(server.request('review-summary.json?' + query() + '&mode=' + mode), 400);
    }
    const clean = await expectJson(server.request('reviews.json?' + query()));
    assert.equal(clean.history.length, 0);
    const writes = await Promise.all([server.post(body), server.post(body)]);
    assert.deepEqual(writes.map(response => response.status === 409 ? 'conflict' :
      response.ok ? 'committed' : String(response.status)).sort(), ['committed', 'conflict']);
    await server.close();
    server = await open(reviewDirectory);
    const persisted = await expectJson(server.request('reviews.json?' + query()));
    assert.equal(persisted.history.length, 1);
    assert.equal(persisted.history[0].asset_class, 'synthetic');
    assert.equal(persisted.items[0].status, 'CONFIRMED');
    const scope = await expectJson(server.request('reviews.json?' + query(sample, 'candidate_ra05')));
    assert.deepEqual(scope.history, []);
    const otherSample = await expectJson(server.request('reviews.json?' + query('000003')));
    assert.deepEqual(otherSample.history, []);
    const summary = await expectJson(server.request('review-summary.json?' + query()));
    assert.equal(summary.ai_event_count, original.prediction.events.length);
    assert.equal(summary.reviewed_event_count, 1);
    assert.equal(summary.status_counts.CONFIRMED, 1);
    const after = await expectJson(server.request('sample.json?' + query()));
    assert.deepEqual(after.annotation, original.annotation);
    assert.deepEqual(after.prediction, original.prediction);
    assert.deepEqual(await fingerprints(), before);

    const journalName = (await readdir(reviewDirectory)).find(name => name.endsWith('.jsonl'));
    assert.ok(journalName);
    const journal = path.join(reviewDirectory, journalName);
    const raw = await readFile(journal, 'utf8');
    const altered = raw.replace('"status":"CONFIRMED"', '"status":"REJECTED"');
    assert.notEqual(altered, raw);
    await writeFile(journal, altered);
    const rejected = await server.request('reviews.json?' + query());
    assert.equal(rejected.status, 503, await rejected.text());
    assert.equal(await readFile(journal, 'utf8'), altered);
    await expectJson(server.request('sample.json?' + query()));
  } finally {
    if (server) await server.close();
    const temporary = path.resolve(reviewDirectory);
    assert.equal(path.dirname(temporary), path.resolve(os.tmpdir()));
    assert.match(path.basename(temporary), /^ra07-integrity-/u);
    await rm(temporary, { recursive: true, force: true });
  }
});
