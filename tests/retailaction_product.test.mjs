import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRetailActionHandler } from '../packages/retailaction_product/server.mjs';

// Synthetic in-memory wire and byte fixtures. These files are never published as product evidence.
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'retailaction-product-test-'));
const baseReal = fs.realpathSync(base);
after(() => {
  assert.equal(fs.realpathSync(base), baseReal);
  assert.match(path.basename(baseReal), /^retailaction-product-test-/u);
  assert.equal(path.dirname(baseReal), fs.realpathSync(os.tmpdir()));
  fs.rmSync(baseReal, { recursive: true });
});

const revision = '49cb590723db921a4bd5a38adea92f6abd3f7a00';
const dataset = { id: 'RetailAction', revision, split: 'validation' };
const model = { status: 'AVAILABLE', revision: 'synthetic-wire-fixture', name: 'Fixture' };
const sampleId = '000001';
const scope = '?split=validation&sample=' + sampleId;
const video = '/retailaction/media/validation/' + sampleId + '/rank0_video.mp4';
const filename = 'rank0_video.mp4';
const dummy = Buffer.from('0123456789');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const digest = { bytes: dummy.length, sha256: sha(dummy) };
const view = { frames: 9, timestamp_status: 'count_match', pose_status: 'missing' };
const event = {
  schema_version: '1.0.0', record_type: 'RETAIL_EVENT', dataset, sample_id: sampleId,
  event_id: 'annotation-0', asset_class: 'real', source_type: 'ANNOTATION', action_class: 'take',
  task: 'EVENT_LOCALIZATION', temporal: {
    state: 'AVAILABLE', start: 0, end: 1, unit: 'normalized_raw',
    convention: 'RA02_INTERNAL_HALF_OPEN', source_semantics: 'UNRESOLVED_FRAME_VS_DURATION',
  },
  coordinate_convention: 'normalized_image_xy_xright_ydown', confidence: null, model: null,
  contacts: {
    rank0: { state: 'AVAILABLE', x: 0.5, y: 0.5 }, rank1: { state: 'MISSING', x: null, y: null },
  },
  annotation: {
    metadata_sha256: '0'.repeat(64), archive_sha256: '1'.repeat(64), member_path: 'validation/000001/metadata.json',
  },
};

function summary(channel, eventCount) {
  return {
    status: 'AVAILABLE', source_channel: channel, sample_count: 1,
    event_count: eventCount, class_counts: { take: eventCount, put: 0, touch: 0 },
    positive_samples: eventCount, no_event_samples: 1 - eventCount, multi_event_samples: 0,
    class_share: { take: eventCount || null, put: eventCount ? 0 : null, touch: eventCount ? 0 : null },
    confidence: null, scope_label: 'Synthetic fixture', limitations: ['Synthetic fixture'],
  };
}

