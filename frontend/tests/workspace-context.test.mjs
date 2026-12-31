import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAnalytics, knownRoute, makeWorkspaceUrl, readWorkspace } from '../src/workspaceContext.ts';

const url = relative => new URL(relative, 'http://127.0.0.1:18767/app/');

test('public retail route drops geometry, cameras, pilot and synthetic selections', () => {
  for (const dataset of ['citic', 'site03']) {
    const input = url('?source=RETAIL_PILOT&dataset=' + dataset + '&camera=HallWide&frame=2&zone=Z&sku=SKU#intelligence');
    const state = readWorkspace(input);
    assert.equal(knownRoute(state.route), true);
    assert.equal(state.mode, 'RESEARCH');
    assert.equal(state.dataset, undefined);
    assert.equal(state.selected, null);
    assert.equal(makeWorkspaceUrl(input, state).search, '?source=RESEARCH');
  }
});

test('product URL restores simulation analytics and per-decision parameters', () => {
  const original = url('?start=0&end=120&layout=saved&revision=1&zone=product-low&sku=VN-MAT-01&inventory.sku=VN-MAT-01&inventory.etaDays=0&checkout.counters=1&checkout.serviceSeconds=35#what-if-inventory');
  const state = readWorkspace(original);
  assert.deepEqual(state.analytics, { start: 0, end: 120, layout: 'saved', revision: 1, zone: 'product-low', sku: 'VN-MAT-01' });
  assert.deepEqual(state.selected, { kind: 'sku', id: 'VN-MAT-01', source: 'synthetic' });
  assert.deepEqual(state.decisions.inventory, { sku: 'VN-MAT-01', etaDays: '0' });
  const roundTrip = makeWorkspaceUrl(original, state);
  assert.deepEqual(readWorkspace(roundTrip), state);
  assert.equal(roundTrip.searchParams.get('checkout.serviceSeconds'), '35');
});

test('research URL carries its camera and native frame range without synthetic context or track IDs', () => {
  const original = url('?source=RESEARCH&dataset=citic&camera=HallWide&frame=261&start=259&end=264&zone=HA3&sku=VN-MAT-01#twin');
  const state = readWorkspace(original);
  assert.deepEqual(state.analytics, initialAnalytics);
  assert.deepEqual(state.research, { camera: 'HallWide', frame: 261, start: 259, end: 264, zone: 'HA3' });
  const serialized = makeWorkspaceUrl(original, { ...state, selected: { kind: 'track', id: 'HallWide:local-7', source: 'real' } });
  assert.equal(serialized.searchParams.get('frame'), '261');
  assert.equal(serialized.searchParams.has('sku'), false);
  assert.ok(!serialized.href.includes('local-7'));
  assert.equal(readWorkspace(url('?source=RESEARCH#twin')).dataset, 'citic');
  assert.equal(readWorkspace(url('?source=RESEARCH&dataset=site03#twin')).dataset, 'site03');
});

test('invalid ranges and repeated filters fall back by scope; unknown routes surface independently', () => {
  const state = readWorkspace(url('?start=250&end=0&zone=foo&zone=bar&layout=other#retail'));
  assert.equal(state.invalid, true);
  assert.deepEqual(state.analytics, initialAnalytics);
  assert.equal(knownRoute('imaginary-route'), false);
  assert.equal(knownRoute('what-if-replay-layout'), true);
  const pilot = readWorkspace(url('?source=RETAIL_PILOT&dataset=citic&camera=HallWide&start=95&zone=HA3#overview'));
  assert.equal(pilot.mode, 'RETAIL_PILOT');
  assert.equal(pilot.dataset, undefined);
  assert.deepEqual(pilot.analytics, initialAnalytics);
  assert.equal(pilot.selected, null);
});

test('reconstructed twin forces Site03 Research and clears stale workspace scope', () => {
  const original = url('?source=RETAIL_PILOT&dataset=citic&camera=HallWide&frame=261&zone=HA3&sku=VN-MAT-01#twin-reconstructed');
  const state = readWorkspace(original);
  assert.equal(state.mode, 'RESEARCH');
  assert.equal(state.dataset, 'site03');
  assert.deepEqual(state.analytics, initialAnalytics);
  assert.deepEqual(state.research, readWorkspace(url('#twin-reconstructed')).research);
  assert.equal(state.selected, null);
  assert.equal(state.invalid, false);
  const serialized = makeWorkspaceUrl(original, state);
  assert.equal(serialized.search, '?source=RESEARCH&dataset=site03');
});

test('semantic twin scopes stale workspace links to Site03 without carrying research selections', () => {
  const original = url('?source=RETAIL_PILOT&dataset=citic&camera=HallWide&frame=261&zone=HA3&sku=VN-MAT-01#twin-semantic');
  const state = readWorkspace(original);
  assert.equal(knownRoute('twin-semantic'), true);
  assert.equal(state.mode, 'RESEARCH');
  assert.equal(state.dataset, 'site03');
  assert.equal(state.selected, null);
  assert.deepEqual(state.research, readWorkspace(url('#twin-semantic')).research);
  assert.equal(makeWorkspaceUrl(original, state).search, '?source=RESEARCH&dataset=site03');
});
