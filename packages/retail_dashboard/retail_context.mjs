import { computeBehavior } from '../spatial_foundation/behavior_metrics.mjs';
import { demoStoreConfiguration } from './store_camera_registration.mjs';
import { readStoreConfiguration } from './store_configuration_api.mjs';
import { buildUnifiedStoreFixture } from './store_fixture.mjs';
import { simulationBehaviorInput } from './simulated_behavior.mjs';
import { readRetailSales } from './retail_sales.mjs';
import { retailForecast } from './retail_forecast.mjs';

export const retailContextPath = '/store/retail-context.json';
const fixtureId = 'r11-graph-v1-seed-2026-front';
const placementRevision = 'r12-static-placements-v1';
const fullCoverage = 'COMPLETE_FIXTURE_WINDOW';
const fixtureConfiguration = demoStoreConfiguration();
const allowable = new Set(['mode', 'store', 'floor', 'start', 'end', 'layout', 'revision', 'sku', 'zone', 'clock', 'fixture', 'currency', 'unit']);
const dimensions = ['mode', 'classification', 'storeId', 'floorId', 'fixtureRevision', 'layoutVersion', 'layoutRevision',
  'placementRevision', 'clockId', 'timeUnit', 'start', 'end', 'coordinateRef', 'quantityUnit', 'currency', 'coverage'];

export function checkRetailCompatibility(behavior, commerce) {
  const mismatches = new Set(dimensions.filter(key => behavior?.[key] == null || commerce?.[key] == null || behavior[key] !== commerce[key]));
  const supportedClock = behavior?.timebase?.numerator === 1 && behavior?.timebase?.denominator === 1 &&
    commerce?.timebase?.numerator === 1 && commerce?.timebase?.denominator === 1;
  if (!supportedClock) mismatches.add('timebase');
  const supported = { mode: 'SIMULATION', classification: 'synthetic', fixtureRevision: fixtureId,
    storeId: fixtureConfiguration.store.id, floorId: fixtureConfiguration.floor.id,
    layoutVersion: fixtureConfiguration.floor.layoutVersion, coordinateRef: fixtureConfiguration.floor.coordinateRef,
    layoutRevision: 0, placementRevision, clockId: 'sim-clock-v1', timeUnit: 'elapsed-second',
    quantityUnit: 'items', currency: 'VND', coverage: fullCoverage };
  for (const [key, value] of Object.entries(supported)) {
    if (behavior?.[key] !== value || commerce?.[key] !== value) mismatches.add(key);
  }
  if (!Number.isSafeInteger(behavior?.start) || behavior.start < 0) mismatches.add('start');
  if (!Number.isSafeInteger(behavior?.end) || behavior.end <= behavior.start || behavior.end > 240) mismatches.add('end');
  return { status: mismatches.size ? 'INCOMPATIBLE' : 'AVAILABLE', mismatches: [...mismatches] };
}

/** A product in multiple zones stays in store totals and is left unallocated. */
export function associateSkuSales(rows, placements) {
  return rows.map(row => {
    const matches = placements.filter(placement => placement.sku === row.sku);
    const zoneIds = [...new Set(matches.map(row => row.zoneId))];
    return { sku: row.sku, zoneId: zoneIds.length === 1 ? zoneIds[0] : null, shelfIds: matches.map(row => row.shelfId),
      status: !zoneIds.length ? 'UNMAPPED' : zoneIds.length > 1 ? 'AMBIGUOUS_ZONE' : 'MAPPED',
      shelfAttribution: matches.length > 1 ? 'AMBIGUOUS' : matches.length === 1 ? 'AVAILABLE' : 'UNAVAILABLE',
      units: row.units, revenueMinor: row.revenueMinor };
  });
}

function qualifiedPlacements(fixture, config, window) {
  const lookup = new Map(config.zones.map(zone => [zone.id, zone]));
  return fixture.placements.flatMap(placement => {
    const { sku, zoneId, fromSeconds, toSeconds } = placement;
    if (lookup.get(zoneId)?.kind !== 'product' || !Number.isSafeInteger(fromSeconds) || !Number.isSafeInteger(toSeconds) ||
        fromSeconds > window.start || toSeconds < window.end) return [];
    return config.shelves.filter(shelf => shelf.zoneId === zoneId && shelf.sku === sku).map(shelf => ({
      sku, zoneId, shelfId: shelf.id, shelfName: shelf.name, fromSeconds, toSeconds, placementRevision, layoutRevision: 0,
      status: 'ACTIVE', provenance: 'synthetic',
    }));
  });
}