function fixture(name, { mutate, extract } = {}) {
  const root = fs.mkdtempSync(path.join(baseReal, name + '-'));
  const product = path.join(root, 'reports/generated/product');
  const cache = path.join(root, 'reports/generated/product-media');
  fs.mkdirSync(product, { recursive: true });
  fs.mkdirSync(path.join(root, 'schemas'));
  fs.mkdirSync(path.join(root, 'scripts'));
  fs.copyFileSync(new URL('../schemas/retail-event-1.0.0.schema.json', import.meta.url),
    path.join(root, 'schemas/retail-event-1.0.0.schema.json'));
  fs.writeFileSync(path.join(root, 'scripts/retailaction_product_media.py'), '# Test runner is injected.\n');
  for (const name of ['index.sqlite3', 'archive.json', 'index.jsonl']) fs.writeFileSync(path.join(root, name), '');
  const proposal = { model, summary: summary('PREDICTION', 0), events: {} };
  const state = {
    'overview.json': {
      status: 'AVAILABLE', dataset: { id: 'RetailAction', revision, asset_class: 'real' },
      counts: { train: 0, validation: 1, test: 0, videos: 2, events: 1, classes: { take: 1, put: 0, touch: 0 } },
      quality: { null_timestamp_views: 0, frame_timestamp_mismatch_views: 0, over32_frame_views: 0 },
      limitations: ['Synthetic fixture'], model,
      analytics: { annotation: summary('ANNOTATION', 1), prediction: summary('PREDICTION', 0) },
    },
    'samples.json': {
      samples: [{ sample_id: sampleId, split: 'validation', classes: ['take'], event_count: 1,
        views: { rank0: view, rank1: view } }],
    },
    'events.json': { annotation: { [sampleId]: [event] }, models: { rank0: proposal, rank1: null, masked_mean_pair: proposal } },
    'media.json': { samples: { [sampleId]: { rank0: digest, rank1: digest } } },
  };
  mutate?.(state);
  const manifest = { schema_version: '1.0.0', asset_class: 'real', dataset, sample_count: 1, assets: {} };
  for (const [filename, value] of Object.entries(state)) {
    const bytes = Buffer.from(JSON.stringify(value));
    fs.writeFileSync(path.join(product, filename), bytes);
    manifest.assets[filename] = { bytes: bytes.length, sha256: sha(bytes) };
  }
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  fs.writeFileSync(path.join(product, 'manifest.json'), manifestBytes);
  const config = {
    schema_version: '1.0.0', manifest_sha256: sha(manifestBytes), product_root: 'reports/generated/product',
    media: {
      data_root: root, index: 'index.sqlite3', archive_manifest: 'archive.json',
      evidence_index: 'index.jsonl', cache_root: 'reports/generated/product-media',
    },
  };
  const createPair = (id = sampleId) => {
    const pair = path.join(cache, id);
    fs.mkdirSync(pair, { recursive: true });
    fs.writeFileSync(path.join(pair, filename), dummy);
    fs.writeFileSync(path.join(pair, 'rank1_video.mp4'), dummy);
  };
  const options = { config, extract: async (id) => extract ? extract(id, createPair) : createPair(id) };
  return { root, product, cache, options, createPair };
}

async function serve(t, item, callback) {
  const handler = createRetailActionHandler(item.root, item.options);
  const server = http.createServer((req, res) => {
    if (!handler(req, res)) res.writeHead(200).end('legacy');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const request = (url, options = {}) => new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: server.address().port, path: url, ...options,
    }, (res) => {
      const chunks = [];
      res.on('data', (data) => chunks.push(data));
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString(),
      }));
    });
    req.on('error', reject);
    req.end();
  });
  return callback(request);
}

test('available JSON channels and existing routes are independent', async (t) => {
  await serve(t, fixture('json'), async (get) => {
    assert.equal((await get('/app/')).text, 'legacy');
    const overview = await get('/retailaction/overview.json');
    assert.equal(overview.status, 200);
    assert.equal(JSON.parse(overview.text).counts.validation, 1);
    const list = await get('/retailaction/samples.json?split=validation');
    assert.equal(JSON.parse(list.text).samples[0].sample_id, sampleId);
    const sample = JSON.parse((await get('/retailaction/sample.json' + scope)).text);
    assert.deepEqual(sample.annotation.events, [event]);
    assert.deepEqual(sample.prediction, { status: 'AVAILABLE', events: [] });
    assert.equal(sample.analytics.prediction.no_event_samples, 1);
    assert.equal(sample.views.rank0.video_url, video);
    const missing = JSON.parse((await get('/retailaction/sample.json' + scope + '&model=rank1')).text);
    assert.deepEqual(missing.prediction, { status: 'MODEL_NOT_AVAILABLE', events: [] });
    assert.deepEqual(missing.annotation.events, [event]);
    assert.equal(missing.analytics.prediction, undefined);
  });
});

