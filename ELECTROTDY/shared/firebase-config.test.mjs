import assert from 'node:assert/strict';
import test from 'node:test';
import { getFirebaseWebConfig } from './firebase-config.mjs';

const fixture = {
  VITE_FIREBASE_API_KEY: 'public-web-fixture',
  VITE_FIREBASE_AUTH_DOMAIN: 'example.test',
  VITE_FIREBASE_PROJECT_ID: 'test-project',
  VITE_FIREBASE_STORAGE_BUCKET: 'test-bucket',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123',
  VITE_FIREBASE_APP_ID: 'test-app',
};

test('missing Firebase web configuration fails before SDK initialization', () => {
  assert.throws(() => getFirebaseWebConfig({}), /Firebase web configuration is missing/);
  for (const key of Object.keys(fixture)) {
    assert.throws(() => getFirebaseWebConfig({ ...fixture, [key]: '  ' }), (err) => err.message.includes(key));
  }
});

test('only explicit public fields are returned; server credentials cannot be forwarded', () => {
  const config = getFirebaseWebConfig({ ...fixture, FIREBASE_SERVICE_ACCOUNT_JSON: 'private-sentinel', GEMINI_API_KEY: 'private-sentinel', OTHER: 'private-sentinel' });
  assert.deepEqual(config, { apiKey: 'public-web-fixture', authDomain: 'example.test', projectId: 'test-project', storageBucket: 'test-bucket', messagingSenderId: '123', appId: 'test-app' });
  assert.ok(!JSON.stringify(config).includes('private-sentinel'));
});

test('measurement ID is optional and no previous project is substituted', () => {
  const config = getFirebaseWebConfig({ ...fixture, VITE_FIREBASE_PROJECT_ID: ' another-test-project ', VITE_FIREBASE_MEASUREMENT_ID: ' G-TEST ' });
  assert.equal(config.projectId, 'another-test-project');
  assert.equal(config.measurementId, 'G-TEST');
});
