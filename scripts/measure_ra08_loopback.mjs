// Read-only local measurements. Browser rendering and review writes are measured separately.
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import { performance } from 'node:perf_hooks';

const [origin, phase, out] = process.argv.slice(2);
const url = new URL(origin);
if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port
    || url.origin !== origin || !['RA07_LIVE_BASELINE', 'RA08_FINAL'].includes(phase) || !out) {
  throw new Error('Usage: node scripts/measure_ra08_loopback.mjs http://127.0.0.1:PORT RA07_LIVE_BASELINE|RA08_FINAL OUT');
}
const endpoints = {
  shell_html: '/app/?source=RESEARCH',
  research_overview: '/retailaction/overview.json',
  research_sample_000002: '/retailaction/sample.json?split=validation&sample=000002&model=masked_mean_pair',
  simulation_checkout_calculation: '/store/scenario.json?kind=checkout&counters=3&serviceSeconds=45',
};
const rows = {};
for (const [name, endpoint] of Object.entries(endpoints)) {
  const samples = [];
  for (let iteration = 0; iteration < 6; iteration++) {
    const start = performance.now();
    const response = await fetch(new URL(endpoint, origin), { signal: AbortSignal.timeout(5000), redirect: 'error' });
    const received = await response.arrayBuffer();
    const wall_ms = performance.now() - start;
    if (!response.ok) throw new Error(name + ': HTTP ' + response.status);
    if (name === 'simulation_checkout_calculation') {
      const body = JSON.parse(Buffer.from(received));
      if (body.scope.classification !== 'SIMULATED_DATA' || body.baseline.metrics.waitingAtHorizon !== 18
          || body.alternative.metrics.waitingAtHorizon !== 8) throw new Error('Scenario scope or result drift');
    }
    samples.push({ wall_ms, status: response.status, bytes: received.byteLength });
  }
  const selected = samples.slice(1).map(row => row.wall_ms).sort((a, b) => a - b);
  rows[name] = { endpoint, warmup: samples[0], samples: samples.slice(1),
    minimum_ms: selected[0], median_ms: selected[2], maximum_ms: selected.at(-1) };
}
await writeFile(out, JSON.stringify({
  asset_class: 'real', phase, origin, recorded_utc: new Date().toISOString(),
  method: 'Sequential GET, one observed warm-up excluded from aggregate; five measurements per endpoint. performance.now from before fetch to complete body read, before JSON parse. Node default connection reuse. Scenario computes an existing synthetic fixture server-side and timing includes loopback and serialization. No thresholds.',
  environment: { platform: process.platform, release: os.release(), arch: process.arch,
    node: process.version, cpu: os.cpus()[0]?.model, total_memory_bytes: os.totalmem(),
    free_memory_bytes_at_end: os.freemem() },
  scope: 'Local HTTP only. Browser paint, media readiness, startup and review save are separate measurements.',
  rows,
}, null, 2) + '\n', { flag: 'wx' });
