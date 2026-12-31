import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { dates, publicRetail } from '../packages/contracts/retail_observation.mjs';
import { evidenceChecksum } from '../packages/contracts/evidence_state.mjs';
import { buildResearchBundle, createRetailSession } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { publicRetailRoot, readPublicJson } from '../packages/retail_dashboard/retail_history.mjs';
import { capacities, dayPrefix, holdoutDay, openRiskStudy, primary, selectWork } from '../packages/retail_dashboard/retail_policy.mjs';

const { values } = parseArgs({ options: { verify: { type: 'boolean' } } });
const root = publicRetailRoot();
const study = openRiskStudy(root);
const lock = study.locks[primary];
const count = () => ({ alerts: 0, hits: 0, duplicates: 0, eligible: 0, episodes: 0, days: 0,
  lead1: 0, lead2: 0, lead3: 0, exhaustedDays: 0 });
const perStore = capacities.map(() => []);
const sum = rows => {
  const aggregate = count();
  for (const key of Object.keys(aggregate)) {
    for (const row of rows) aggregate[key] += row[key];
  }
  return aggregate;
};
const divide = (a, b) => b ? a / b : null;

function metrics(total) {
  const { hits, alerts, eligible, episodes, days } = total;
  return {
    precision: divide(hits, alerts), episodeRecall: divide(hits, eligible),
    recallAllRuns: divide(hits, episodes), alertsPerStoreDay: alerts / days,
    falseAlertsPerStoreDay: (alerts - hits) / days,
  };
}

function clusteredIntervals(stores) {
  // Same units as the observation analysis: sample whole stores, with replacement.
  let state = 23017;
  const draw = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return stores[Math.floor((state / 2 ** 32) * stores.length)];
  };
  const values = Array.from({ length: 200 }, () => metrics(sum(Array.from({ length: stores.length }, draw))));
  const result = { clusters: stores.length, resamples: values.length };
  for (const key of Object.keys(values[0])) {
    const data = values.map(v => v[key]).filter(Number.isFinite).sort((a, b) => a - b);
    result[key] = data.length ? [data[Math.floor(0.025 * data.length)], data[Math.ceil(0.975 * data.length) - 1]] : null;
  }
  return result;
}

function summarize(stores, capacity) {
  const aggregate = sum(stores);
  const { hits, alerts, eligible, lead1, lead2, episodes } = aggregate;
  const at = index => index < lead1 ? 1 : index < lead1 + lead2 ? 2 : 3;
  return { capacity, ...aggregate, ...metrics(aggregate),
    medianLeadBuckets: hits ? (at(Math.floor(hits / 2)) + at(Math.floor((hits - 1) / 2))) / 2 : null,
    missedReachable: eligible - hits, missedAll: episodes - hits, falseAlerts: alerts - hits,
    duplicateAlertRate: divide(aggregate.duplicates, alerts), storeBootstrap95: clusteredIntervals(stores) };
}

function measureDay(series, day) {
  const prefix = dayPrefix(series, day, 21, lock);
  const byId = new Map(series.map(v => [v.productId, v]));
  let episodes = 0;
  const eligible = new Set();
  const leadFor = ({ hour, product }) => {
    for (let t = hour + 1; t <= hour + primary; t++) {
      if (prefix.hours.get(t).bySku.get(product).stock === 1) return t - hour;
    }
    return 0;
  };
  for (const [h, values] of prefix.hours) {
    for (const row of values.bySku.values()) {
      if (row.stock === 1 && (h === 6 || prefix.hours.get(h - 1).bySku.get(row.product).stock === 0)) episodes++;
      if (row.score === null) continue;
      const lead = leadFor(row);
      if (lead) eligible.add(row.product * 24 + h + lead);
      origins++;
      positives += Number(lead > 0);
      rawSignals += Number(row.score >= Math.fround(lock.threshold));
    }
  }
  for (const [i, cap] of capacities.entries()) {
    const work = selectWork(prefix, cap);
    const counter = perStore[i].at(-1);
    const announced = new Set(), issued = new Set();
    counter.days++;
    counter.eligible += eligible.size;
    counter.episodes += episodes;
    counter.alerts += work.length;
    counter.exhaustedDays += Number(cap > 0 && work.length === cap);
    assert.ok(cap === null || work.length <= cap);
    for (const item of work) {
      const { product, hour } = item;
      const lead = leadFor(item);
      if (lead > 0) {
        const key = product * 24 + hour + lead;
        assert.ok(eligible.has(key));
        if (announced.has(key)) counter.duplicates++;
        else { counter.hits++; counter['lead' + lead]++; }
        announced.add(key);
      }
      if (cap === 10) {
        // Reconstruct exactly the origin prefix, never reuse the evaluated target.
        const s = byId.get(product);
        const session = createRetailSession(s);
        let frame;
        for (let h = 6; h <= hour; h++) frame = session.append(s.hour(day, h)).frame;
        const bundle = buildResearchBundle(frame, item);
        assert.equal(bundle.workItem.ownerGroup, null);
        assert.ok(!issued.has(bundle.alert.alertId));
        issued.add(bundle.alert.alertId);
        hash.update(evidenceChecksum(bundle));
        // Separate the cross-run business comparison from the full artifact-bound IDs.
        if (values.verify) decisions.update(evidenceChecksum([frame.currentStateChecksum,
          item.store, item.date, product, hour, item.score, item.threshold, item.horizon,
          bundle.decision.reasonCode, bundle.decision.priority, bundle.alert.lifecycle, lead]));
      }
    }
  }
}

let origins = 0, positives = 0, rawSignals = 0;
const hash = createHash('sha256');
const decisions = createHash('sha256');
try {
  for (const { store } of study.stores) {
    const series = study.products(store).map(r => study.read(store, r.product));
    for (const rows of perStore) rows.push(count());
    for (let day = holdoutDay; day < dates.length; day++) measureDay(series, day);
  }
  const policies = perStore.map((rows, i) => summarize(rows, capacities[i]));
  const expected = study.evaluation.horizons[primary];
  const reference = expected.scores[expected.chosen];
  assert.deepEqual([origins, positives, rawSignals], [reference.n, reference.positives, reference.alerts]);
  for (const p of policies) {
    assert.deepEqual([p.duplicates, p.eligible, p.episodes, p.days], [0, expected.events.firstReachable,
      expected.events.allEpisodes, reference.storeDays]);
  }
  const output = { schemaVersion: 'freshretailnet.policy.v1', revision: publicRetail.revision,
    modelVersion: study.evaluation.modelVersion, horizon: primary, ...lock,
    inputChecksum: study.evaluation.index.sha256, observationChecksum: study.profile.index.sha256,
    origins, positives, rawSignals, top10BundleChecksum: hash.digest('hex'), policies };
  if (values.verify) {
    assert.deepEqual(output, readPublicJson(root, 'policy.json'));
    console.log(JSON.stringify({ decisions: decisions.digest('hex'), bundle: output.top10BundleChecksum }));
  } else {
    const file = path.join(root, 'policy.json');
    const staging = file + '.' + process.pid + '.part';
    writeFileSync(staging, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
    renameSync(staging, file);
    console.table(policies.map(({ capacity, alerts, hits, precision, episodeRecall, falseAlertsPerStoreDay, medianLeadBuckets }) =>
      ({ capacity: capacity ?? 'threshold', alerts, hits, precision, episodeRecall, falseAlertsPerStoreDay, medianLeadBuckets })));
    console.log('Top 10 research queue checksum', output.top10BundleChecksum);
  }
} finally { study.close(); }
