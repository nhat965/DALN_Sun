// Only the SQLite source reader can issue a dated intraday balance or a missing-row claim.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { checkInventory as check } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from './inventory_reader.mjs';

const bytes = relative => readFileSync(new URL(relative, import.meta.url));
const hash = data => createHash('sha256').update(data).digest('hex');
const digest = relative => hash(bytes(relative));
const manifest = '6a4ba9562c4cf0410cc994c070f5f98140676640ed0abed3a032c2c6834440bc';
const transferManifest = '54fda055cb30043f1fdef1ab95015e05c6981b041b1a91ef7607d7bffd6a8b8a';
const transferProtocol = '51f56dca7e5ae35c086b26183e2c800ca0a1d6c7c422ceac15992c5fe99056aa';
const readers = new WeakMap();
const issued = new WeakSet(), queries = new WeakSet(), forecasts = new WeakSet();
export const isIntradayBalance = r => issued.has(r);
export const isIntradaySelection = r => queries.has(r);
export const isIntradayScore = r => forecasts.has(r);
export const intradayDates = Object.freeze(['2020-03-23', '2020-03-28']);
export const transferDates = Object.freeze(['2020-03-30', '2020-04-04', '2020-04-06', '2020-04-11', '2020-04-20', '2020-04-25']);
export const intradayItems = Object.freeze(['MASK-A', 'MASK-C']);
export const intradayName = 'tw-nhi';
const equal = (a, b) => evidenceChecksum(a) === evidenceChecksum(b);
const invalid = value => check(value, 'INVALID_INDEX');
const positionFor = dates => (date, step) => {
  check(dates.includes(date) && Number.isInteger(step) && step >= 0 && step <= 60, 'DATE_OUT_OF_RANGE');
  return dates.indexOf(date)*61+step;
};

function source() {
  const data = bytes('../../configs/research/inventory-nhi-v1.json');
  invalid(hash(data) === manifest);
  const src = freezeEvidence(JSON.parse(data));
  const protocol = digest('../../configs/research/inventory-nhi-study-v1.json');
  invalid(src.protocol === protocol && src.files.length === 83 && src.publications.length === 122 &&
    src.id === intradayName && src.configuration.freshSeconds === 300);
  const contract = { schema: src.schema, dataset: src.id, revision: src.revision, manifest, protocol,
    adapter: digest('inventory_nhi.py'), transformation: digest('../dataset_validation/inventory_intraday.py'),
    configuration: src.configuration };
  const frames = new Map(src.files.map(f => [f.frame, f]));
  const records = src.publications.map((pub, i) => {
    const f = frames.get(pub.frame);
    invalid(f && pub.frame <= i && f.instant <= pub.published && src.publications[pub.frame].commit === f.commit &&
      f.instant.startsWith(intradayDates[Math.floor(i/61)]) && (!i || pub.published > src.publications[i-1].published));
    return Object.freeze({ ...pub, file: f, instant: f.instant, step: i%61, fresh: pub.frame === i });
  });
  return { contract, records, src, dates: intradayDates };
}

function transferSource(date) {
  const data = bytes('../../configs/research/inventory-nhi-transfer-v1.json');
  const registration = bytes('../../configs/research/inventory-nhi-transfer-protocol-v1.json');
  invalid(hash(data) === transferManifest && hash(registration) === transferProtocol);
  const src = freezeEvidence(JSON.parse(data));
  const plan = JSON.parse(registration);
  const registered = plan.dates.find(row => row.date === date);
  invalid(registered && transferDates.includes(date) && src.protocol === transferProtocol &&
    src.id === intradayName && src.revision === plan.revision && src.configuration.freshSeconds === 300 &&
    src.attribution === plan.attribution && equal(Object.keys(src.days), transferDates));
  const { files, publications } = src.days[date];
  invalid(publications.length === 61 &&
    hash(publications.map(r => r.commit+'@'+r.published+'\n').join('')) === registered.chain);
  const contract = { schema: src.schema, dataset: src.id, revision: src.revision, date,
    manifest: transferManifest, protocol: src.protocol, adapter: digest('inventory_nhi.py'),
    transformation: digest('../dataset_validation/inventory_intraday.py'), transfer: digest('inventory_nhi_transfer.py'),
    configuration: src.configuration };
  const frames = new Map(files.map(f => [f.frame,Object.freeze({ ...f,
    name: date+'/'+String(f.frame).padStart(2,'0')+'.csv', commit: publications[f.frame].commit })]));
  const records = publications.map((pub,step) => {
    const file = frames.get(pub.frame);
    invalid(file && pub.frame <= step && publications[pub.frame].frame === pub.frame &&
      file.instant.startsWith(date) && file.instant <= pub.published && pub.published.startsWith(date) &&
      (!step || pub.published > publications[step-1].published));
    return Object.freeze({ ...pub, file, instant: file.instant, step, fresh: pub.frame === step });
  });
  return { contract, records, src, dates: Object.freeze([date]), frozenModel: plan.model.sha256 };
}

