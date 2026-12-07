import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { serveFaultFixture } from '../scripts/serve_ra08_fault_fixture.mjs';

test('synthetic fault harness injects only declared loopback routes and resets by explicit case', async () => {
  const fixture = await serveFaultFixture(0);
  const request = (suffix, options) => fetch(fixture.origin + suffix, options);
  const activate = async name => assert.equal((await request('/app/?fixture=' + name)).status, 200);
  const sample = '/retailaction/sample.json?split=validation&sample=000002&model=masked_mean_pair';
  const query = '?split=validation&sample=000002&model=masked_mean_pair';
  try {
    await activate('healthy');
    const baseline = await (await request(sample)).text();
    assert.ok(JSON.parse(baseline).prediction.events.length);
    assert.equal((await request('/app/?fixture=bad')).status, 400);
    assert.equal((await request('/app/?fixture=review503', { headers: { Origin: 'http://localhost:1' } })).status, 403);
    assert.equal((await request('/retailaction/reviews.json' + query)).status, 200);
    await activate('review503');
    for (const endpoint of ['/retailaction/reviews.json', '/retailaction/review-summary.json']) {
      const unavailable = await request(endpoint + query);
      assert.equal(unavailable.status, 503);
      assert.equal((await unavailable.json()).status, 'REVIEW_STORE_UNAVAILABLE');
    }
    assert.equal(await (await request(sample)).text(), baseline);
    await activate('network');
    await assert.rejects(request(sample));
    await activate('slow');
    const start = performance.now();
    assert.equal(await (await request(sample)).text(), baseline);
    assert.ok(performance.now() - start >= 700);
    await activate('conflict');
    const params = { method: 'POST', headers: { Origin: fixture.origin, 'Content-Type': 'application/json' }, body: '{}' };
    const conflict = await request('/retailaction/reviews', params);
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).status, 'VERSION_CONFLICT');
    assert.equal((await request('/retailaction/reviews', params)).status, 400);
    await activate('healthy');
    assert.equal(await (await request(sample)).text(), baseline);
  } finally {
    await fixture.close();
  }
});
