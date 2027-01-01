import { dates, publicRetail } from '../contracts/retail_observation.mjs';
import { publicRetailRoot, readPublicJson } from './retail_history.mjs';
import { capacities, holdoutDay, horizons, openRiskStudy, primary } from './retail_policy.mjs';
import { intelligenceReplay, reviewStockouts } from './intelligence_replay.mjs';
import { openExplanations } from './retail_explanation.mjs';
import { allocationRoutes, createAllocationQuery } from './allocation_api.mjs';

export const intelligenceBase = '/retail/intelligence/';
const allowed = {
  ...allocationRoutes,
  overview: [], catalog: ['store'], evaluation: ['view', 'horizon'],
  stockouts: ['store', 'product', 'date', 'from', 'hour', 'view', 'capacity'],
  replay: ['store', 'product', 'date', 'from', 'hour', 'horizon', 'view', 'capacity', 'category',
    'promotion', 'risk', 'kind', 'page', 'size', 'queuePage'],
};
const routes = Object.keys(allowed);
const response = (status, body) => ({ status, body });
const unavailable = () => response(503, { status: 'UNAVAILABLE', code: 'PUBLIC_RETAIL_NOT_READY' });
const badQuery = Symbol('bad query');
const missing = Symbol('unknown store or product');
const requireQuery = condition => { if (!condition) throw badQuery; };
const verify = condition => { if (!condition) throw new Error('Public study mismatch'); };
const integer = (raw, max, min = 0) => {
  requireQuery(typeof raw === 'string' && /^(0|[1-9]\d{0,3})$/.test(raw) && +raw <= max && +raw >= min);
  return Number(raw);
};
const oneOf = (raw, list) => { requireQuery(list.includes(raw)); return raw; };
const parseDay = raw => {
  const d = dates.indexOf(raw);
  requireQuery(d >= 0);
  return d;
};
function parameters(route, query) {
  requireQuery(query.length <= 512);
  const values = Object.create(null);
  for (const [name, value] of new URLSearchParams(query)) {
    requireQuery(['revision', 'model', ...allowed[route]].includes(name) && !Object.hasOwn(values, name));
    values[name] = value;
  }
  return values;
}

function timeScope(q, store, products) {
  const product = integer(q.product, 864);
  if (!products.some(row => row.product === product)) throw missing;
  const day = parseDay(q.date);
  const from = parseDay(q.from ?? q.date);
  requireQuery(from <= day);
  const hour = integer(q.hour, 21, 6);
  const capacity = oneOf(q.capacity === 'threshold' ? null : integer(q.capacity ?? '10', 20), capacities);
  return { store, product, from, day, hour, capacity };
}

function replayOptions(q, scope) {
  const horizon = oneOf(integer(q.horizon ?? '3', 16), horizons);
  const review = oneOf(q.view ?? 'replay', ['replay', 'review']) === 'review';
  const promotion = oneOf(q.promotion ?? 'all', review ? ['all', 'yes', 'no'] : ['all']);
  const risk = oneOf(q.risk ?? 'all', ['all', 'above', 'below', 'high']);
  const view = oneOf(q.kind ?? 'prediction', ['prediction', 'observed']);
  const category = q.category === undefined ? null : integer(q.category, 232);
  return { ...scope, horizon, review, promotion, risk, category, view,
    page: integer(q.page ?? '0', 200), size: integer(q.size ?? '6', 20, 1), queuePage: integer(q.queuePage ?? '0', 200) };
}

function numeric(source, keys) {
  return Object.fromEntries(keys.map(k => {
    verify(source[k] === null || Number.isFinite(source[k]));
    return [k, source[k]];
  }));
}

function assessment(study, policies, horizon) {
  const { evaluation, profile } = study;
  const result = evaluation.horizons[horizon];
  const models = ['no_alert', 'historical', 'hour', 'pair', 'trend', 'logistic', 'boost', 'boost_history']
    .map(name => ({ name, ...numeric(result.scores[name], ['n', 'positives', 'alerts', 'precision', 'recall',
      'f1', 'prAuc', 'rocAuc', 'brier', 'ece', 'episodeRecall', 'medianLeadBuckets',
      'falseSignalsPerStoreDay', 'threshold', 'eligibleEvents', 'warnedEvents', 'missedEvents']),
      ...numeric(result.inference[name], ['rows', 'seconds']) }));
  const quality = numeric(profile.quality, ['validFraction', 'duplicates', 'missingDays', 'missingHours',
    'unknownStock', 'counterMismatches', 'nullFields', 'overlapKeys']);
  return { view: 'REVIEW_ONLY', start: evaluation.start, end: profile.end, horizon, chosen: result.chosen,
    models, quality, total: numeric(profile.splits.all, ['businessHours', 'episodes', 'inStockZero',
      'salesWhileOut', 'recoveries', 'out', 'leftCensored']),
    episodes: numeric(result.events, ['allEpisodes', 'anyOrigin', 'firstReachable', 'additionalEvents', 'noEligibleOrigin', 'leftCensored']),
    policyHorizon: primary, policies: policies.policies.map(row => numeric(row, ['capacity', 'alerts', 'hits',
      'days', 'precision', 'episodeRecall', 'medianLeadBuckets', 'alertsPerStoreDay', 'falseAlertsPerStoreDay',
      'duplicates', 'missedReachable', 'eligible', 'exhaustedDays', 'lead1', 'lead2', 'lead3'])) };
}

