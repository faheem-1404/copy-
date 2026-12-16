import assert from 'node:assert/strict';
import test from 'node:test';
import { createDevApiProxy } from './dev-api-proxy.mjs';

test('development has no implicit remote proxy', () => {
  for (const value of [undefined, '', '   ']) assert.deepEqual(createDevApiProxy(value), {});
});

test('an explicit HTTPS API origin enables only the owner-call proxy', () => {
  assert.deepEqual(createDevApiProxy('https://core.example.test/'), {
    '/api/call-owner': { target: 'https://core.example.test', changeOrigin: true, secure: true },
  });
});

test('local emulated API origins are permitted', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    assert.equal(createDevApiProxy(`http://${host}:3001`)['/api/call-owner'].target, `http://${host}:3001`);
  }
});

test('malformed and credential-bearing API origins are rejected without echoing the value', () => {
  for (const value of ['invalid', 'http://core.example.test', 'ftp://localhost', 'https://user:secret@core.example.test', 'https://core.example.test/path', 'https://core.example.test/?token=secret', 'https://core.example.test/#secret']) {
    assert.throws(() => createDevApiProxy(value), (err) => !err.message.includes('secret@') && !err.message.includes('token=secret'));
  }
});