export function buildRetailContext(fixture, snapshot, { start, end, zone, sku, layout }) {
  const behaviorInput = simulationBehaviorInput(fixture, snapshot);
  const result = computeBehavior(behaviorInput, { start, end, cellSize: 1 });
  const { scope } = fixture;
  const commerceScope = { mode: scope.mode, classification: 'synthetic', storeId: scope.storeId, floorId: scope.floorId,
    fixtureRevision: fixtureId, layoutVersion: scope.layoutVersion, layoutRevision: 0, placementRevision, clockId: scope.clockId,
    start, end, timebase: { numerator: 1, denominator: 1 }, timeUnit: 'elapsed-second', coordinateRef: fixtureConfiguration.floor.coordinateRef,
    quantityUnit: 'items', currency: 'VND', coverage: fullCoverage };
  const behaviorScope = { mode: result.scope.mode, classification: result.scope.classification, storeId: result.scope.siteId,
    floorId: result.scope.floorId, fixtureRevision: result.scope.sourceRevision, layoutVersion: result.scope.layoutVersion,
    layoutRevision: result.scope.layoutRevision, placementRevision: snapshot.revision === 0 ? placementRevision : null,
    clockId: result.scope.sourceClock, start: result.window.start, end: result.window.end, timebase: result.scope.timebase,
    timeUnit: 'elapsed-second', coordinateRef: result.scope.coordinateRef, quantityUnit: 'items', currency: 'VND',
    coverage: result.quality.processedFrames === end - start ? fullCoverage : 'INCOMPLETE' };
  const compatibility = checkRetailCompatibility(behaviorScope, commerceScope);
  const sales = readRetailSales(fixture, { start, end });
  const placements = qualifiedPlacements(fixture, fixtureConfiguration, { start, end });
  const mapping = associateSkuSales(sales.rows, placements);
  const joined = compatibility.status === 'AVAILABLE';
  const zones = result.dwell.zones.map(row => {
    const related = joined ? mapping.filter(placement => placement.zoneId === row.id) : [];
    return { id: row.id, label: row.label, validSamples: row.validSamples, visits: row.visits.length, dwellSeconds: row.observedSeconds,
      associationStatus: !joined ? 'INCOMPATIBLE' : related.length ? 'AVAILABLE' : 'UNAVAILABLE', skus: related.map(item => item.sku),
      associatedSkuSalesMinor: related.length ? related.reduce((total, item) => total + item.revenueMinor, 0) : null };
  });
  const catalog = sales.rows.map(row => ({ ...row, category: null, placement: mapping.find(item => item.sku === row.sku),
    shelves: placements.filter(item => item.sku === row.sku).map(({ shelfId, shelfName }) => ({ id: shelfId, name: shelfName })),
    inventory: sales.inventory.rows.find(item => item.sku === row.sku) ?? null,
    forecast: availableForecast(fixture, row.sku, sales.inventory.status) }));
  const queue = result.capabilities.queue;
  const { inventory, ...pos } = sales;
  return { schemaVersion: 1, metricVersion: '1.0.0', status: 'AVAILABLE', mode: 'SIMULATION', provenance: 'synthetic', layout,
    selected: { zone: zone ?? null, sku: sku ?? null }, scope: commerceScope, behaviorScope, compatibility,
    sources: { behavior: result.scope.artifact, pos: 'R12_SYNTHETIC_POS', inventory: 'R12_SYNTHETIC_WINDOW_BALANCE', placement: placementRevision,
      forecast: 'SYNTHETIC_DAILY_POS_AND_ETA' },
    behavior: { status: result.status, metricVersion: result.metricVersion, map: result.map, heatmap: result.heatmap,
      layoutOperation: 'RECLASSIFICATION', trajectoriesRegenerated: false,
      coverage: { processedSamples: result.quality.processedFrames, expectedSamples: result.quality.expectedFrames },
      occupancy: result.occupancy, arrivals: result.capabilities.footfall.arrivals, dwellSeconds: result.dwell.seconds,
      zones, transitions: result.transitions.edges },
    sales: { ...pos, categoryStatus: 'UNAVAILABLE' }, inventory, catalog, placements,
    mapping: { skuCount: mapping.length, mapped: mapping.filter(row => row.status === 'MAPPED').length,
      unmapped: mapping.filter(row => row.status === 'UNMAPPED').length, ambiguous: mapping.filter(row => row.status === 'AMBIGUOUS_ZONE').length,
      unallocatedMinor: mapping.filter(row => row.status !== 'MAPPED').reduce((total, row) => total + row.revenueMinor, 0),
      associatedMinor: mapping.filter(row => row.status === 'MAPPED').reduce((total, row) => total + row.revenueMinor, 0),
      scope: 'FIXTURE_LAYOUT_REVISION_0' },
    checkout: { status: 'FIXTURE_ONLY', startSeconds: scope.startSeconds, throughSeconds: scope.endSeconds,
      layoutRevision: 0, zoneId: queue.comparison.source.zoneId, arrivals: queue.checkoutArrivals, bins: queue.comparison.arrivals.bins,
      baseline: queue.comparison.baseline, alternative: queue.comparison.alternative, assumptions: queue.comparison.assumptions },
    conversion: { status: 'NOT_APPLICABLE' }, behaviorForecast: { status: 'NOT_READY' },
  };
}

