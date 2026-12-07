import { summarizeCompatibleCommerce } from './store_context.mjs';

// The synthetic report uses the existing product display's low-stock cutoff.
const lowStockThreshold = 2;

function readStock(fixture, throughSeconds) {
  try {
    const ledger = summarizeCompatibleCommerce(fixture);
    const stockBySku = new Map(fixture.commerce.inventory.map(row => [row.sku, row]));
    return { status: 'AVAILABLE', throughSeconds, rows: ledger.rows.map(({ sku, name, unitsSold, endingStock }) => {
      const { openingUnits, receivedUnits } = stockBySku.get(sku);
      const status = endingStock === 0 ? 'STOCKOUT' : endingStock <= lowStockThreshold ? 'LOW_STOCK' : 'IN_STOCK';
      return { sku, name, openingUnits, receivedUnits, soldUnits: unitsSold, onHandUnits: endingStock, status };
    }) };
  } catch {
    return { status: 'UNAVAILABLE', throughSeconds: null, rows: [], reason: 'Kho chưa có số dư đủ điều kiện.' };
  }
}

export function readRetailSales(fixture, { start, end }) {
  const ledger = summarizeCompatibleCommerce(fixture, { reconcileInventory: false });
  const { startSeconds, endSeconds } = fixture.scope;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < startSeconds || start >= end || end > endSeconds) {
    throw new RangeError('Sales window is outside the R12 receipt clock');
  }

  const salesBySku = new Map(ledger.rows.map(({ sku, name }) => [
    sku, { sku, name, units: 0, revenueMinor: 0 },
  ]));
  let transactions = 0;
  let lineCount = 0;
  let units = 0;
  let grossRecordedMinor = 0;
  for (const { seconds, items } of fixture.commerce.receipts) {
    if (seconds < start || seconds >= end) continue;
    transactions += 1;
    lineCount += items.length;
    for (const { sku, quantity, unitPriceMinor } of items) {
      const row = salesBySku.get(sku);
      const value = quantity * unitPriceMinor;
      row.units += quantity;
      row.revenueMinor += value;
      units += quantity;
      grossRecordedMinor += value;
    }
  }
  if (!Number.isSafeInteger(units)) throw new RangeError('Sales units exceed the safe integer range');

  return {
    status: 'AVAILABLE',
    grossRecordedMinor,
    netMinor: null,
    discountsMinor: null,
    refundsMinor: null,
    taxMinor: null,
    transactions,
    lineCount,
    units,
    avgRecordedTicketMinor: transactions ? Math.round(grossRecordedMinor / transactions) : null,
    rows: [...salesBySku.values()],
    inventory: readStock(fixture, endSeconds),
  };
}