test('request method, origin, query, model, split and traversal are rejected', async (t) => {
  await serve(t, fixture('request'), async (get) => {
    const overview = '/retailaction/overview.json';
    assert.equal((await get(overview, { method: 'POST' })).status, 405);
    assert.equal((await get(overview, { headers: { Host: 'bad.invalid' } })).status, 403);
    assert.equal((await get(overview, { headers: { Origin: 'https://bad.invalid' } })).status, 403);
    assert.equal((await get(overview, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    for (const query of [scope + '&x=abc', scope + '&sample=000000', scope + '&model=missing',
      '?split=test&sample=000001', '?split=validation&sample=%2e%2e', '?sample=000001', '']) {
      assert.equal((await get('/retailaction/sample.json' + query)).status, 400, query);
    }
    assert.equal((await get('/retailaction/sample.json?split=validation&sample=999999')).status, 404);
    assert.equal((await get(video + '?path=other')).status, 404);
    assert.equal((await get('/retailaction/media/validation/../validation/000001/rank0_video.mp4')).status, 404);
    assert.equal((await get('/retailaction/media/validation/999999/rank0_video.mp4')).status, 404);
  });
});

test('media range and HEAD validate bytes; overlapping requests materialize once', async (t) => {
  let materializations = 0;
  const item = fixture('media', { extract: async (id, create) => {
    materializations += 1;
    await new Promise((resolve) => setTimeout(resolve, 40));
    create(id);
  } });
  await serve(t, item, async (get) => {
    const [partial, suffix] = await Promise.all([
      get(video, { headers: { Range: 'bytes=2-5' } }),
      get(video, { headers: { Range: 'bytes=-3' } }),
    ]);
    assert.equal(materializations, 1);
    assert.equal(partial.status, 206);
    assert.equal(partial.text, '2345');
    assert.equal(partial.headers['content-range'], 'bytes 2-5/10');
    assert.equal(suffix.text, '789');
    const whole = await get(video);
    assert.equal(whole.headers['content-type'], 'video/mp4');
    assert.equal(whole.text, dummy.toString());
    const head = await get(video, { method: 'HEAD', headers: { Range: 'bytes=7-' } });
    assert.equal(head.status, 206);
    assert.equal(head.headers['content-length'], '3');
    assert.equal(head.text, '');
    for (const header of ['bytes=20-21', 'bytes=0-2,4-5', 'bytes=-0', 'items=0-1']) {
      const badRange = await get(video, { headers: { Range: header } });
      assert.equal(badRange.status, 416);
      assert.equal(badRange.headers['content-range'], 'bytes */10');
    }
    fs.writeFileSync(path.join(item.cache, sampleId, filename), 'abcdefghij');
    assert.equal((await get(video)).status, 503);
    assert.equal(materializations, 1);
  });
});

test('mismatched pin, tampered assets and unlisted assets fail closed', async (t) => {
  const entries = [fixture('pin'), fixture('tamper'), fixture('unlisted')];
  entries[0].options.config.manifest_sha256 = 'f'.repeat(64);
  fs.appendFileSync(path.join(entries[1].product, 'overview.json'), ' ');
  fs.writeFileSync(path.join(entries[2].product, 'other.bin'), 'unlisted');
  for (const item of entries) await serve(t, item, async (get) => {
    assert.equal((await get('/retailaction/overview.json')).status, 503);
    assert.equal((await get('/app/')).text, 'legacy');
  });
});

test('a matching manifest cannot authorize records from the wrong sample or evidence channel', async (t) => {
  const badScope = fixture('wrong-sample', { mutate: (state) => {
    state['events.json'].annotation[sampleId] = [{ ...event, sample_id: '000002' }];
  } });
  const badSource = fixture('wrong-channel', { mutate: (state) => {
    const proposal = state['events.json'].models.masked_mean_pair;
    proposal.events = { [sampleId]: [event] };
  } });
  for (const item of [badScope, badSource]) await serve(t, item, async (get) => {
    assert.equal((await get('/retailaction/sample.json' + scope)).status, 503);
  });
});
