import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
      const { productId, channelId, categoryId, inventoryStatus, sourceQuality, onHand, knownSales: sales, issues,
        forecast: { threshold, velocity, expectedShortfall, shortfallShare, coveragePeriods }, ageDays,
        stablePeriods, businessDate, cadenceDays } = s;
      return { productId, channelId, categoryId, inventoryStatus, sourceQuality, onHand, sales, issues,
        threshold, velocity, expectedShortfall, shortfallShare, coveragePeriods, ageDays, stablePeriods, businessDate, cadenceDays };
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
    results.push(measurement);
    console.log(measurement);
  } finally { reader.close(); }
}
writeFileSync(join(defaultStudy(), 'projection.json'), JSON.stringify(results, null, 2));
