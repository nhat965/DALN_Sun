// Only the shared daily projection can assign the original work ranks.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { deflateRawSync } from 'node:zlib';
import { shiftDay } from '../packages/contracts/inventory_source.mjs';
import { openInventory } from '../packages/dataset_manifest/inventory_reader.mjs';
import { liveFrame, queueContract } from '../packages/retail_dashboard/inventory_queue_view.mjs';

const [dataset, command] = process.argv.slice(2);
const reader = openInventory(dataset);
try {
  const contract = queueContract(reader);
  console.log(JSON.stringify(contract));
  if (command === 'build') {
    const start = performance.now();
    let days = 0, tasks = 0, rss = 0, products = 0;
    for (const { store, first } of reader.stores) {
      for (let date = reader.summary.last; date >= first; date = shiftDay(date, -1)) {
        const frame = liveFrame(reader, store, date);
        const bytes = deflateRawSync(JSON.stringify({ store, ...frame }), { level: 4 });
        assert.ok(bytes.length <= 1_000_000);
        if (!process.stdout.write(store + ' ' + date + ' ' + bytes.toString('base64') + '\n')) await once(process.stdout, 'drain');
        days++;
        tasks += frame.jobs.length;
        rss += process.memoryUsage.rss();
      }
      products += reader.catalog(store, reader.summary.last).length;
      assert.ok(reader.unchanged());
      console.error(dataset, store, days, 'store-days', tasks, 'due', Math.round((performance.now()-start)/1000), 's');
    }
    assert.equal(products, reader.summary.pairs);
    const cpu = process.cpuUsage();
    console.log(JSON.stringify({ days, tasks, seconds: (performance.now()-start)/1000,
      cpuSeconds: (cpu.system+cpu.user)/1e6, peakRSS: process.resourceUsage().maxRSS * 1024, meanRSS: Math.round(rss/days) }));
  } else assert.equal(command, 'contract');
} finally { reader.close(); }
