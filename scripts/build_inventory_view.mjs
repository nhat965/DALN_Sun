// Stream only derived listing fields. No model fitting, outcomes, source paths or database writes.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { deflateRawSync } from 'node:zlib';
import { shiftDay, dayDistance } from '../packages/contracts/inventory_source.mjs';
import { listingFields, viewContract } from '../packages/retail_dashboard/inventory_views.mjs';
import { inventoryWindow } from '../packages/retail_dashboard/inventory_ledger.mjs';
import { openInventory, replayProduct, storeSnapshot } from '../packages/retail_dashboard/inventory_store.mjs';

const reader = openInventory('test-shop');
try {
  const contract = viewContract(reader);
  const { first, last, products } = contract.summary;
  console.log(JSON.stringify(contract));
  if (process.argv[2] === 'build') {
    const size = dayDistance(first, last) / reader.cadence + 1;
    assert(size <= 256 && size * products <= 500_000);
    const weeks = Array.from({ length: size }, (_, i) => ({
      date: shiftDay(first, i * reader.cadence), rows: [],
    }));
    for (const record of reader.catalog('SHOP', last)) {
      let i = 0;
      for (const { state } of replayProduct(reader, record, first, last)) {
        assert.equal(state.businessDate, weeks[i].date);
        weeks[i++].rows.push(listingFields(state));
      }
      assert.equal(i, size);
    }
    const trend = [];
    for (const [i, { date, rows }] of weeks.entries()) {
      assert.equal(rows.length, products);
      trend.push({ date, products, observed: rows.filter(r => r.onHand !== null).length,
        zero: rows.filter(r => r.onHand === 0).length });
      if (trend.length > inventoryWindow) trend.shift();
      const view = { products: rows, trend };
      if ([0, inventoryWindow, size - 1].includes(i)) assert.deepEqual(view, storeSnapshot(reader, 'SHOP', date));
      const bytes = deflateRawSync(JSON.stringify(view), { level: 4 });
      if (!process.stdout.write(date + ' ' + bytes.toString('base64') + '\n')) await once(process.stdout, 'drain');
    }
    assert(reader.unchanged());
  } else assert.equal(process.argv[2], 'contract');
} finally { reader.close(); }
