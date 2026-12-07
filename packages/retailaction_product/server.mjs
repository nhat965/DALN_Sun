import { createReviewStore, ReviewError } from './review-store.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const runWorker = promisify(execFile);
const require = createRequire(import.meta.url);
const revision = '49cb590723db921a4bd5a38adea92f6abd3f7a00';
const actions = ['take', 'put', 'touch'];
const ranks = ['rank0', 'rank1'];
const models = ['rank0', 'rank1', 'masked_mean_pair'];
const candidate = 'candidate';
const ra04Candidate = 'candidate_ra04';
const ra05Candidate = 'candidate_ra05';
const paired = 'masked_mean_pair';
const filenames = ['overview.json', 'samples.json', 'events.json', 'media.json'];
const prefix = '/retailaction/';
const samplePattern = /^[0-9]{6}$/u;
const shaPattern = /^[a-f0-9]{64}$/u;
const maxSnapshot = 16 * 1024 * 1024;
const maxMember = 32 * 1024 * 1024;
const jsonType = 'application/json; charset=utf-8';

function insist(ok, message) {
  if (!ok) throw new Error(message);
}

function exactKeys(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === names.length
    && names.every((name) => Object.hasOwn(value, name));
}

function sha(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function readFile(file, cap) {
  const first = fs.lstatSync(file);
  insist(first.isFile() && !first.isSymbolicLink() && first.nlink === 1 && first.size <= cap,
    'Invalid product file');
  const fd = fs.openSync(file, 'r');
  try {
    const opened = fs.fstatSync(fd);
    insist(opened.isFile() && opened.size === first.size, 'Product file changed on open');
    const buffer = Buffer.alloc(first.size);
    let position = 0;
    while (position < buffer.length) {
      const count = fs.readSync(fd, buffer, position, buffer.length - position, position);
      insist(count > 0, 'Truncated product file');
      position += count;
    }
    const after = fs.fstatSync(fd);
    insist(after.size === opened.size && after.mtimeMs === opened.mtimeMs, 'Product file changed during read');
    return buffer;
  } finally {
    fs.closeSync(fd);
  }
}

function directoryEntry(file) {
  const info = fs.lstatSync(file);
  insist(info.isDirectory() && !info.isSymbolicLink(), 'Linked product directory');
}

function localPath(root, reference, { missing = false } = {}) {
  insist(typeof reference === 'string' && /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/u.test(reference)
    && !reference.split('/').some((part) => part === '.' || part === '..' || part.endsWith('.')),
  'Invalid local product path');
  const pieces = reference.split('/');
  let current = root;
  for (const piece of pieces.slice(0, -1)) {
    current = path.join(current, piece);
    directoryEntry(current);
  }
  const location = path.join(current, pieces.at(-1));
  if (!missing || fs.existsSync(location)) {
    insist(!fs.lstatSync(location).isSymbolicLink(), 'Linked product configuration path');
  }
  return location;
}

function datasetScope(value) {
  return exactKeys(value, ['id', 'revision', 'split'])
    && value.id === 'RetailAction' && value.revision === revision && value.split === 'validation';
}

function summaryValid(value, size, channel) {
  if (!value || value.status !== 'AVAILABLE' || value.source_channel !== channel || value.sample_count !== size
      || !exactKeys(value.class_counts, actions) || !exactKeys(value.class_share, actions)) return false;
  const nonnegative = (number) => Number.isSafeInteger(number) && number >= 0;
  return [value.event_count, value.positive_samples, value.no_event_samples, value.multi_event_samples,
    ...Object.values(value.class_counts)].every(nonnegative)
    && value.positive_samples + value.no_event_samples === size
    && value.multi_event_samples <= value.positive_samples
    && Object.values(value.class_counts).reduce((a, b) => a + b, 0) === value.event_count
    && actions.every((action) => value.class_share[action] === (
      value.event_count ? value.class_counts[action] / value.event_count : null
    ))
    && typeof value.scope_label === 'string' && Array.isArray(value.limitations)
    && value.limitations.every((item) => typeof item === 'string');
}

function validateSnapshot(state, manifest, schema) {
  const overview = state['overview.json'];
  const samples = state['samples.json'].samples;
  const events = state['events.json'];
  const media = state['media.json'].samples;
  insist(overview.status === 'AVAILABLE' && overview.dataset.id === 'RetailAction'
    && overview.dataset.revision === revision && overview.dataset.asset_class === 'real'
    && overview.counts.validation === manifest.sample_count, 'Wrong product overview scope');
  insist(Array.isArray(samples) && samples.length === manifest.sample_count && samples.length <= 2000
    && samples.length > 0, 'Wrong product sample scope');
  const byId = new Map();
  for (const row of samples) {
    const id = row.sample_id;
    insist(exactKeys(row, ['sample_id', 'split', 'classes', 'event_count', 'views'])
      && typeof id === 'string' && samplePattern.test(id) && !byId.has(id) && row.split === 'validation'
      && Array.isArray(row.classes) && row.classes.every((item) => actions.includes(item))
      && new Set(row.classes).size === row.classes.length
      && exactKeys(row.views, ranks), 'Invalid product sample row');
    for (const view of Object.values(row.views)) {
      insist(exactKeys(view, ['frames', 'timestamp_status', 'pose_status']) && Number.isInteger(view.frames)
        && view.frames > 0 && typeof view.timestamp_status === 'string' && typeof view.pose_status === 'string',
      'Invalid product view row');
    }
    byId.set(id, row);
  }

  const Ajv = require('ajv/dist/2020').default;
  const checkEvent = new Ajv({ strict: true }).compile(schema);
  const checkRows = (records, source, ref) => {
    insist(records && typeof records === 'object' && !Array.isArray(records), 'Invalid event groups');
    for (const [id, rows] of Object.entries(records)) {
      insist(byId.has(id) && Array.isArray(rows), 'Events outside approved validation scope');
      const seen = new Set();
      for (const row of rows) {
        insist(checkEvent(row) && row.source_type === source && datasetScope(row.dataset) && row.sample_id === id
          && !seen.has(row.event_id) && row.task === 'EVENT_LOCALIZATION', 'Malformed product event');
        if (source === 'PREDICTION') {
          insist(row.model.revision === ref.revision, 'Mismatched product model revision');
        } else {
          insist(row.annotation.member_path === 'validation/' + id + '/metadata.json', 'Wrong annotation member');
        }
        seen.add(row.event_id);
      }
    }
  };
  const hasCandidate = Boolean(manifest.inputs?.ra03_candidate);
  const hasRa04 = Boolean(manifest.inputs?.ra04_candidate);
  const hasRa05 = Boolean(manifest.inputs?.ra05_candidate);
  const modelKeys = [...models, ...(hasCandidate ? [candidate] : []), ...(hasRa04 ? [ra04Candidate] : []),
    ...(hasRa05 ? [ra05Candidate] : [])];
  insist(exactKeys(events, ['annotation', 'models']) && exactKeys(events.models, modelKeys)
    && exactKeys(media, [...byId.keys()]), 'Incomplete product evidence scope');
  for (const [id, pair] of Object.entries(media)) {
    insist(byId.has(id) && exactKeys(pair, ranks), 'Unexpected media pair');
    for (const entry of Object.values(pair)) {
      insist(exactKeys(entry, ['bytes', 'sha256']) && Number.isSafeInteger(entry.bytes)
        && entry.bytes > 0 && entry.bytes <= maxMember && shaPattern.test(entry.sha256), 'Invalid media hash or size');
    }
  }
  checkRows(events.annotation, 'ANNOTATION');
  for (const [id, row] of byId) {
    const annotation = events.annotation[id] ?? [];
    const set = new Set(annotation.map((event) => event.action_class));
    insist(row.event_count === annotation.length && row.classes.length === set.size
      && row.classes.every((action) => set.has(action)), 'Sample metadata differs from annotation channel');
  }
  insist(summaryValid(overview.analytics.annotation, samples.length, 'ANNOTATION'),
    'Invalid annotation summary');
  for (const entry of Object.values(events.models)) {
    if (entry === null) continue;
    insist(exactKeys(entry, ['events', 'model', 'summary']) && entry.model.status === 'AVAILABLE'
      && typeof entry.model.revision === 'string' && typeof entry.model.name === 'string'
      && summaryValid(entry.summary, samples.length, 'PREDICTION'), 'Invalid product model');
    checkRows(entry.events, 'PREDICTION', entry.model);
  }
  if (hasCandidate) {
    const model = events.models[candidate]?.model;
    const lineage = manifest.inputs.ra03_candidate;
    const hashes = ['baseline_product_manifest_sha256', 'result_sha256', 'evaluation_sha256',
      'prediction_manifest_sha256', 'checkpoint_sha256'];
    insist(model?.qualification === 'BEST_OBSERVED_DEVELOPMENT_CANDIDATE'
      && lineage.qualification === model.qualification && model.split === 'validation'
      && model.sample_count === samples.length && overview.candidate?.revision === model.revision
      && hashes.every((key) => typeof lineage[key] === 'string' && shaPattern.test(lineage[key]))
      && overview.candidate?.qualification === model.qualification && overview.evaluation?.models?.candidate,
    'Invalid research candidate scope');
    insist(Object.values(events.models[candidate].events).every((rows) => rows.every(
      (row) => row.model.checkpoint_sha256 === lineage.checkpoint_sha256,
    )), 'Candidate checkpoint lineage mismatch');
  } else {
    insist(!overview.candidate, 'Candidate lacks verified manifest lineage');
  }
  if (hasRa04) {
    const model = events.models[ra04Candidate]?.model;
    const lineage = manifest.inputs.ra04_candidate;
    const hashes = ['baseline_product_manifest_sha256', 'result_sha256', 'evaluation_sha256',
      'prediction_manifest_sha256', 'checkpoint_sha256', 'selection_sha256'];
    insist(hasCandidate && model?.qualification === 'BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE'
      && lineage.qualification === model.qualification && model.split === 'validation'
      && model.sample_count === samples.length && overview.candidate_ra04?.revision === model.revision
      && hashes.every((key) => typeof lineage[key] === 'string' && shaPattern.test(lineage[key]))
      && overview.candidate_ra04?.qualification === model.qualification
      && overview.evaluation?.models?.candidate_ra04?.gate,
    'Invalid RA04 research candidate scope');
    insist(Object.values(events.models[ra04Candidate].events).every((rows) => rows.every(
      (row) => row.model.checkpoint_sha256 === lineage.checkpoint_sha256,
    )), 'RA04 candidate checkpoint lineage mismatch');
  } else {
    insist(!overview.candidate_ra04, 'RA04 candidate lacks verified manifest lineage');
  }
  if (hasRa05) {
    const model = events.models[ra05Candidate]?.model;
    const lineage = manifest.inputs.ra05_candidate;
    const detail = overview.evaluation?.models?.candidate_ra05;
    const hashes = ['baseline_product_manifest_sha256', 'result_sha256', 'evaluation_sha256',
      'prediction_manifest_sha256', 'checkpoint_sha256', 'selection_sha256', 'threshold_receipt_sha256'];
    insist(hasCandidate && hasRa04 && model?.qualification === 'BEST_OBSERVED_TRAIN_DEVELOPMENT_CANDIDATE'
      && lineage.qualification === model.qualification && model.split === 'validation'
      && model.sample_count === samples.length && overview.candidate_ra05?.revision === model.revision
      && overview.candidate_ra05?.qualification === model.qualification
      && model.prediction_review_state === 'UNREVIEWED'
      && hashes.every((key) => typeof lineage[key] === 'string' && shaPattern.test(lineage[key]))
      && detail?.gate && detail.count_error?.samples === samples.length
      && Number.isFinite(detail.count_error.mae) && Number.isFinite(detail.count_error.bias)
      && detail.count_error.mae >= Math.abs(detail.count_error.bias),
    'Invalid RA05 research candidate scope');
    insist(Object.values(events.models[ra05Candidate].events).every((rows) => rows.every(
      (row) => row.model.checkpoint_sha256 === lineage.checkpoint_sha256,
    )), 'RA05 candidate checkpoint lineage mismatch');
  } else {
    insist(!overview.candidate_ra05, 'RA05 candidate lacks verified manifest lineage');
  }
  if (events.models[paired] !== null) {
    insist(overview.analytics.prediction.status === 'AVAILABLE'
      && overview.model.revision === events.models[paired].model.revision,
    'Incompatible overview model');
  }
  return { overview, samples, events, media, byId };
}

function loadSnapshot(root, config) {
  insist(config.schema_version === '1.0.0' && shaPattern.test(config.manifest_sha256), 'Missing product pin');
  const exportPath = localPath(root, config.product_root);
  directoryEntry(exportPath);
  const manifestBytes = readFile(path.join(exportPath, 'manifest.json'), 65536);
  insist(sha(manifestBytes) === config.manifest_sha256, 'Product manifest digest mismatch');
  const manifest = JSON.parse(manifestBytes);
  insist(manifest.schema_version === '1.0.0' && manifest.asset_class === 'real'
    && datasetScope(manifest.dataset) && exactKeys(manifest.assets, filenames), 'Incompatible product manifest');
  const files = fs.readdirSync(exportPath).sort();
  insist(files.join(' ') === [...filenames, 'manifest.json'].sort().join(' '), 'Unlisted product files');
  const state = {};
  let size = 0;
  for (const filename of filenames) {
    const entry = manifest.assets[filename];
    insist(exactKeys(entry, ['bytes', 'sha256']) && Number.isSafeInteger(entry.bytes)
      && entry.bytes > 0 && shaPattern.test(entry.sha256), 'Invalid product asset descriptor');
    size += entry.bytes;
    insist(size <= maxSnapshot, 'Product snapshot exceeds byte budget');
    const bytes = readFile(path.join(exportPath, filename), entry.bytes);
    insist(bytes.length === entry.bytes && sha(bytes) === entry.sha256, 'Product asset integrity failure');
    state[filename] = JSON.parse(bytes);
  }
  const schema = JSON.parse(readFile(localPath(root, 'schemas/retail-event-1.0.0.schema.json'), 65536));
  return validateSnapshot(state, manifest, schema);
}

function sampleSummary(events, source, id, limitations) {
  const counts = Object.fromEntries(actions.map((action) => [action, events.filter(
    (row) => row.action_class === action,
  ).length]));
  const scores = source === 'PREDICTION' ? events.map((row) => row.confidence) : [];
  return {
    status: 'AVAILABLE', source_channel: source, sample_count: 1, event_count: events.length,
    class_counts: counts, positive_samples: Number(events.length > 0),
    no_event_samples: Number(events.length === 0), multi_event_samples: Number(events.length > 1),
    class_share: Object.fromEntries(actions.map((action) => [action, events.length ? counts[action] / events.length : null])),
    confidence: scores.length ? {
      count: scores.length, min: Math.min(...scores), max: Math.max(...scores),
      mean: scores.reduce((a, b) => a + b, 0) / scores.length,
    } : null,
    scope_label: 'RetailAction validation / ' + id, limitations,
  };
}

function json(response, status, payload) {
  response.writeHead(status, { 'Content-Type': jsonType }).end(JSON.stringify(payload));
}

function parseQuery(query, names) {
  if (query === undefined || query === '') return null;
  const fields = {};
  for (const item of query.split('&')) {
    const match = /^([a-z]+)=([a-z0-9_]+)$/u.exec(item);
    if (!match || !names.includes(match[1]) || Object.hasOwn(fields, match[1])) return null;
    fields[match[1]] = match[2];
  }
  return fields;
}

function range(header, length) {
  if (header === undefined) return { start: 0, end: length - 1, status: 200 };
  const match = /^bytes=([0-9]{0,12})-([0-9]{0,12})$/u.exec(header);
  if (!match || !(match[1] || match[2])) return null;
  if (!match[1]) {
    const suffix = Number(match[2]);
    return suffix ? { start: Math.max(0, length - suffix), end: length - 1, status: 206 } : null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), length - 1) : length - 1;
  return start < length && start <= end ? { start, end, status: 206 } : null;
}

