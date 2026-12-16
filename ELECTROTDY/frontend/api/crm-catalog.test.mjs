import test from 'node:test';
import assert from 'node:assert/strict';
import { createCrmCatalogHandler } from './crm-catalog.js';

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(key, value) { this.headers[key] = value; },
    end(body) { this.body = body; },
    json() { return JSON.parse(this.body); },
  };
}

const controlsResponse = (fields = {}) => ({ ok: true, json: async () => ({ fields }) });

test('CRM catalog requires a separate server secret and validates request sizes', async () => {
  const handler = createCrmCatalogHandler({ env: {}, readJson: () => [] });
  const missing = responseRecorder();
  await handler({ method: 'POST', headers: {}, body: {} }, missing);
  assert.equal(missing.statusCode, 503);

  const configured = createCrmCatalogHandler({ env: { CRM_CATALOG_API_SECRET: 'test-secret', FIREBASE_PROJECT_ID: 'staging-project' }, readJson: () => [] });
  const invalid = responseRecorder();
  await configured({ method: 'POST', headers: { authorization: 'Bearer test-secret' }, body: { websiteProductIds: [] } }, invalid);
  assert.equal(invalid.statusCode, 400);
});

test('CRM catalog fails closed without an explicit Firebase project instead of selecting the production project', async () => {
  let fetchCount = 0;
  const handler = createCrmCatalogHandler({
    env: { CRM_CATALOG_API_SECRET: 'test-secret' },
    readJson: () => [],
    fetchImpl: async () => { fetchCount += 1; return controlsResponse(); },
  });
  const res = responseRecorder();
  await handler({ method: 'POST', headers: { authorization: 'Bearer test-secret' }, body: { websiteProductIds: ['p-1'] } }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, 'integration_not_configured');
  assert.equal(fetchCount, 0);
});

test('CRM catalog uses current controls and filters disabled products', async () => {
  const calls = [];
  const handler = createCrmCatalogHandler({
    env: { CRM_CATALOG_API_SECRET: 'test-secret', FIREBASE_PROJECT_ID: 'staging-project' },
    readJson: (name) => ({
      'catalog_slim.json': [
        { id: 'p-1', sku: 'SKU-1', name: 'Base Name', price: 100, inStock: true, stockQuantity: 3 },
        { id: 'p-2', sku: 'SKU-2', name: 'Disabled', price: 25, inStock: true, enabled: false },
      ],
      'product_overrides.json': { products: {}, additions: {} },
      'blocklist.json': { items: [] },
    })[name],
    fetchImpl: async (url) => {
      calls.push(url);
      return controlsResponse({ products: { mapValue: { fields: {
        'p-1': { mapValue: { fields: { name: { stringValue: 'Live Name' }, price: { doubleValue: 125 } } } },
      } } }, items: { arrayValue: { values: [] } } });
    },
  });
  const res = responseRecorder();
  await handler({ method: 'POST', headers: { authorization: 'Bearer test-secret', 'x-correlation-id': 'corr-1' }, body: { websiteProductIds: ['p-1', 'p-2'] } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 2);
  assert.equal(res.json().correlationId, 'corr-1');
  assert.deepEqual(res.json().matches.map((item) => item.websiteProductId), ['p-1', 'p-2']);
  assert.equal(res.json().matches[0].price, 125);
  assert.equal(res.json().matches[0].name, 'Live Name');
  assert.equal(res.json().matches[0].source, 'electrody_core_catalog');
  assert.equal(res.json().matches[1].enabled, false);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

test('CRM catalog fails closed when Core controls cannot be fetched', async () => {
  const handler = createCrmCatalogHandler({
    env: { CRM_CATALOG_API_SECRET: 'test-secret', FIREBASE_PROJECT_ID: 'staging-project' },
    readJson: () => [],
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  const res = responseRecorder();
  await handler({ method: 'POST', headers: { authorization: 'Bearer test-secret' }, body: { skus: ['SKU-1'] } }, res);
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, 'catalog_unavailable');
});

test('missing authoritative prices stay unavailable and zero stock overrides an in-stock display flag', async () => {
  const handler = createCrmCatalogHandler({
    env: { CRM_CATALOG_API_SECRET: 'test-secret', FIREBASE_PROJECT_ID: 'fixture-project' },
    readJson: (file) => file === 'catalog_slim.json'
      ? [{ id: 'no-price', price: null, stockQuantity: 0, inStock: true },
         { id: 'invalid-stock', price: '', stockQuantity: -1 }] : {},
    fetchImpl: async () => controlsResponse(),
  });
  const res = responseRecorder();
  await handler({ method: 'POST', headers: { authorization: 'Bearer test-secret' },
    body: { websiteProductIds: ['no-price', 'invalid-stock'] } }, res);
  const [zero, unknown] = res.json().matches;
  assert.deepEqual([zero.price, zero.stockStatus, zero.stockQuantity], [null, 'out_of_stock', 0]);
  assert.deepEqual([unknown.price, unknown.stockStatus, unknown.stockQuantity], [null, 'unknown', null]);
});