const itemBalance = (row, sku) => sku === 'MASK-A' ? row.regular : row.small;
const validStock = n => Number.isSafeInteger(n) && n >= 0 && n < 10_000_000;
function observation(row, frame, scope) {
  const { storeId, productId } = scope;
  invalid(row.store === storeId && frame.frame === row.frame && Number.isSafeInteger(row.line) &&
    row.line > 0 && row.line <= frame.file.rows && validStock(row.regular) && validStock(row.small));
  const signal = Object.freeze({ scope, quantity: itemBalance(row, productId), line: row.line,
    instant: frame.instant, published: frame.published, file: frame.file });
  issued.add(signal);
  return signal;
}

export function openIntraday(root, day = intradayDates[0]) {
  check(intradayDates.includes(day) || transferDates.includes(day), 'DATE_OUT_OF_RANGE');
  const transfer = transferDates.includes(day);
  const { contract, records, src, dates, frozenModel } = transfer ? transferSource(day) : source();
  const folder = transfer ? join(root, 'nhi-'+day, 'study') : root;
  const position = positionFor(dates);
  const reader = openInventoryArtifact(folder, src.id, meta => equal(meta.contract, contract), db => {
    const current = db.prepare('SELECT * FROM observations WHERE frame=? AND store=?');
    const catalogue = db.prepare('SELECT c.store,c.first,o.regular,o.small FROM roster c LEFT JOIN observations o ' +
      'ON o.store=c.store AND o.frame=? WHERE c.day=? AND c.first<=? AND instr(c.store,?)>0 ORDER BY c.store LIMIT 9001');
    function list({ date, step, sku, page, q, filter }) {
      check(intradayItems.includes(sku), 'PRODUCT_NOT_FOUND');
      const index = position(date, step), pub = records[index];
      const rows = catalogue.all(pub.frame, date, index, q);
      invalid(rows.length <= 9000);
      const counts = { zero: 0, positive: 0, missing: 0 };
      const results = [];
      for (const row of rows) {
        const remaining = itemBalance(row, sku);
        invalid(/^TW-[A-F0-9]{14}$/.test(row.store) && row.first <= index && (remaining === null || validStock(remaining)));
        const group = remaining === null ? 'missing' : remaining ? 'positive' : 'zero';
        counts[group]++;
        if (filter === 'all' || group === filter) results.push({ store: row.store, remaining });
      }
      const size = 12;
      return { date, step, sku, filter, q, page, size, counts, total: results.length, asOf: pub.published,
        instant: pub.instant, fresh: pub.fresh, items: results.slice((page-1)*size, page*size) };
    }
    function select({ date, step, sku, store }) {
      const i = position(date, step), start = i-step, pub = records[i];
      check(intradayItems.includes(sku), 'PRODUCT_NOT_FOUND');
      const scope = Object.freeze({ datasetId: src.id, sourceRevision: src.revision, storeId: store, productId: sku,
        channelId: 'NHI', locationId: 'FACILITY', categoryId: 'MASK', timePrecision: 'SECOND',
        namespace: [src.id, src.revision, store, sku, 'NHI'].join(':') });
      // At most 61 primary-key reads. A frame range would scan every other
      // facility between the two cutoffs, including rows outside the selection.
      const prefix = records.slice(start, i+1);
      const visible = prefix.filter(e => e.fresh).map(e => current.get(e.frame, store)).filter(Boolean);
      check(visible.length > 0, 'STORE_NOT_FOUND');
      const observations = new Map(visible.map(r => [r.frame, observation(r, records[r.frame], scope)]));
      const timeline = prefix.map(e => {
        const value = observations.get(e.frame);
        return Object.freeze({ step: e.step, at: e.published, instant: e.instant, fresh: e.fresh,
          remaining: value?.quantity ?? null, line: value?.line ?? null });
      });
      const earlier = pub.frame > start ? records[pub.frame-1] : null;
      const selection = Object.freeze({ scope, date, asOf: pub.published, instant: pub.instant, step,
        previousInstant: earlier?.instant ?? null, fresh: pub.fresh, publication: pub.commit, sourceFile: pub.file,
        maxAge: src.configuration.freshSeconds, rows: Object.freeze([...observations.values()]), timeline: Object.freeze(timeline) });
      queries.add(selection);
      return selection;
    }
    // A separate lookup, never called to obtain prediction inputs or normal as-of history.
    function outcome({ date, store, step, sku }) {
      check(intradayItems.includes(sku), 'PRODUCT_NOT_FOUND');
      position(date, step);
      if (step+5 > 60) return { status: 'OUTSIDE_WINDOW' };
      const frame = records[position(date, step+5)];
      const row = current.get(frame.frame, store);
      const value = row && itemBalance(row, sku);
      invalid(!row || validStock(value));
      return { status: row ? 'OBSERVED' : 'MISSING', asOf: frame.published, instant: frame.instant,
        onHand: value ?? null, line: row?.line ?? null, fileSha256: frame.file.sha256 };
    }
    function watchBalance(date, step, store, sku) {
      const pub = records[position(date, step)];
      invalid(intradayItems.includes(sku) && /^TW-[A-F0-9]{14}$/.test(store));
      const row = current.get(pub.frame, store);
      const balance = row && itemBalance(row, sku);
      invalid(validStock(balance) && balance > 0);
      return balance;
    }
    return { list, select, outcome, watchBalance, dates, revision: src.revision, protocol: src.protocol, attribution: src.attribution,
      archive: src.archive, source: src.source, license: src.license, licenseUrl: src.licenseUrl };
  }, 196_608_000);
  readers.set(reader, { contract, root, folder, position, day: dates.at(-1), frozenModel });
  return reader;
}

