import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { buildModernData } from '../packages/retail_dashboard/modern_data.mjs';
import { buildUnifiedStoreFixture } from '../packages/retail_dashboard/store_fixture.mjs';

// UTF-8 JSON responses from the accepted Visual Intelligence server and scenario-detail reader.
const reference = {
  '/store/context.json': '970bd5b8d828b28905b4c2498bd7095cd0ea591616919e4e30fb8a2327fc4f80',
  '/store/command.json': '0ca27c08cb6e2a717f83fd7a54fb98745875e5a32277acc61b72a577c30bfac3',
  '/store/display-geometry.json': 'dd1b5e6c60939fecae2cc7d87f82a153957d0c8d07407cb0b24258288563c485',
  '/store/spatial-view.json': '5c8cee89b4e68b96e0a3813d5d723b61c0f31dbc2a0beae7fbf02e995f1d2842',
  '/store/checkout.json?counters=3&serviceSeconds=60': '8757c329b8b867602b9275e054386d9fcc2d8b2104506c24758f8d15a302569f',
  '/store/scenario.json?kind=checkout&counters=3&serviceSeconds=60': 'a1455eb2788d53a0ec26dff98a79234c0d084fd521b4ecb4afd1c2a82cfd3687',
  '/store/scenario.json?kind=layout&placement=rear': 'b1076db0d404a27e39bf6e1494075afa48c5f8b21ee536a491215de3a7889cc5',
  '/store/scenario.json?kind=inventory': '5d108dc37d8c393a8fec94b05be20e5922c729830525ae1d4907b0d54a30bd54',
  '/app/api/scenario-detail.json?kind=checkout&counters=3&serviceSeconds=60': 'd9f3e6b0ae3412f7e5dad71303eecca04c2b74ca8b8e9de6fbc7f25fffda9327',
  '/app/api/scenario-detail.json?kind=layout&placement=rear': 'c3b73fb2ce6310caecfe33492993f46ba6b48c02027178b88a89f82ea822ac13',
};

test('Visual Intelligence payloads match the accepted numerical and presentation data', () => {
  const { assets, handleQuery } = buildModernData();
  for (const [url, expected] of Object.entries(reference)) {
    const [route, query] = url.split('?');
    let bytes;
    if (query === undefined) {
      const [type, assetBytes] = assets.get(route);
      assert.equal(type, 'application/json; charset=utf-8');
      bytes = assetBytes;
    } else {
      const result = handleQuery(route, query);
      assert.equal(result.status, 200, url);
      bytes = JSON.stringify(result.body);
    }
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, url);
  }
});

test('modern routes reject cross-scope input and leave research to the existing server', () => {
  const fixture = buildUnifiedStoreFixture();
  fixture.commerce.scope.storeId = 'other-site';
  assert.throws(() => buildModernData(fixture));

  const { assets, handleQuery } = buildModernData();
  for (const [route, query] of [
    ['/store/scenario.json', 'kind=checkout&mode=RESEARCH'],
    ['/store/scenario.json', 'kind=layout&placement=rear&placement=front'],
    ['/store/checkout.json', 'counters=3&' + '&'.repeat(80)],
    ['/app/api/scenario-detail.json', 'kind=inventory'],
  ]) {
    const result = handleQuery(route, query);
    assert.equal(result.status, 400);
    assert.equal(result.body.status, 'INVALID_INPUT');
  }
  assert.equal(assets.has('/product/research.json'), false);
  assert.equal(handleQuery('/product/research.json'), null);
});
