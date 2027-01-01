import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { openCommercial } from '../packages/dataset_manifest/inventory_commercial.mjs';
import { commercialObservation } from '../packages/contracts/inventory_observation.mjs';
import { spatialInventoryBinding } from '../packages/contracts/spatial_inventory.mjs';
import { reduceCommercialInventory, buildInventoryBundle } from '../packages/retail_dashboard/evidence_state_engine.mjs';
import { commercialSensitivity } from '../packages/retail_dashboard/inventory_ledger.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

const root = defaultStudy();
const real = { skip: !existsSync(join(root, 'cgc-primary.json')) && 'Requires the optional public crop-year archive' };
const basis = { dataset: 'cgc-primary', review: 1, region: 'CA-MB', week: 20 };
function request(t, folder) {
  const api = createInventoryQuery(folder);
  t.after(() => api.close());
  return (name, params, extra = '') => api.query(inventoryBase + name + '.json', new URLSearchParams(params).toString() + extra);
}
const catalog = 'commercial-catalog', replay = 'commercial-replay';

test('archived flows stay behind post-review and cannot enter retail scenarios or work lists', t => {
  const read = request(t, join(root, 'unavailable', 'study'));
  for (const invalid of [{ review: 0 }, { dataset: 'set-c' }, { week: 0 }, { week: '01' }, { week: 53 },
    { region: 'STR-006' }, { combined: 1 }, { path: 'db' }, { store: 'STR-006' }, { index: 'abc' }]) {
    assert.equal(read(catalog, { ...basis, ...invalid }).status, 400);
  }
  assert.equal(read(catalog, basis, '&week=1').status, 400);
  assert.equal(read(replay, { ...basis, commodity: 'WHEAT' }).status, 400);
  assert.equal(read(catalog, basis).body.code, 'INDEX_NOT_READY');
  for (const route of ['simulation', 'work-queue', 'forecast', 'spatial-binding']) {
    assert.equal(read(route, { dataset: basis.dataset, store: basis.region, sku: 'WHEAT', date: '2025-01-01' }).status, 400);
  }
  assert.throws(() => commercialObservation({ quantity: 10 }), { code: 'UNVERIFIED_RECORD' });
  assert.throws(() => reduceCommercialInventory([], '2027-01-01', {}), { code: 'SCOPE_MISMATCH' });
});

test('four observations settle two actual flows once, with null adjustments, no sales and no shelf', real, t => {
  const reader = openCommercial(root);
  t.after(() => reader.close());
  const [s] = reader.select('CA-MB', 'WHEAT', 20);
  const rows = s.cells.map(commercialObservation);
  assert.ok(rows.length === 4 && rows.every(r => r.payload.sku === null && r.payload.commodity === 'WHEAT'));
  const reduce = r => reduceCommercialInventory(r, s.knownAt, s);
  const state = reduce(rows);
  assert.deepEqual(state, reduce([...rows, ...rows].reverse()));
  const { ledger } = state;
  assert.deepEqual(ledger.flows, { StockReceipt: 101000, Dispatch: 104000, OtherInbound: null,
    OtherOutbound: null, StockAdjustment: null });
  assert.deepEqual([state.storeId, state.knownSales, state.onHand, state.quantityUnit, state.comparison],
    [null, null, 224700, 'tonne', 'OUTSIDE_ROUNDING']);
  assert.deepEqual([ledger.previousOnHand, ledger.observedDelta, ledger.knownNetFlow, ledger.unexplainedNetFlow,
    ledger.status], [226300, -1600, -3000, 1400, 'PARTIAL']);
  assert.equal(new Set(state.evidenceReferences).size, 4);
  assert.equal(spatialInventoryBinding(state).status, 'UNBOUND');
  const { anomalies, decision, alert, workItem } = buildInventoryBundle(state);
  assert.deepEqual(anomalies[0].expectedRange, [-200, 200]);
  assert.equal(decision.action, 'CHECK_INVENTORY_RECORD');
  assert.equal(alert.decisionReference, decision.decisionId);
  assert.equal(workItem.alertReference, alert.alertId);
  assert.deepEqual([workItem.ownerGroup, workItem.sku, workItem.locationId], [null, null, 'CA-MB']);
  const scenario = commercialSensitivity(state);
  assert.deepEqual([scenario.withoutReceipt.unexplainedNetFlow, scenario.withoutDispatch.unexplainedNetFlow],
    [102400, -102600]);
  assert.equal(scenario.withoutReceipt.flows.StockReceipt, null);
  assert.equal(scenario.observedSnapshotChecksum, reduce(rows).checksum);
  assert.throws(() => commercialSensitivity({ ...state }), { code: 'BLOCKED_EVIDENCE' });
  assert.throws(() => buildInventoryBundle(state, {}), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => reduce(rows.slice(1)), { code: 'INCOMPLETE_EVIDENCE' });
  assert.throws(() => reduceCommercialInventory(rows, s.period.day, s), { code: 'SCOPE_MISMATCH' });
  assert.throws(() => reduce([...rows, commercialObservation(reader.select('CA-BC', 'WHEAT', 20)[0].cells[0])]),
    { code: 'SCOPE_MISMATCH' });
  assert.throws(() => reduce([...rows, { ...rows[0] }]), { code: 'SCOPE_MISMATCH' });
});

