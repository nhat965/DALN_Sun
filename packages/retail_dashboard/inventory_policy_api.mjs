// These routes have a distinct LT namespace. Never resolve an LT key in a LemeBase partition.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { evidenceChecksum } from '../contracts/evidence_state.mjs';
import { checkInventory as check, dayDistance, isDay, shiftDay } from '../contracts/inventory_source.mjs';
import { openInventoryArtifact } from '../dataset_manifest/inventory_reader.mjs';
import { adaptivePlan, startAdaptive, decodeScores, currentFrame, legacy, policyDigest, policyStudy } from './inventory_policy.mjs';

const selection = JSON.parse(readFileSync(new URL('../../configs/research/inventory-policy-p5-selection.json', import.meta.url)));
const hash = path => createHash('sha256').update(readFileSync(new URL(path, import.meta.url), 'utf8').replaceAll('\r\n', '\n')).digest('hex');
const builder = hash('../dataset_validation/inventory_policy_index.py');
const arms = [...legacy, 'P5'];
const windows = ['validation', 'retrospective', 'replication'];
const metrics = ['issued', 'early', 'near', 'false', 'episodes', 'morningLost', 'morningGained', 'earlyToNear',
  'lostEarly', 'gainedEarly', 'modelBelow', 'exhausted', 'deferred', 'heldPastClose'];
const args = {
  'policy-catalog': ['week', 'date', 'review'],
  'policy-comparison': ['store', 'week', 'budget', 'review', 'date'],
  allocation: ['store', 'date', 'budget', 'hour', 'review', 'sku', 'page'],
};
const integer = (v, max = 32767) => typeof v === 'string' && /^(0|[1-9][0-9]{0,4})$/.test(v) && Number(v) <= max;
const valid = ok => check(ok, 'INVALID_QUERY');
const integerKey = x => Number.isInteger(x) && x >= 0 && x < 32768;

function parse(route, raw) {
  valid(raw.length < 768);
  const q = Object.create(null);
  for (const [key, value] of new URLSearchParams(raw)) {
    valid(!Object.hasOwn(q, key) && ['dataset', 'window', 'index', ...args[route]].includes(key));
    q[key] = value;
  }
  valid(q.dataset === 'freshretailnet-lt' && windows.includes(q.window));
  if (q.index !== undefined) valid(/^[a-f0-9]{64}$/.test(q.index));
  if (q.week !== undefined) valid(isDay(q.week));
  if (q.review !== undefined) valid(['0', '1'].includes(q.review));
  if (route === 'policy-catalog' && q.date !== undefined) {
    valid(isDay(q.date) && q.review !== '1' && (!q.week || (q.date >= q.week && q.date <= shiftDay(q.week, 6))));
  }
  if (route === 'policy-comparison') {
    valid(q.review === '1' && isDay(q.week));
    if (q.date !== undefined) valid(isDay(q.date) && q.date >= q.week && q.date <= shiftDay(q.week, 6));
  }
  if (route !== 'policy-catalog') {
    valid(integer(q.store) && ['5', '10', '20'].includes(q.budget));
    q.store = Number(q.store);
    q.budget = Number(q.budget);
  }
  if (route === 'allocation') {
    valid(isDay(q.date) && integer(q.hour, 18) && Number(q.hour) >= 6);
    valid(q.sku === undefined || integer(q.sku));
    valid(q.page === undefined || (integer(q.page, 256) && q.page !== '0'));
    q.hour = Number(q.hour);
    q.page = Number(q.page ?? 1);
  }
  return q;
}

// These two legacy runtime inputs are already checked by the Python study. Pin the
// exact same sources for Node replays of a previously built index as well.
export function verifyPolicyRuntime(readHash = hash) {
  check(readHash('../../configs/research/retail-morning-v3.json') ===
    '9e3e1cce433a8c9cf42cbafa3533d4bf3442e538b33269ca1871ba2cbe2571f8' &&
    readHash('../../configs/research/freshretailnet-risk-1.json') ===
    '945f23aa901d0db6a29714a7c68df5f7e409aef19b4d37f8c0ace9f62a5c3ead', 'INCOMPATIBLE_INDEX');
}
function verifySeal() {
  verifyPolicyRuntime();
  check(selection.protocol === policyDigest && evidenceChecksum(selection.files) === selection.code);
  check(Object.entries(selection.files).every(([name, expected]) =>
    /^(?:scripts|packages|requirements)\/[a-zA-Z0-9_./-]+$/.test(name) && !name.includes('..') &&
    hash('../../' + name) === expected), 'INCOMPATIBLE_INDEX');
}

