import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAppBaseUrl } from './env.ts';

test('APP_BASE_URL takes precedence over the legacy APP_URL', () => {
  assert.equal(
    resolveAppBaseUrl(
      'https://store.example.test/',
      'http://localhost:3000',
      'production',
      3000
    ),
    'https://store.example.test'
  );
});

test('legacy public APP_URL remains supported', () => {
  assert.equal(
    resolveAppBaseUrl(undefined, 'https://store.example.test/', 'production', 3000),
    'https://store.example.test'
  );
});

test('local development falls back to the configured integrated application port', () => {
  assert.equal(
    resolveAppBaseUrl(undefined, undefined, 'development', 3000),
    'http://localhost:3000'
  );
});

test('production rejects missing and loopback application URLs', () => {
  assert.throws(
    () => resolveAppBaseUrl(undefined, undefined, 'production', 3000),
    /APP_BASE_URL must be configured/
  );
  assert.throws(
    () => resolveAppBaseUrl(undefined, 'http://localhost:3000', 'production', 3000),
    /public application domain/
  );
});
