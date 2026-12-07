import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { startModernFrontend, stopModernFrontendServer } from '../frontend/start.mjs';

const caseQuery = '/store/decision-context.json?mode=SIMULATION&kind=';
const configurationPath = '/store/configuration.json';

test('capstone startup uses a clean configuration root and isolates missing Research, Simulation and Pilot', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'smartstore-release-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { SMARTSTORE_FRONTEND_PORT: '0', SMARTSTORE_DATA_ROOT: root };
  let app;
  const start = () => startModernFrontend({ args: [], env });
  const request = (route, options) => fetch(new URL(route, app.url), options);
  const read = async (route, status = 200) => {
    const response = await request(route);
    assert.equal(response.status, status, route);
    return response.json();
  };

  try {
    app = await start();
    assert.equal(new URL(app.url).hostname, '127.0.0.1');
    assert.match(await (await request('/app/')).text(), /<div id="root">/);
    const port = new URL(app.url).port;
    await assert.rejects(startModernFrontend({ args: [], env: { ...env, SMARTSTORE_FRONTEND_PORT: port } }),
      /already in use/);
    assert.equal((await read('/twin/citic-video.json')).status, 'UNAVAILABLE');
    const research = await read('/store/decision-context.json?mode=RESEARCH&kind=checkout');
    assert.equal(research.status, 'UNAVAILABLE');
    assert.equal('baseline' in research, false);
    const pilot = await read('/store/retail-context.json?mode=RETAIL_PILOT');
    assert.equal(pilot.status, 'UNAVAILABLE');
    assert.equal('sales' in pilot, false);

    const retail = await read('/store/retail-context.json?mode=SIMULATION');
    assert.deepEqual([retail.sales.grossRecordedMinor, retail.sales.transactions, retail.sales.lineCount, retail.sales.units],
      [689000, 7, 10, 13]);
    const checkout = await read(caseQuery + 'checkout');
    assert.deepEqual([checkout.baseline.metrics.completedCount, checkout.candidate.metrics.completedCount], [4, 8]);
    const mat = await read(caseQuery + 'inventory&sku=VN-MAT-01&etaDays=0');
    assert.deepEqual([mat.initialOnHandUnits, mat.baseline.metrics.lostDemandUnits, mat.candidate.metrics.lostDemandUnits], [0, 1, 0]);
    const layout = await read(caseQuery + 'layout');
    assert.deepEqual([layout.baseline.metrics.promotionExposures, layout.candidate.metrics.promotionExposures], [20, 12]);

    const initial = await read(configurationPath);
    assert.equal(initial.revision, 0);
    initial.configuration.zones.find(row => row.id === 'product-featured').bounds[3] = 1.9;
    const saved = await request(configurationPath, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(initial) });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).revision, 1);
    await stopModernFrontendServer(app.server);
    app = await start();
    const reloaded = await read(configurationPath);
    assert.equal(reloaded.revision, 1);
    const behavior = await read('/behavior/analytics.json?mode=SIMULATION&source=r11&layout=saved&revision=1');
    assert.equal(behavior.dwell.zones.find(zone => zone.id === 'product-featured').observedSeconds, 0);
    const revisedRetail = await read('/store/retail-context.json?mode=SIMULATION&layout=saved&revision=1');
    assert.equal(revisedRetail.compatibility.status, 'INCOMPATIBLE');
    assert.equal(revisedRetail.sales.grossRecordedMinor, 689000);
    await read(caseQuery + 'layout&layout=saved&revision=1', 409);
    await read('/store/retail-context.json?mode=SIMULATION&layout=saved&revision=0', 409);
  } finally {
    if (app?.server.listening) await stopModernFrontendServer(app.server);
  }
});