function firstOnset(labels, hour, size, column) {
  for (let lead = 1; lead <= 3; lead++) {
    const status = labels[(hour - 6 + lead) * size + column];
    check(status === 0 || status === 1);
    if (status === 1) return lead;
  }
  return 0;
}

// Independently verify the indexed evaluator counts before displaying their
// individual alerts. This runs only after a complete replay, never as a selector.
function reviewedCalls(issues, scores, labels, keys, expected) {
  const groups = new Map(), positions = new Map();
  for (const { sku, arm, hour, slot } of issues) {
    const column = keys.indexOf(sku), size = keys.length;
    check(column >= 0);
    const lead = firstOnset(labels, hour, size, column);
    const onset = lead ? hour + lead : null;
    // False alerts have no common onset. Pair them only at the same SKU and hour.
    const key = sku + (onset ? '/onset/' + onset : '/issued/' + hour);
    if (!groups.has(key)) groups.set(key, { sku, onset, calls: {} });
    const group = groups.get(key);
    check(!group.calls[arm], 'DUPLICATE_CREDIT');
    if (!positions.has(hour)) {
      const first = (hour - 6) * size;
      const indices = Array.from(keys.keys()).filter(i => scores[first+i] !== -2)
        .sort((a, b) => scores[first+b] - scores[first+a] || keys[a] - keys[b]);
      positions.set(hour, new Map(indices.map((i, rank) => [i, 1 + Math.floor(rank / 20)])));
    }
    const page = positions.get(hour).get(column);
    check(page && scores[(hour-6)*size+column] >= 0);
    group.calls[arm] = { hour, lead, slot, page };
  }
  const rows = [...groups.values()];
  for (const arm of arms) {
    const totals = { issued: 0, early: 0, near: 0, false: 0, lostEarly: 0, gainedEarly: 0,
      morningLost: 0, morningGained: 0, earlyToNear: 0 };
    for (const { calls } of rows) {
      const a = calls[arm], p = calls.P0;
      if (a) {
        totals.issued++;
        totals[a.lead >= 2 ? 'early' : a.lead ? 'near' : 'false']++;
      }
      if (p?.lead >= 2 && !(a?.lead >= 2)) {
        totals.lostEarly++;
        if (p.hour < 12) totals.morningLost++;
        if (a?.lead === 1) totals.earlyToNear++;
      }
      if (a?.lead >= 2 && !(p?.lead >= 2)) {
        totals.gainedEarly++;
        if (a.hour < 12) totals.morningGained++;
      }
    }
    check(Object.entries(totals).every(([k, n]) => n === expected[arm][k]), 'POLICY_COUNT_MISMATCH');
  }
  return { version: 'inventory.calls.1', rows };
}

function replay(q, prior, keys, scores, labels, factors, threshold, issues) {
  const size = keys.length, { store, hour, date, budget } = q;
  const options = adaptivePlan(prior, threshold, budget, factors, [selection.selected]);
  const step = startAdaptive(options, store, date);
  const spend = Object.fromEntries(arms.map(arm => [arm, 0]));
  const traces = new Map();
  const curve = [];
  for (let h = 6; h <= hour; h++) {
    const rows = currentFrame(store, date, h, keys, scores, (h - 6) * size);
    const tally = { hour: h, issued: {}, used: {}, ranked: rows.filter(r => r.score >= Math.fround(threshold)).length };
    const seen = new Map(rows.filter(r => r.stock !== null).map(row =>
      [row.product, { sku: row.product, score: row.score, arms: {} }]));
    for (const arm of arms) tally.issued[arm] = 0;
    step(h, rows, event => {
      const arm = event.arm === selection.selected ? 'P5' : event.arm;
      if (event.reason === 'ISSUED') {
        tally.issued[arm]++;
        spend[arm]++;
        issues?.push({ arm, hour: h, sku: event.product, slot: event.before + 1 });
      }
      if (h === hour && seen.has(event.product)) {
        const { before, reason, floor, cap } = event;
        seen.get(event.product).arms[arm] = { before, reason, floor, cap };
      }
    });
    tally.used = { ...spend };
    curve.push(tally);
    if (h === hour) for (const [i, product] of keys.entries()) {
      const item = seen.get(product);
      if (!item) continue;
      if (labels) {
        item.postReview = item.score === null ? null : { lead: firstOnset(labels, h, size, i) };
      }
      traces.set(product, item);
    }
  }
  const items = [...traces.values()].filter(r => q.sku === undefined || r.sku === Number(q.sku))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.sku - b.sku);
  const begin = 20 * (q.page - 1), picked = options.arms[selection.selected];
  return { mode: labels ? 'POST_REVIEW' : 'AS_OF', store, date, budget, hour, threshold, spend, curve,
    priorSkuDays: options.daySkus, protectedSlots: picked.opening, fallback: picked.fallback,
    earlyWeight: factors[hour - 6], total: items.length, page: q.page, items: items.slice(begin, begin + 20) };
}

