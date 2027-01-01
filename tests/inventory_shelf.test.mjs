import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defaultStudy } from '../packages/dataset_manifest/inventory_reader.mjs';
import { createInventoryQuery, inventoryBase } from '../packages/retail_dashboard/inventory_api.mjs';

const catalog = inventoryBase + 'shelf-catalog.json';
const detail = inventoryBase + 'shelf-annotation.json';
test('a public image is neither a store query nor arbitrary file access', t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  for (const extra of ['store=STR-001', 'sample=../../a', 'sample=tray-apple&sample=phone-carrot',
    'sample=tray-apple&index=missing', 'shelfId=r12', 'path=video', 'dataset=agrishelf']) {
    assert.equal(api.query(detail, 'dataset=agrishelf&'+extra).status, 400);
  }
  assert.equal(api.query(catalog, 'dataset=agrishelf&sample=tray-apple').status, 400);
  assert.equal(api.query(detail, 'dataset=set-c&sample=tray-apple').status, 400);
  assert.equal(api.query(inventoryBase+'spatial-binding.json', 'dataset=agrishelf&store=S&sku=A&date=2025-01-01').status, 400);
});

test('the reviewed images and points resolve against the pinned archive and remain unbound', {
  skip: existsSync(join(defaultStudy(), 'agrishelf.json')) ? false : 'Optional external AgriShelf archive required',
}, t => {
  const api = createInventoryQuery();
  t.after(() => api.close());
  const { body: c } = api.query(catalog, 'dataset=agrishelf');
  assert.equal(c.data.cases.length, 14);
  assert.equal(new Set(c.data.cases.map(r => r.id)).size, 14);
  assert.equal(c.data.validPairs + Object.values(c.data.excluded).reduce((a,b) => a+b, 0), c.data.labels);
  assert.ok(c.data.uncontested < c.data.validPairs);
  for (const { id, source, category } of c.data.cases) {
    const q = 'dataset=agrishelf&sample=' + id + '&index=';
    assert.equal(api.query(detail, q+'0'.repeat(64)).status, 409);
    const { status, body } = api.query(detail, q+c.index);
    assert.equal(status, 200);
    assert.equal(body.index, c.index);
    assert.deepEqual([body.data.id, body.data.source, body.data.category], [id, source, category]);
    assert.equal(body.binding.status, 'UNBOUND');
    assert.equal(body.binding.placements.length, 0);
    assert.equal(Buffer.from(body.data.rgb, 'base64').length, 3*128*128);
    assert.equal(new Set(body.data.points.map(p => p.join(','))).size, body.data.points.length);
    assert(!['onHand','shelfId','productId','storeId','availability','eventTime'].some(k => k in body.data));
  }
});