function availableForecast(fixture, sku, stockStatus) {
  if (stockStatus !== 'AVAILABLE') return { status: 'UNAVAILABLE', reason: 'Chưa có số dư đầu kỳ đủ điều kiện.' };
  try { return retailForecast(fixture, sku); }
  catch { return { status: 'UNAVAILABLE', reason: 'Thiếu lịch sử hoặc chuyến hàng cùng SKU và kỳ nghiệp vụ.' }; }
}

const unsigned = value => /^[0-9]{1,15}$/u.test(value);
const reply = (status, body) => ({ status, body });
const invalid = message => reply(400, { status: 'INVALID_INPUT', message });

export function createRetailContextQuery(dataRoot, fixture = buildUnifiedStoreFixture()) {
  return raw => {
    if (raw.length > 512) return invalid('Bộ lọc vượt giới hạn.');
    const query = new URLSearchParams(raw);
    const keys = [...query.keys()];
    if (new Set(keys).size !== keys.length || keys.some(key => !allowable.has(key))) return invalid('Bộ lọc không được hỗ trợ.');
    const { mode, store, floor, clock, fixture: revisionId, currency, unit, layout = 'fixture', revision, zone, sku } = Object.fromEntries(query);
    if (mode === 'RESEARCH' || mode === 'RETAIL_PILOT') return reply(200, { schemaVersion: 1, mode, status: 'UNAVAILABLE',
      message: mode === 'RESEARCH' ? 'Nguồn nghiên cứu chưa có dữ liệu bán hàng cùng địa điểm.' : 'Cửa hàng pilot chưa kết nối.' });
    if (mode !== 'SIMULATION' || !['fixture', 'saved'].includes(layout)) return invalid('Chọn chế độ và bố trí được hỗ trợ.');
    for (const [actual, expected] of [[store, fixture.scope.storeId], [floor, fixture.scope.floorId], [clock, fixture.scope.clockId],
      [revisionId, fixtureId], [currency, 'VND'], [unit, 'items']]) {
      if (actual !== undefined && actual !== expected) return reply(409, { status: 'INCOMPATIBLE', message: 'Khoá nguồn, đồng hồ hoặc đơn vị ngoài phạm vi fixture.' });
    }
    const low = query.get('start') ?? '0';
    const high = query.get('end') ?? String(fixture.scope.endSeconds);
    if (![low, high].every(unsigned) || Number(low) >= Number(high) || Number(high) > fixture.scope.endSeconds ||
      (revision !== undefined && !unsigned(revision))) return invalid('Cửa sổ hoặc phiên bản nằm ngoài phạm vi nguồn.');
    try {
      if (sku !== undefined && Array.isArray(fixture.commerce?.products) &&
          !fixture.commerce.products.some(row => row.sku === sku)) return invalid('SKU không có trong danh mục.');
      const selected = layout === 'saved' ? readStoreConfiguration(dataRoot) : { revision: 0, configuration: fixtureConfiguration };
      if (revision !== undefined && Number(revision) !== selected.revision) return reply(409, { status: 'INCOMPATIBLE', message: 'Phiên bản bố trí không trùng. Tải lại dữ liệu.' });
      if (zone !== undefined && !selected.configuration.zones.some(row => row.id === zone)) return invalid('Khu vực ngoài bố trí đã chọn.');
      return reply(200, buildRetailContext(fixture, selected, { start: Number(low), end: Number(high), zone, sku, layout }));
    } catch {
      return reply(503, { schemaVersion: 1, status: 'UNAVAILABLE', message: 'Nguồn nghiệp vụ đang thiếu hoặc không qua kiểm tra.' });
    }
  };
}