// Only the 06h scores of the requested day can establish that a shop has
// an eligible SKU. A -1 is an observed stockout. Only -2 means absent.
// BLOB layout is 7 days x 13 hours x SKU, float32 little-endian.
export function dailyPolicyStores(db) {
  const opening = db.prepare(`SELECT store, length(current) AS bytes,
    substr(current,1+?*(length(current)/7),length(current)/91) AS part
    FROM blocks WHERE week=? ORDER BY store LIMIT 2000`);
  return (week, date) => {
    const offset = dayDistance(week, date);
    valid(Number.isInteger(offset) && offset >= 0 && offset < 7);
    const stores = [];
    let count = 0;
    for (const { store, bytes, part } of opening.iterate(offset, week)) {
      const size = bytes / (91 * 4);
      check(++count < 2000 && integerKey(store) && Number.isInteger(size) && size > 0 && size <= 4096);
      const scores = decodeScores(Buffer.from(part), size);
      check(scores.every(v => v === -2 || v === -1 || (v >= 0 && v <= 1)));
      if (scores.some(v => v !== -2)) stores.push(store);
    }
    return stores;
  };
}

function studyReader(db, meta) {
  const weeks = db.prepare('SELECT week FROM weeks ORDER BY week LIMIT 9').all().map(r => r.week);
  const [start, end] = policyStudy.intervals[meta.window];
  check(weeks.length === (dayDistance(start, end) + 1) / 7 &&
    weeks.every((w, i) => w === shiftDay(start, i * 7)));
  const byWeek = db.prepare('SELECT store FROM blocks WHERE week=? ORDER BY store LIMIT 2000');
  const byDay = dailyPolicyStores(db);
  const calendar = db.prepare('SELECT factors,threshold FROM weeks WHERE week=?');
  const totals = db.prepare('SELECT report FROM weeks WHERE week=?');
  const retrospective = db.prepare('SELECT metrics,keys,current FROM blocks WHERE week=? AND store=?');
  const header = db.prepare('SELECT keys,prior FROM blocks WHERE week=? AND store=?');
  // Prefix-only read. Even the unreleased score suffix and outcomes remain in storage in normal replay.
  const observations = db.prepare('SELECT substr(current,?,?) AS part FROM blocks WHERE week=? AND store=?');
  const answers = db.prepare('SELECT substr(status,?,?) AS part FROM blocks WHERE week=? AND store=?');
  function compare(q, week) {
    const row = retrospective.get(week, q.store);
    check(row, 'STORE_NOT_FOUND');
    const fields = meta.measures;
    const stride = fields.length * 2;
    const perDay = arms.length * stride;
    const perWeek = 7 * perDay;
    const bytes = inflateSync(row.metrics, { maxOutputLength: 3 * perWeek });
    check(bytes.length === 3 * perWeek);
    const base = meta.budgets.indexOf(q.budget) * perWeek;
    const full = JSON.parse(totals.get(week).report)[q.budget];
    const storeTotals = {}, weekTotals = {};
    const n = JSON.parse(row.keys).length;
    const scores = decodeScores(Buffer.from(row.current), 7 * 13 * n);
    const days = Array.from({ length: 7 }, (_, i) => ({ date: shiftDay(week, i),
      active: scores.subarray(i*13*n, (i*13+1)*n).some(x => x !== -2),
      results: Object.fromEntries(arms.map(arm => [arm, {}])) }));
    for (const [j, arm] of arms.entries()) {
      storeTotals[arm] = {};
      weekTotals[arm] = {};
      for (const name of metrics) {
        const offset = base + j * stride + fields.indexOf(name) * 2;
        let sum = 0;
        for (const [day, entry] of days.entries()) {
          const n = bytes.readUInt16LE(offset + day * perDay);
          entry.results[arm][name] = n;
          sum += n;
        }
        storeTotals[arm][name] = sum;
        const aggregate = full[arm][name];
        check(Number.isSafeInteger(aggregate) && aggregate >= sum);
        weekTotals[arm][name] = aggregate;
      }
    }
    return { mode: 'POST_REVIEW', week, store: q.store, budget: q.budget, days,
      activeDays: days.filter(r => r.active).length, storeTotals, weekTotals, storeDays: full.P0.storeDays };
  }
  return { query(route, q) {
    const week = q.date ? weeks.find(w => w <= q.date && q.date <= shiftDay(w, 6)) : q.week ?? weeks[0];
    valid(weeks.includes(week));
    if (route === 'policy-catalog') {
      if (q.review !== '1') {
        const date = q.date ?? week;
        return { mode: 'AS_OF', week, date, stores: byDay(week, date), weeks, window: meta.window };
      }
      const stores = byWeek.all(week).map(r => r.store);
      check(stores.length > 0 && stores.length < 2000 && stores.every(integerKey));
      return { mode: 'POST_REVIEW', week, stores, weeks, window: meta.window };
    }
    const comparison = route === 'policy-comparison' && compare(q, week);
    if (comparison && !q.date) return comparison;
    const source = header.get(week, q.store);
    check(source, 'STORE_NOT_FOUND');
    const keys = JSON.parse(source.keys);
    const size = keys.length, n = source.prior.length / (4 * 91);
    check(size > 0 && size <= 4096 && keys.every((x, i) => integerKey(x) && (!i || x > keys[i - 1])) &&
      Number.isInteger(n) && n <= 4096);
    const block = decodeScores(Buffer.from(source.prior), 91 * n);
    const prior = Array.from({ length: n }, (_, i) => block.subarray(i * 91, (i + 1) * 91));
    const day = dayDistance(week, q.date);
    const length = (comparison ? 13 : q.hour - 5) * size;
    const part = observations.get(1 + day * 13 * size * 4, length * 4, week, q.store).part;
    const scores = decodeScores(Buffer.from(part), length);
    // A direct lookup must not distinguish a later entrant from an absent shop.
    if (!comparison && q.review !== '1') check(scores.subarray(0, size).some(v => v !== -2), 'STORE_NOT_FOUND');
    const { factors, threshold } = calendar.get(week);
    const outcomes = () => answers.get(1 + day * 16 * size, 16 * size, week, q.store).part;
    if (comparison) {
      const issues = [];
      replay({ ...q, hour: 18, page: 1 }, prior, keys, scores, null, JSON.parse(factors), threshold, issues);
      const audit = reviewedCalls(issues, scores, outcomes(), keys, comparison.days[day].results);
      return { ...comparison, date: q.date, audit };
    }
    const labels = q.review === '1' ? outcomes() : null;
    return replay(q, prior, keys, scores, labels, JSON.parse(factors), threshold);
  } };
}

