import { existsSync } from 'node:fs';
import path from 'node:path';
import { evidenceChecksum, freezeEvidence } from '../contracts/evidence_state.mjs';
import { dates, publicRetail } from '../contracts/retail_observation.mjs';
import { allocationVersion, checkAllocation as check, policies } from './allocation.mjs';
import { allocationRoot, allocationScope, allocationTag, openAllocationIndex, protocolSha256,
  selectorSha256, study, studyFolds, verifyDescriptor } from './allocation_index.mjs';
import { allocationReplay } from './allocation_replay.mjs';
import { readPublicJson } from './retail_history.mjs';

export const allocationRoutes = {
  'allocation-catalog': ['store', 'protocol'],
  allocation: ['store', 'product', 'date', 'hour', 'policy', 'compare', 'view', 'page', 'size',
    'category', 'filter', 'protocol', 'position'],
  'allocation-findings': ['view', 'protocol'],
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
  for (const fold of studyFolds) {
    const tag = allocationTag(fold);
    if (!existsSync(path.join(root, tag + '-metrics.json'))) continue;
    const meta = readPublicJson(root, tag + '.json');
    verifyDescriptor(meta, fold);
    const receipt = readPublicJson(root, tag + '-metrics.json');
    const trace = readPublicJson(root, tag + '-dispatch.json');
    check(receipt.foldSha256 === meta.foldSha256 && receipt.selectorSha256 === selectorSha256 &&
      receipt.modelSha256 === meta.modelSha256 && receipt.mismatches === 0 &&
      receipt.cellsCompared === meta.pairs * 7 * 13 * 6 && trace.complete && trace.foldSha256 === meta.foldSha256 &&
      trace.selectorSha256 === selectorSha256 && trace.traceSha256 === receipt.traceSha256 &&
      evidenceChecksum(trace.chunks) === trace.traceSha256);
    folds.set(fold, meta);
  }
  check(folds.size > 0);
  return folds;
}

function findings(root, folds) {
  const group = study.folds.retrospective.every(d => folds.has(d)) ? 'retrospective' : 'development';
  const result = readPublicJson(root, group + '-results.json');
  check(result.population === group && result.protocolSha256 === protocolSha256 &&
    result.scope === 'RETROSPECTIVE_ONLY' && result.weeks.length === study.folds[group].length &&
    result.weeks.every((w, i) => w.fold === study.folds[group][i] && w.mismatches === 0 &&
      w.foldSha256 === folds.get(w.fold)?.foldSha256 && w.selectorSha256 === selectorSha256));
  const examples = Object.entries(result.examples).map(([kind, x]) => {
    check(['saved', 'lost', 'near'].includes(kind) && study.folds[group].includes(x.fold));
    const hour = x.policies[kind === 'lost' ? 'P0' : 'P2'].hour;
    return { kind, store: x.store, product: x.product, date: x.date, hour, onset: x.onset };
  });
  return { group, examples, paired: result.combined.paired,
    delta: result.combined.bootstrap.contrasts['P2-P0'],
    summary: policies.map(policy => {
      const x = result.combined.policies[policy];
      check(x.issued === x.early + x.near + x.false && x.issued <= 10 * x.storeDays &&
        x.storeDays === 7 * 898 * result.weeks.length && x.overBudget === 0 && x.duplicates === 0);
      return { policy, days: x.storeDays, issued: x.issued, early: x.early, near: x.near, false: x.false,
        precision: x.precision, recall: x.reachableRecall, budgetMiss: x.miss.exhausted };
    }) };
}

export function createAllocationQuery(policyRoot, open = openAllocationIndex) {
  let root, folds;
  const indexes = new Map(), cache = new Map();
  function get(fold) {
    if (!indexes.has(fold)) {
      const index = open(root, fold);
      if (index.meta.foldSha256 !== folds.get(fold)?.foldSha256) { index.close(); check(false); }
      if (indexes.size >= 2) {
        const first = indexes.keys().next().value;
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
          q.protocol !== undefined && q.protocol !== protocolSha256) return conflict();
      validate(route === 'allocation' || q.model === undefined);
      if (route === 'allocation-findings') validate(q.view === 'review');
      if (!folds) {
        root = allocationRoot({ SMARTSTORE_POLICY_ROOT: policyRoot });
        folds = descriptors(root);
      }
      const key = evidenceChecksum([selectorSha256, route, q]);
      if (cache.has(key)) return cache.get(key);
      let body;
      if (route === 'allocation-findings') body = findings(root, folds);
      else if (route === 'allocation-catalog') {
        const store = number(q.store ?? '0', 897);
        const defaultFold = folds.has(70) ? 70 : folds.keys().next().value;
        const index = get(defaultFold);
        body = { store, stores: index.stores.map(row => row.store),
          products: index.read(store).series.map(s => ({ product: s.productId, category: s.category })),
          dates: [...folds.keys()].flatMap(d => dates.slice(d, d+7)), initialDate: dates[defaultFold] };
      } else {
        validate(route === 'allocation');
        const date = q.date;
        const day = dates.indexOf(date);
        const fold = [...folds.keys()].find(d => day >= d && day < d+7);
        validate(fold !== undefined);
        const store = number(q.store, 897), product = number(q.product, 864);
        const policy = choice(q.policy ?? 'P0', policies), compare = choice(q.compare ?? 'P2', policies);
        validate(policy !== compare);
        const review = choice(q.view ?? 'replay', ['replay', 'review']) === 'review';
        const category = q.category === undefined ? null : number(q.category, 232);
        const options = { store, product, date, policy, compare, review, category, hour: number(q.hour, 21, 6),
          page: number(q.page ?? '0', 200), size: number(q.size ?? '8', 20, 1),
          filter: choice(q.filter ?? 'all', ['all', 'issued', 'eligible', 'skipped', 'different']) };
        const meta = folds.get(fold);
        const scope = allocationScope(meta, store, date);
        if (q.model !== undefined && q.model !== scope.modelVersion) return conflict();
        const index = get(fold);
        const { series } = index.read(store);
        if (!series.some(s => s.productId === product) ||
            category !== null && !series.some(s => s.category === category)) return reply(404, 'UNKNOWN_SCOPE');
        body = allocationReplay(index, options);
        if (q.position && q.position !== body.positionChecksum) return conflict();
      }
      const response = freezeEvidence({ status: 200, body: { ...common, ...body } });
      check(Buffer.byteLength(JSON.stringify(response.body)) <= 131072);
      if (cache.size === 48) cache.delete(cache.keys().next().value);
      cache.set(key, response);
      return response;
    } catch (error) {
      if (error === forbidden) return reply(400, 'INVALID_ALLOCATION_QUERY');
      return reply(503, 'PUBLIC_ALLOCATION_NOT_READY');
    }
  }

  return { query, close() { for (const i of indexes.values()) i.close(); indexes.clear(); cache.clear(); } };
}
