import { existsSync } from 'node:fs';
import path from 'node:path';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { dates, publicRetail } from '../contracts/retail_observation.mjs';
import { allocationVersion, checkAllocation as check, policies } from './allocation.mjs';
import { allocationRoot, allocationScope, allocationTag, openAllocationIndex, protocolSha256,
  selectorSha256, study, verifyDescriptor } from './allocation_index.mjs';
import { reviewCapacity } from './allocation_capacity.mjs';
import { explainAllocation, openTrainReasons } from './allocation_explanation.mjs';
import { allocationFindings, compareStores, storeCohorts } from './allocation_findings.mjs';
import { allocationReplay, episodeViews, reviewAllocationEpisodes } from './allocation_replay.mjs';
import { changeKinds, storeChanges } from './allocation_changes.mjs';
import { reviewOrder } from './allocation_order.mjs';
import { readPublicJson } from './retail_history.mjs';

export const allocationRoutes = {
  'allocation-order': ['store', 'date', 'hour', 'product', 'view', 'protocol', 'selector'],
  'allocation-explanation': ['store', 'product', 'date', 'hour', 'protocol', 'selector'],
  'allocation-catalog': ['store', 'protocol', 'selector'],
  allocation: ['store', 'product', 'date', 'hour', 'policy', 'compare', 'view', 'page', 'size',
    'category', 'filter', 'protocol', 'position', 'selector'],
  'allocation-changes': ['store', 'date', 'policy', 'compare', 'view', 'page', 'size', 'kind', 'protocol', 'selector'],
  'allocation-episodes': ['store', 'date', 'policy', 'compare', 'view', 'page', 'size', 'filter', 'protocol', 'selector'],
  'allocation-stores': ['view', 'protocol', 'date', 'selector', 'policy', 'compare', 'cohort', 'cell', 'size', 'page'],
  'allocation-findings': ['view', 'protocol', 'store', 'date', 'selector'],
};

const forbidden = Symbol('invalid allocation query');
const validate = ok => { if (!ok) throw forbidden; };
function number(raw, max, min = 0) {
  validate(typeof raw === 'string' && /^(?:0|[1-9][0-9]{0,3})$/.test(raw) && +raw >= min && +raw <= max);
  return +raw;
}
function choice(v, allowed) { validate(allowed.includes(v)); return v; }
const reply = (status, code) => ({ status, body: { code } });
const conflict = () => reply(409, 'PUBLIC_REVISION_CHANGED');

const common = {
  schemaVersion: 'retail.allocation.v2', mode: 'RESEARCH', evidenceClass: 'PUBLIC_RESEARCH_DATA',
  evidenceStatus: 'DIAGNOSTIC', queue: 'RESEARCH_ONLY', revision: publicRetail.revision, protocolSha256,
  policyVersion: allocationVersion, selectorSha256, release: publicRetail.policy,
};

function descriptors(root) {
  const folds = new Map();
  for (const group of ['development', 'retrospective']) {
    const name = group + '-published.json';
    if (!existsSync(path.join(root, name))) continue;
    const publication = readPublicJson(root, name);
    const { publicationSha256, ...fields } = publication;
    check(evidenceChecksum(fields) === publicationSha256 &&
      publication.schemaVersion === 'retail.allocation.publication.v2' && publication.group === group &&
      publication.selectorSha256 === selectorSha256 && publication.protocolSha256 === protocolSha256 &&
      publication.folds.length === study.folds[group].length);
    for (const [i, receipt] of publication.folds.entries()) {
      const fold = study.folds[group][i];
      const meta = readPublicJson(root, allocationTag(fold) + '.json');
      verifyDescriptor(meta, fold);
      check(receipt.fold === fold && receipt.foldSha256 === meta.foldSha256 && receipt.modelSha256 === meta.modelSha256 &&
        receipt.cellsCompared === meta.pairs * 7 * 13 * 6);
      folds.set(fold, { meta, publication });
    }
  }
  check(folds.size > 0);
  return folds;
}

