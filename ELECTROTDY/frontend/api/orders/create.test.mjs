import assert from 'node:assert/strict';
import test from 'node:test';
import handler from './create.js';

test('unsafe order prototype is unavailable for every write request', () => {
  const result = { setHeader() {}, end(body) { this.body = JSON.parse(body); } };
  handler({ method: 'POST', headers: { authorization: 'Bearer fixture' }, body: { items: [] } }, result);
  assert.equal(result.statusCode, 503);
  assert.equal(result.body.error.code, 'order_creation_disabled');
  handler({ method: 'GET' }, result);
  assert.equal(result.statusCode, 405);
});
