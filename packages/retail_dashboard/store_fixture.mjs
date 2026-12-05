import { simulateSpatial } from './whatif_spatial.mjs';

const SEED = 2026;
const END = 240;
const PRODUCTS = [
  { sku: 'VN-BANH-01', name: 'Bánh gạo giòn', zoneId: 'product-featured', unitPriceMinor: 25_000, openingUnits: 4, receivedUnits: 4 },
  { sku: 'VN-GAO-01', name: 'Gạo thơm', zoneId: 'product-essentials', unitPriceMinor: 68_000, openingUnits: 6, receivedUnits: 0 },
  { sku: 'VN-MAT-01', name: 'Mật ong', zoneId: 'product-low', unitPriceMinor: 89_000, openingUnits: 3, receivedUnits: 0 },
];
// These independent aggregate-ledger transactions share the scenario clock with
// the floor. Neither their IDs nor their times describe an individual journey.
const PURCHASES = [
  [42, [[0, 1], [1, 1]]],
  [73, [[1, 1]]],
  [102, [[0, 2], [2, 1]]],
  [120, [[2, 1]]],
  [164, [[0, 1]]],
  [201, [[1, 2], [2, 1]]],
  [233, [[0, 2]]],
];

export function buildUnifiedStoreFixture() {
  const { layout, journeys, spatialSummary, checkoutArrivals } = simulateSpatial({ seed: SEED, horizonSeconds: END, placement: 'front' });
  const scope = { mode: 'SIMULATION', classification: 'SIMULATED_DATA', storeId: 'r12-synthetic-store',
    floorId: 'floor-main', layoutVersion: 'r11-graph-v1', clockId: 'sim-clock-v1', startSeconds: 0, endSeconds: END };
  return {
    scope,
    layout,
    journeys,
    spatialSummary,
    checkoutArrivals: checkoutArrivals.filter(({ arrivalSeconds }) => arrivalSeconds < END),
    placements: PRODUCTS.map(({ sku, zoneId }) => ({ sku, zoneId, fromSeconds: 0, toSeconds: END })),
    commerce: {
      scope: { ...scope },
      products: PRODUCTS.map(({ sku, name }) => ({ sku, name })),
      receipts: PURCHASES.map(([seconds, basket], index) => ({ id: `receipt-${index + 1}`, seconds,
        items: basket.map(([product, quantity]) => {
          const { sku, unitPriceMinor } = PRODUCTS[product];
          return { sku, quantity, unitPriceMinor };
        }) })),
      inventory: PRODUCTS.map(({ sku, openingUnits, receivedUnits }) => ({ sku, openingUnits, receivedUnits })),
    },
  };
}

export function checkoutHandoffSource(fixture) {
  return {
    scope: { ...fixture.scope },
    zoneId: 'checkout',
    seed: SEED,
    placement: 'front',
    coverage: 'COMPLETE_FIXTURE_WINDOW',
    events: fixture.checkoutArrivals,
  };
}