// The command-line stream must honor the same publication gate as the UI.
// Only the research pipeline itself may open a not-yet-published train index.
export function openPublishedAllocation(root, fold) {
  const published = descriptors(root).get(fold);
  check(published);
  const index = openAllocationIndex(root, fold);
  if (index.meta.foldSha256 !== published.meta.foldSha256) { index.close(); check(false); }
  return index;
}

export function createAllocationQuery(policyRoot, open = openAllocationIndex) {
  let root, folds;
  const indexes = new Map(), cache = new Map(), changes = new Map(), reasons = new Map();
  function getReasons(fold) {
    if (!reasons.has(fold)) {
      const reader = openTrainReasons(root, get(fold).meta);
      if (reader) reasons.set(fold, reader);
      return reader;
    }
    return reasons.get(fold);
  }
  function get(fold) {
    if (!indexes.has(fold)) {
      const index = open(root, fold);
      if (index.meta.foldSha256 !== folds.get(fold)?.meta.foldSha256) { index.close(); check(false); }
      // Hold at most one complete comparison period (three development weeks).
      if (indexes.size >= study.folds.development.length) {
        const first = indexes.keys().next().value;
        reasons.get(first)?.close();
        reasons.delete(first);
        indexes.get(first).close();
        indexes.delete(first);
      }
      indexes.set(fold, index);
    }
    return indexes.get(fold);
  }

  function query(route, q) {
    try {
      if (q.revision !== undefined && q.revision !== common.revision ||
          q.protocol !== undefined && q.protocol !== protocolSha256 ||
          q.selector !== undefined && q.selector !== selectorSha256) return conflict();
      const drill = route === 'allocation-changes';
      const episodes = route === 'allocation-episodes';
      const stores = route === 'allocation-stores';
      validate(route !== 'allocation-catalog' || q.model === undefined);
      const order = route === 'allocation-order';
      if (order || route === 'allocation-findings' || episodes || stores || drill) validate(q.view === 'review');
      if (!folds) {
        root = allocationRoot({ SMARTSTORE_POLICY_ROOT: policyRoot });
        folds = descriptors(root);
      }
      const key = evidenceChecksum([selectorSha256, route, q]);
      if (cache.has(key)) return cache.get(key);
      let body;
      if (order || route === 'allocation-explanation') {
        const day = dates.indexOf(q.date);
        const fold = [...folds.keys()].find(d => day >= d && day < d+7);
        validate(fold !== undefined && q.model !== undefined);
        const store = number(q.store, 897), product = number(q.product, 864), hour = number(q.hour, 18, 6);
        if (allocationScope(folds.get(fold).meta, store, q.date).modelVersion !== q.model) return conflict();
        body = order ? reviewOrder(get(fold), { store, product, date: q.date, hour, review: true }) :
          explainAllocation(get(fold), () => getReasons(fold), store, product, q.date, hour);
        if (!body) return reply(404, 'UNKNOWN_SCOPE');
      } else if (route === 'allocation-findings') {
        const day = q.date === undefined ? (folds.has(70) ? 70 : 35) : dates.indexOf(q.date);
        const fold = [...folds.keys()].find(d => day >= d && day < d+7);
        validate(fold !== undefined);
        const store = number(q.store ?? '0', 897);
        const { modelVersion } = allocationScope(folds.get(fold).meta, store, dates[day]);
        if (q.model !== undefined && q.model !== modelVersion) return conflict();
        body = { date: dates[day], modelVersion,
          ...allocationFindings(root, folds, store, folds.get(fold).publication.group) };
      }
      else if (route === 'allocation-catalog') {
        const store = number(q.store ?? '0', 897);
        const defaultFold = folds.has(70) ? 70 : folds.keys().next().value;
        const index = get(defaultFold);
        body = { store, stores: index.stores.map(row => row.store),
          products: index.read(store).series.map(s => ({ product: s.productId, category: s.category })),
          dates: [...folds.keys()].flatMap(d => dates.slice(d, d+7)), initialDate: dates[defaultFold] };
      } else {
        validate(route === 'allocation' || episodes || stores || drill);
        const date = q.date;
        const day = dates.indexOf(date);
        const fold = [...folds.keys()].find(d => day >= d && day < d+7);
        validate(fold !== undefined);
        const store = stores ? null : number(q.store, 897);
        const policy = choice(q.policy ?? 'P0', policies), compare = choice(q.compare ?? 'P2', policies);
        validate(policy !== compare);
        const review = choice(q.view ?? 'replay', ['replay', 'review']) === 'review';
        const options = { store, date, policy, compare, review, page: number(q.page ?? '0', 4095),
          size: number(q.size ?? '8', 20, 1) };
        const scope = allocationScope(folds.get(fold).meta, store, date);
        if (q.model !== undefined && q.model !== scope.modelVersion) return conflict();
        if (drill) {
          const kind = choice(q.kind, changeKinds);
          const group = folds.get(fold).publication.group;
          const { size, page } = options;
          validate(page <= 209);
          const studyKey = evidenceChecksum([folds.get(fold).publication.publicationSha256, store, policy, compare]);
          if (!changes.has(studyKey)) {
            const review = storeChanges(root, folds, get, group, options);
            if (changes.size === 8) changes.delete(changes.keys().next().value);
            changes.set(studyKey, review);
          }
          const { days, cases, counts } = changes.get(studyKey);
          body = { ...options, kind, group, days, counts, modelVersion: scope.modelVersion,
            items: cases[kind].slice(page * size, (page+1) * size) };
        } else if (stores) {
          const cohort = choice(q.cohort ?? 'all', storeCohorts);
          const cell = q.cell === undefined ? null : number(q.cell, 8);
          validate(options.page <= 897);
          body = { date, modelVersion: scope.modelVersion,
            ...compareStores(root, folds, folds.get(fold).publication.group, { ...options, cohort, cell }) };
        } else if (episodes) {
          const filter = choice(q.filter ?? 'different', episodeViews);
          const index = get(fold);
          const capacity = { ...reviewCapacity(index, options), schedule: index.read(store).plans.P2.schedule };
          body = { ...reviewAllocationEpisodes(index, { ...options, filter }), capacity };
        } else {
          const product = q.product === 'focus' ? 'focus' : number(q.product, 864);
          const hour = number(q.hour, 21, 6);
          const category = q.category === undefined ? null : number(q.category, 232);
          const filter = choice(q.filter ?? 'all', ['all', 'issued', 'eligible', 'skipped', 'different']);
          validate(options.page <= 200);
          const index = get(fold);
          const { series } = index.read(store);
          if ((product !== 'focus' && !series.some(s => s.productId === product)) ||
              category !== null && !series.some(s => s.category === category)) return reply(404, 'UNKNOWN_SCOPE');
          body = allocationReplay(index, { ...options, product, hour, category, filter });
          if (q.position !== undefined && q.position !== body.positionChecksum) return conflict();
        }
      }
      const response = freezeEvidence({ status: 200, body: { ...common, ...body } });
      check(Buffer.byteLength(JSON.stringify(response.body)) <= 131072);
      if (body.status === 'NOT_RUN') return response;
      if (cache.size === 48) cache.delete(cache.keys().next().value);
      cache.set(key, response);
      return response;
    } catch (error) {
      if (error === forbidden) return reply(400, 'INVALID_ALLOCATION_QUERY');
      return reply(503, 'PUBLIC_ALLOCATION_NOT_READY');
    }
  }

  return { query, close() {
    for (const reader of reasons.values()) reader.close();
    for (const i of indexes.values()) i.close();
    reasons.clear(); indexes.clear(); cache.clear(); changes.clear();
  } };
}
