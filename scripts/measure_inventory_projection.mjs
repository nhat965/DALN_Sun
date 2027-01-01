import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listingFields, openShopView } from '../packages/retail_dashboard/inventory_views.mjs';
import { openInventory, replayProduct, storeSnapshot, defaultStudy } from '../packages/retail_dashboard/inventory_store.mjs';

const digest = v => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const results = [];
for (const dataset of ['set-c', 'set-d', 'set-a', 'test-shop']) {
  const reader = openInventory(dataset);
  try {
    const day = reader.summary.last, store = reader.stores.toSorted((a, b) => b.products - a.products)[0].store;
    const start = performance.now();
    const detail = reader.catalog(store, day).map(r => {
      const { state: s } = replayProduct(reader, r, day, day).next().value;
      return listingFields(s);
    });
    const baselineMs = performance.now() - start;
    const samples = [];
    for (let i = 0; i < 21; i++) {
      const t = performance.now();
      const { products } = storeSnapshot(reader, store, day);
      samples.push(performance.now() - t);
      assert.deepEqual(products, detail);
    }
    const warm = samples.slice(1).sort((a, b) => a - b);
    const measurement = { dataset, day, store, n: detail.length, indexSha256: reader.sha256, baselineMs,
      firstCompactMs: samples[0], warmN: warm.length, p50Ms: warm[9], p95Ms: warm[18], listingSha256: digest(detail) };
    if (dataset === 'test-shop') {
      const view = openShopView(defaultStudy(), reader);
      try {
        const times = [];
        for (let i = 0; i <= 20; i++) {
          const t = performance.now();
          const listing = view.at(day);
          times.push(performance.now() - t);
          assert.deepEqual(listing.products, detail);
          assert.equal(listing.trend.at(-1).date, day);
        }
        const sorted = times.slice(1).sort((a, b) => a-b);
        measurement.view = { sha256: view.sha256, firstMs: times[0], warmN: sorted.length,
          p50Ms: sorted[9], p95Ms: sorted[18], sameProducts: true };
      } finally { view.close(); }
    }
    results.push(measurement);
    console.log(measurement);
  } finally { reader.close(); }
}
writeFileSync(join(defaultStudy(), 'projection.json'), JSON.stringify(results, null, 2));