const features = ['small', 'elapsedMinutes', 'remaining', 'change1', 'change3', 'change5',
  'drops5', 'observed5', 'zeros5', 'ageSeconds'];
export function openIntradayForecast(root, reader) {
  const partition = readers.get(reader);
  invalid(partition && partition.root === root);
  const { contract, folder, position, day, frozenModel } = partition;
  const expected = { schema: 'inventory.nhi.risk.1', source: reader.sha256, manifest: contract.manifest, protocol: reader.protocol,
    ...(frozenModel && { transfer: digest('../dataset_validation/inventory_nhi_transfer.py'), date: day }),
    builder: digest('../dataset_validation/inventory_intraday_study.py'),
    engine: digest('../dataset_validation/inventory_forecast.py'), features, seed: 2601 };
  return openInventoryArtifact(folder, 'risk-tw-nhi', meta => equal(meta.contract, expected), (db, meta) => {
    const model = meta.model;
    invalid(model.dataset === intradayName && (!frozenModel || frozenModel === model.sha256) &&
      equal(model.features, features) && model.horizon === 5 &&
      /^[0-9a-f]{64}$/.test(model.sha256) && model.cutoff === '2020-03-23T03:00:07Z');
    const score = db.prepare('SELECT risk,baseline FROM predictions WHERE step=? AND store=? AND sku=?');
    const effects = db.prepare('SELECT payload FROM explanations WHERE step=? AND store=? AND sku=?');
    // The reference is all positive origin pairs on this publication, including missing later labels.
    const ranked = db.prepare('SELECT count(*) AS total,1+sum(risk>? OR (risk=? AND (store,sku)<(?,?))) AS position ' +
      'FROM predictions WHERE step=?');
    const volume = db.prepare('SELECT count(*) AS n FROM predictions WHERE step=?');
    const top = db.prepare('SELECT store,sku,risk FROM predictions WHERE step=? ORDER BY risk DESC,store,sku LIMIT ?');
    // A prior appearance is a presentation hint only. Never suppress a slot or substitute another SKU.
    const prior = db.prepare('SELECT store,sku,step FROM explanations WHERE step BETWEEN ? AND ? ORDER BY step');
    function watch(date, step) {
      invalid(date === day);
      position(date, step);
      const { n: total } = volume.get(step);
      invalid(total > 0 && total <= 18000);
      const budget = Math.ceil(total/100);
      const last = new Map(prior.all(Math.max(0, step-5), step-1).map(v => [v.store + v.sku, v.step]));
      const items = top.all(step, budget).map(({ store, sku, risk }, idx) => {
        invalid(Number.isFinite(risk) && risk >= 0 && risk <= 1);
        const remaining = reader.watchBalance(date, step, store, sku);
        return { position: idx+1, store, sku, remaining, risk, previous: last.get(store + sku) ?? null };
      });
      invalid(items.length === budget);
      return { model: model.sha256, total, budget, items, lookback: 5, target: 'PUBLISHED_ZERO',
        status: 'EXPLORATORY', repeats: items.filter(v => v.previous !== null).length };
    }
    // One morning and one pair, by primary key. The top-one-percent set is the
    // set for which explanations were archived before any outcome was joined.
    // A post-review row is never an issued score and cannot create a decision.
    function reviewMorning(selection) {
      invalid(isIntradaySelection(selection) && selection.date === day && selection.step === 60 &&
        selection.scope.sourceRevision === reader.revision && selection.timeline.length === 61);
      const { storeId, productId } = selection.scope;
      const rows = selection.timeline.map(({ step, at, instant, fresh, remaining }, i) => {
        const item = score.get(step, storeId, productId);
        const selected = !!effects.get(step, storeId, productId);
        invalid(step === i && at > model.cutoff && (remaining > 0) === Boolean(item) && (!selected || !!item) &&
          (!item || [item.risk, item.baseline].every(p => Number.isFinite(p) && p >= 0 && p <= 1)));
        const followUp = selection.timeline[step + model.horizon];
        const result = !item ? 'NO_FORECAST' : !followUp ? 'OUTSIDE_WINDOW' :
          followUp.remaining === null ? 'MISSING' : followUp.remaining === 0 ?
            selected ? 'HIT' : 'MISSED_ZERO' : selected ? 'FALSE_ALERT' : 'POSITIVE';
        return { step, at, instant, fresh, remaining, risk: item?.risk ?? null, baseline: item?.baseline ?? null,
          selected, targetAt: followUp?.at ?? null, targetBalance: followUp?.remaining ?? null, result };
      });
      return { schema: 'inventory.nhi.session.1', horizon: model.horizon, model: model.sha256,
        target: 'PUBLISHED_ZERO', end: selection.asOf, rows };
    }
    return { source: reader.sha256, watch, reviewMorning, read(selection) {
      invalid(isIntradaySelection(selection) && selection.date === day && selection.scope.sourceRevision === reader.revision &&
        selection.timeline.at(-1).remaining > 0 && model.cutoff < selection.asOf);
      const { storeId, productId } = selection.scope;
      const item = score.get(selection.step, storeId, productId);
      invalid(item && [item.risk, item.baseline].every(x => Number.isFinite(x) && x >= 0 && x <= 1));
      const { total, position } = ranked.get(item.risk, item.risk, storeId, productId, selection.step);
      invalid(Number.isInteger(position) && position > 0 && position <= total && total <= 18000);
      const budget = Math.ceil(total/100);
      let explanation = null;
      if (position <= budget) {
        const row = effects.get(selection.step, storeId, productId);
        invalid(row && row.payload.length < 4096);
        explanation = JSON.parse(row.payload);
        invalid(explanation.unit === 'LOG_ODDS' && Number.isFinite(explanation.baseline) &&
          explanation.features.length === features.length && explanation.features.every((v,i) =>
            v.key === features[i] && (v.value === null || Number.isFinite(v.value)) && Number.isFinite(v.effect)) &&
          explanation.features[2].value === selection.timeline.at(-1).remaining);
        const logit = explanation.features.reduce((s, v) => s + v.effect, explanation.baseline);
        invalid(Math.abs(1/(1+Math.exp(-logit))-item.risk) < 1e-10);
      }
      const issued = freezeEvidence({ ...item, namespace: selection.scope.namespace, asOf: selection.asOf,
        status: 'EXPLORATORY', horizon: 5, target: 'PUBLISHED_ZERO', model: model.sha256, cutoff: model.cutoff,
        position, total, budget, explanation, production: false });
      forecasts.add(issued);
      return issued;
    } };
  }, 131_072_000);
}
