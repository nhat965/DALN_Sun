const PRODUCTS = [
  { sku: 'VN-BANH-01', name: 'Bánh gạo giòn', group: 'Đồ ăn nhẹ' },
  { sku: 'VN-TRA-01', name: 'Trà xanh', group: 'Đồ uống' },
  { sku: 'VN-GAO-01', name: 'Gạo thơm', group: 'Thiết yếu' },
  { sku: 'VN-DAU-01', name: 'Dầu ăn', group: 'Thiết yếu' },
  { sku: 'VN-MAT-01', name: 'Mật ong', group: 'Đặc sản' },
  { sku: 'VN-CAFE-01', name: 'Cà phê rang', group: 'Đồ uống' },
];
const PRICES = [25000, 18000, 68000, 49000, 89000, 75000];
const dateOf = day => `2026-01-${String(day).padStart(2, '0')}`;
const timestamp = (day, hour) => `${dateOf(day)}T${String(hour).padStart(2, '0')}:00:00Z`;
const line = (item, quantity, discountMinor = 0) => ({
  sku: PRODUCTS[item].sku, quantity, unitPriceMinor: PRICES[item], discountMinor,
});

export function makeCommerceFixture() {
  const days = Array.from({ length: 28 }, (_, index) => index + 1);
  const receipts = [];
  for (const day of days) {
    if (day === 8) continue;
    receipts.push({ id: `sale-${day}-a`, timestamp: timestamp(day, 10), status: 'SALE', lines: [
      line(0, 2 + day % 4, day % 5 === 0 ? 5000 : 0), line(1, 1 + day % 3),
    ] });
    const rotating = 2 + day % 4;
    receipts.push({ id: `sale-${day}-b`, timestamp: timestamp(day, 15), status: 'SALE', lines: [
      line(rotating, 1 + day % 3),
    ] });
  }
  receipts.push(
    { id: 'refund-6', timestamp: timestamp(6, 16), status: 'REFUND', originalReceiptId: 'sale-2-a', lines: [line(0, 1)] },
    { id: 'cancel-12', timestamp: timestamp(12, 9), status: 'CANCELED', lines: [line(0, 12), line(2, 4)] },
    { id: 'refund-22', timestamp: timestamp(22, 16), status: 'REFUND', originalReceiptId: 'sale-16-b', lines: [line(2, 2)] },
  );
  const openingUnits = [85, 60, 20, 16, 15, 16];
  const thresholds = [18, 12, 8, 7, 5, 8];
  return {
    schemaVersion: 1,
    scope: { id: 'retail-commerce-simulation-v1', storeId: 'simulated-store', mode: 'SIMULATION',
      classification: 'SIMULATED_DATA', currency: 'VND', timeZone: 'UTC', start: timestamp(1, 0), end: timestamp(29, 0) },
    coverage: days.map(day => ({ date: dateOf(day), complete: true })),
    catalog: PRODUCTS.map(product => ({ ...product })),
    receipts,
    inventory: {
      opening: PRODUCTS.map(({ sku }, index) => ({ sku, onHand: openingUnits[index], threshold: thresholds[index] })),
      events: [
        { id: 'restock-13', timestamp: timestamp(13, 8), sku: PRODUCTS[0].sku, kind: 'RESTOCK', quantity: 12 },
        { id: 'restock-23', timestamp: timestamp(23, 8), sku: PRODUCTS[1].sku, kind: 'RESTOCK', quantity: 6 },
        { id: 'incoming-28-a', timestamp: timestamp(28, 18), sku: PRODUCTS[4].sku, kind: 'INCOMING', quantity: 3 },
        { id: 'incoming-28-b', timestamp: timestamp(28, 18), sku: PRODUCTS[0].sku, kind: 'INCOMING', quantity: 10 },
      ],
    },
  };
}