function cacheMedia(root, config, state, options) {
  const promises = new Map();
  let queue = Promise.resolve();
  const media = config.media;
  if (!media) return async () => { throw new Error('Media unavailable'); };
  insist(exactKeys(media, ['data_root', 'index', 'archive_manifest', 'evidence_index', 'cache_root'])
    && path.isAbsolute(media.data_root)
    && media.cache_root.startsWith('reports/generated/'), 'Invalid product media configuration');
  const cache = localPath(root, media.cache_root, { missing: true });
  const worker = localPath(root, 'scripts/retailaction_product_media.py');
  const args = [
    '-B', worker, '--data-root', media.data_root, '--index', localPath(root, media.index),
    '--archive-manifest', localPath(root, media.archive_manifest),
    '--evidence-index', localPath(root, media.evidence_index), '--cache-root', cache,
  ];
  const python = process.env.SMARTSTORE_PYTHON ?? path.join(root, '.tools', 'python-embed', 'python.exe');
  const extract = options.extract ?? ((id, pair) => runWorker(python, [
    ...args, '--sample', id, '--sha-rank0', pair.rank0.sha256, '--sha-rank1', pair.rank1.sha256,
  ], { cwd: root, timeout: 30000, windowsHide: true, maxBuffer: 65536 }));
  function ensurePair(id) {
    if (!promises.has(id)) {
      insist(promises.size < 8, 'Media queue is busy');
      const task = queue.then(() => extract(id, state.media[id]));
      queue = task.catch(() => {});
      promises.set(id, task);
      task.then(() => promises.delete(id), () => promises.delete(id));
    }
    return promises.get(id);
  }
  function readCache(id, rank) {
    directoryEntry(cache);
    const directory = path.join(cache, id);
    directoryEntry(directory);
    insist(fs.readdirSync(directory).sort().join(' ') === 'rank0_video.mp4 rank1_video.mp4',
      'Unexpected media-cache inventory');
    const expected = state.media[id][rank];
    const bytes = readFile(path.join(directory, rank + '_video.mp4'), expected.bytes);
    insist(bytes.length === expected.bytes && sha(bytes) === expected.sha256, 'Media cache checksum mismatch');
    return bytes;
  }
  return async (id, rank) => {
    try {
      return readCache(id, rank);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await ensurePair(id);
    return readCache(id, rank);
  };
}

function secure(request, response) {
  const { host, origin, 'sec-fetch-site': site } = request.headers;
  const allowed = ['127.0.0.1:', 'localhost:'].map((name) => name + request.socket.localPort);
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  if (request.socket.remoteAddress !== '127.0.0.1' || !allowed.includes(host) || site === 'cross-site'
      || (origin !== undefined && origin !== 'http://' + host)) {
    response.writeHead(403).end();
    return false;
  }
  return true;
}

export function createRetailActionHandler(root, options = {}) {
  let available;
  let productConfig;
  let reviewStore;
  let getVideo = async () => { throw new Error('Media unavailable'); };
  try {
    const config = options.config ?? JSON.parse(readFile(localPath(
      root, 'configs/retailaction/product-source-1.0.0.json',
    ), 65536));
    productConfig = config;
    available = loadSnapshot(root, config);
    try {
      getVideo = cacheMedia(root, config, available, options);
    } catch {
      // The verified snapshot remains readable if the configured archive is unavailable.
    }
  } catch {
    available = null;
  }

  return (request, response) => {
    const target = request.url ?? '';
    const mark = target.indexOf('?');
    const route = mark < 0 ? target : target.slice(0, mark);
    if (!route.startsWith(prefix)) return false;
    if (!secure(request, response)) return true;
    const query = mark < 0 ? undefined : target.slice(mark + 1);
    const mediaRoute = /^\/retailaction\/media\/validation\/([0-9]{6})\/(rank[01])_video\.mp4$/u.exec(route);
    const reviewRoute = route === prefix + 'reviews';
    const reviewRead = [prefix + 'reviews.json', prefix + 'review-summary.json'].includes(route);
    if (reviewRoute || reviewRead) {
      const fail = error => json(response, error instanceof ReviewError ? error.status : 503,
        {status:error instanceof ReviewError ? error.code : 'REVIEW_STORE_UNAVAILABLE'});
      if (!available) { json(response,503,{status:'NOT_AVAILABLE'}); return true; }
      if ((reviewRoute && request.method !== 'POST') || (reviewRead && request.method !== 'GET')) {
        response.writeHead(405,{Allow:reviewRoute?'POST':'GET'}).end(); return true;
      }
      const store = () => reviewStore ??= createReviewStore({
        directory:options.reviewDirectory ?? path.join(root,'reports/generated/ra-07-product-oriented/human-review-store'),
        snapshot:productConfig.manifest_sha256,
        assetClass:options.reviewAssetClass ?? 'real',
        resolvePrediction:(sample,model,eventId) => [...models,candidate,ra04Candidate,ra05Candidate].includes(model)
          && available.byId.has(sample) ? available.events.models[model]?.events[sample]?.find(e=>e.event_id===eventId) : null,
      });
      if (reviewRead) {
        const fields = parseQuery(query,['split','sample','model']);
        const model = fields?.model ?? paired;
        if (fields?.split !== 'validation' || ![...models,candidate,ra04Candidate,ra05Candidate].includes(model)
          || (fields.sample !== undefined && !available.byId.has(fields.sample))
          || (route.endsWith('reviews.json') && fields.sample === undefined)) {
          json(response,400,{status:'INVALID_SCOPE'}); return true;
        }
        if (!available.events.models[model]) { json(response,503,{status:'MODEL_NOT_AVAILABLE'}); return true; }
        const eventGroups = available.events.models[model].events;
        const events = fields.sample ? eventGroups[fields.sample] ?? [] : Object.values(eventGroups).flat();
        try { json(response,200,route.endsWith('reviews.json')
          ? store().view(fields.sample,model,events) : store().summary(fields.sample,model,events)); }
        catch(error) { fail(error); }
      } else {
        if (query !== undefined || request.headers.origin !== 'http://' + request.headers.host
          || !/^application\/json(?:\s*;\s*charset=utf-8)?$/iu.test(request.headers['content-type'] ?? '')) {
          json(response,403,{status:'REVIEW_REQUEST_REJECTED'}); return true;
        }
        let size=0, chunks=[], rejected=false;
        request.on('data', chunk => {
          size+=chunk.length;
          if (size>8192) { if(!rejected)json(response,413,{status:'REVIEW_BODY_TOO_LARGE'}); rejected=true; chunks=[]; }
          else if(!rejected)chunks.push(chunk);
        });
        request.on('end', () => {
          if(rejected)return;
          let body;
          try { body=JSON.parse(Buffer.concat(chunks).toString('utf8')); }
          catch { json(response,400,{status:'INVALID_REVIEW'}); return; }
          try { json(response,201,store().append(body)); }
          catch(error) { fail(error); }
        });
      }
      return true;
    }
    if (request.method !== 'GET' && !(mediaRoute && request.method === 'HEAD')) {
      response.writeHead(405, { Allow: mediaRoute ? 'GET, HEAD' : 'GET' }).end();
      return true;
    }
    if (!available) {
      json(response, 503, { status: 'NOT_AVAILABLE' });
      return true;
    }
    if (route === prefix + 'overview.json' && query === undefined) {
      json(response, 200, available.overview);
    } else if (route === prefix + 'samples.json') {
      const fields = parseQuery(query, ['split']);
      if (fields?.split !== 'validation') json(response, 400, { status: 'INVALID_SCOPE' });
      else json(response, 200, { samples: available.samples });
    } else if (route === prefix + 'sample.json') {
      const fields = parseQuery(query, ['split', 'sample', 'model']);
      const mode = fields?.model ?? paired;
      if (fields?.split !== 'validation' || typeof fields.sample !== 'string'
          || !samplePattern.test(fields.sample) || ![...models, candidate, ra04Candidate, ra05Candidate].includes(mode)) {
        json(response, 400, { status: 'INVALID_SCOPE' });
      } else {
        const id = fields.sample;
        const row = available.byId.get(id);
        if (!row) json(response, 404, { status: 'NOT_AVAILABLE' });
        else {
          const annotation = available.events.annotation[id] ?? [];
          const model = available.events.models[mode];
          const prediction = model?.events[id] ?? [];
          const limitations = available.overview.limitations;
          const modelMissing = { status: 'MODEL_NOT_AVAILABLE', name: 'RetailAction experiment' };
          const views = Object.fromEntries(ranks.map((rank) => [rank, {
            ...row.views[rank], video_url: prefix + 'media/validation/' + id + '/' + rank + '_video.mp4',
          }]));
          json(response, 200, {
            sample_id: id, split: 'validation', asset_class: 'real', views, limitations,
            annotation: { status: 'AVAILABLE', events: annotation },
            prediction: { status: model ? 'AVAILABLE' : 'MODEL_NOT_AVAILABLE', events: prediction },
            model: model?.model ?? modelMissing,
            analytics: {
              annotation: sampleSummary(annotation, 'ANNOTATION', id, limitations),
              ...(model ? { prediction: sampleSummary(prediction, 'PREDICTION', id, limitations) } : {}),
            },
          });
        }
      }
    } else if (mediaRoute && query === undefined && available.byId.has(mediaRoute[1])) {
      const [, id, rank] = mediaRoute;
      getVideo(id, rank).then((buffer) => {
        if (response.destroyed) return;
        const selected = range(request.headers.range, buffer.length);
        if (!selected) {
          response.writeHead(416, { 'Content-Range': 'bytes */' + buffer.length, 'Accept-Ranges': 'bytes' }).end();
          return;
        }
        const { status, start, end } = selected;
        const headers = { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
        if (status === 206) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + buffer.length;
        response.writeHead(status, headers).end(request.method === 'HEAD' ? undefined : buffer.subarray(start, end + 1));
      }).catch(() => {
        if (!response.destroyed) json(response, 503, { status: 'MEDIA_NOT_AVAILABLE' });
      });
    } else {
      json(response, 404, { status: 'NOT_AVAILABLE' });
    }
    return true;
  };
}