export function createPolicyReader(root) {
  const sources = new Map();
  return {
    has: route => Object.hasOwn(args, route),
    query(route, raw) {
      const q = parse(route, raw);
      let index = sources.get(q.window);
      if (index && !index.unchanged()) {
        index.close();
        sources.delete(q.window);
        index = null;
      }
      if (!index) {
        verifySeal();
        index = openInventoryArtifact(root, 'policy-' + q.window, m => m.window === q.window &&
          m.source === policyStudy.sha256 && m.revision === policyStudy.revision && m.protocol === policyDigest &&
          m.code === selection.code && m.builder === builder && m.variant === selection.selected &&
          m.model === policyStudy.modelSha256 && m.version === 'inventory.allocation.1' &&
          evidenceChecksum(m.arms) === evidenceChecksum(arms) && metrics.every(key => m.measures.includes(key)) &&
          evidenceChecksum(m.budgets) === evidenceChecksum(policyStudy.budgets), studyReader, 500_000_000);
        sources.set(q.window, index);
      }
      check(!q.index || q.index === index.sha256, 'STALE_SELECTION');
      return { dataset: 'freshretailnet-lt', revision: policyStudy.revision, index: index.sha256,
        model: policyStudy.modelSha256, policy: policyDigest, variant: selection.selected, default: 'P0',
        evidence: 'PUBLIC_RESEARCH_DATA', release: 'RETROSPECTIVE_ONLY', data: { window: q.window, ...index.query(route, q) } };
    },
    close() { for (const handle of sources.values()) handle.close(); sources.clear(); },
  };
}