function dispatch(route, q, study, policies) {
  const { profile, stores, evaluation, locks } = study;
  if (route === 'overview') {
    return { stores: stores.map(row => row.store), products: profile.products, pairs: profile.series,
      categories: profile.categories, days: profile.days, start: profile.start, end: profile.end,
      evalStart: evaluation.start, dataset: publicRetail.dataset, source: publicRetail.source,
      attribution: publicRetail.attribution, license: publicRetail.license, hours: publicRetail.clock.window,
      licenseUrl: publicRetail.licenseUrl, locks, explanations: Boolean(study.explanations) };
  }
  if (route === 'evaluation') {
    requireQuery(q.view === 'review');
    return assessment(study, policies, oneOf(integer(q.horizon ?? '3', 16), horizons));
  }
  const store = integer(q.store, 897);
  const products = study.products(store);
  if (!products.length) throw missing;
  if (route === 'catalog') return { store, products: products.map(({ product, category }) => ({ product, category })) };
  const scope = timeScope(q, store, products);
  if (route === 'stockouts') {
    requireQuery(q.view === 'review' && scope.from >= holdoutDay);
    return reviewStockouts(study, scope);
  }
  return intelligenceReplay(study, replayOptions(q, scope));
}

export function createIntelligenceQuery(retailRoot, policyRoot = process.env.SMARTSTORE_POLICY_ROOT) {
  const allocation = createAllocationQuery(policyRoot);
  let study, policies, closed = false;
  function open() {
    if (study) return;
    const root = publicRetailRoot({ SMARTSTORE_PUBLIC_RETAIL_ROOT: retailRoot });
    const source = openRiskStudy(root);
    try {
      const output = readPublicJson(root, 'policy.json');
      const expected = source.evaluation.horizons[primary];
      const reference = expected.scores[expected.chosen];
      verify(output.schemaVersion === 'freshretailnet.policy.v1' && output.revision === publicRetail.revision &&
        output.modelVersion === source.evaluation.modelVersion && output.horizon === primary &&
        output.inputChecksum === source.evaluation.index.sha256 && output.observationChecksum === source.profile.index.sha256 &&
        output.threshold === source.locks[primary].threshold && output.modelSha256 === source.locks[primary].modelSha256 &&
        output.method === expected.chosen && output.origins === reference.n &&
        output.positives === reference.positives && output.rawSignals === reference.alerts &&
        output.policies.length === capacities.length && output.policies.every((p, i) =>
          p.capacity === capacities[i] && p.days === reference.storeDays && p.eligible === expected.events.firstReachable &&
          p.episodes === expected.events.allEpisodes && p.duplicates === 0 &&
          p.hits >= 0 && p.hits <= p.eligible && p.alerts === p.hits + p.falseAlerts &&
          [p.lead1, p.lead2, p.lead3, p.exhaustedDays].every(n => Number.isInteger(n) && n >= 0) &&
          p.exhaustedDays <= (p.capacity > 0 ? p.days : 0) &&
          p.hits === p.lead1 + p.lead2 + p.lead3 && p.missedReachable === p.eligible - p.hits &&
          p.precision === (p.alerts ? p.hits / p.alerts : null) && p.episodeRecall === p.hits / p.eligible &&
          p.alertsPerStoreDay === p.alerts / p.days && p.falseAlertsPerStoreDay === p.falseAlerts / p.days &&
          p.alerts <= output.rawSignals && (p.capacity === null || p.alerts <= p.capacity * p.days)));
      const explanations = openExplanations(root, source);
      study = { ...source, explanations, close() { explanations?.close(); source.close(); } };
      policies = output;
    } catch (error) { source.close(); throw error; }
  }
  return {
    query(path, query) {
      const route = routes.find(key => path === intelligenceBase + key + '.json');
      if (!route) return response(404, { code: 'UNKNOWN_RESOURCE' });
      try {
        const q = parameters(route, query);
        if (!retailRoot || closed) return unavailable();
        if (Object.hasOwn(allocationRoutes, route)) return allocation.query(route, q);
        open();
        if ((q.revision !== undefined && q.revision !== publicRetail.revision) ||
          (q.model !== undefined && q.model !== study.modelVersion)) {
          return response(409, { code: 'PUBLIC_REVISION_CHANGED' });
        }
        const body = { schemaVersion: 'retail.intelligence.v1', mode: 'RESEARCH', status: 'AVAILABLE',
          evidenceClass: publicRetail.evidenceClass, evidenceStatus: 'DIAGNOSTIC', revision: publicRetail.revision,
          modelVersion: study.modelVersion, release: publicRetail.policy,
          ...dispatch(route, q, study, policies) };
        verify(Buffer.byteLength(JSON.stringify(body)) <= 196608);
        return response(200, body);
      } catch (error) {
        if (error === badQuery) return response(400, { code: 'INVALID_PUBLIC_QUERY' });
        if (error === missing) return response(404, { code: 'UNKNOWN_SCOPE' });
        return unavailable();
      }
    },
    close() { closed = true; allocation.close(); study?.close(); study = null; },
  };
}