test('dates, untrusted openings, deferred figures and the 11-day contrast have separate evidence', real, t => {
  const read = request(t);
  const get = (week, combined = 0, commodity = 'WHEAT') => {
    const q = { ...basis, week, combined };
    const list = read(catalog, q).body;
    const { index, revision, data } = list;
    assert.equal(data.items.length, 15);
    const snapshot = data.items.find(x => x.commodity === commodity).snapshot;
    const sel = { ...q, index, revision, commodity, snapshot };
    const result = read(replay, sel);
    assert.equal(result.status, 200);
    for (const body of [list, result.body]) {
      assert.equal(body.usageRestriction, 'NONCOMMERCIAL_RESEARCH_ONLY');
      assert.match(body.licenceScope, /No workbook redistribution/);
    }
    assert.ok(Buffer.byteLength(JSON.stringify(result.body)) < 512*1024);
    const detail = result.body.data;
    assert.equal(detail.mode, 'POST_REVIEW');
    assert.equal(detail.state.checksum, snapshot);
    assert.deepEqual(detail.history.map(row => row.week), Array.from({ length: week }, (_, i) => i+1));
    assert.ok(detail.observations.every(r => r.period.week <= week && r.corroboration.cell.startsWith('Primary!')));
    return { ...detail, sel };
  };
  assert.equal(get(1).state.comparison, 'NO_OPENING');
  const edge = get(20, 0, 'BARLEY');
  assert.equal(edge.state.comparison, 'WITHIN_ROUNDING');
  assert.equal(edge.decision, null);
  const date = get(48);
  assert.deepEqual([date.state.period.day, date.state.period.csvDay], ['2025-07-06','2025-06-07']);
  const next = get(49);
  assert.equal(next.state.comparison, 'OPENING_UNVERIFIED');
  assert.equal(next.state.ledger.previousOnHand, null);
  assert.equal(next.state.onHand, 242500);
  const deferred = get(51), conflict = get(52);
  assert.equal(deferred.observations.filter(r => r.period.week === 51 && r.valueStatus === 'UNVERIFIED').length, 3);
  for (const row of [date, deferred, conflict]) {
    assert.deepEqual([row.state.onHand, row.state.ledger.unexplainedNetFlow, row.scenario], [null, null, null]);
    assert.equal(row.decision.state, 'HOLD_FOR_REVIEW');
    assert.equal(row.workItem.status, 'OPEN');
  }
  const joined = get(52, 1);
  assert.equal(joined.state.deferral.cell, 'Primary!A1');
  assert.equal(joined.state.openingPeriod.week, 50);
  assert.equal(joined.state.period.days, 11);
  assert.equal(joined.state.ledger.unexplainedNetFlow, -8000);
  assert.deepEqual(joined.history.slice(0, 51), conflict.history.slice(0, 51));
  assert.equal(read(replay, { ...joined.sel, week: 20 }).status, 400); // combined is forbidden outside week 52
  for (const change of [{ index: 'a'.repeat(64) }, { week: 20, combined: 0 }, { revision: 'other' }, { combined: 0 },
    { commodity: 'BARLEY' }, { snapshot: conflict.state.checksum }]) {
    assert.equal(read(replay, { ...joined.sel, ...change }).status, 409);
  }
  assert.equal(read(catalog, { ...basis, region: 'CA-XX' }).status, 404);
  assert.equal(read(replay, { ...date.sel, commodity: 'UNKNOWN' }).status, 404);
});
