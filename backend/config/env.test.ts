import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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

test('dotenv loads the project .env even when the server starts from another working directory', () => {
  const projectRoot = process.cwd();
  const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'kanso-env-cwd-'));
  const envModule = pathToFileURL(path.join(projectRoot, 'backend/config/env.ts')).href;
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'development',
    PORT: '3000',
    APP_BASE_URL: 'http://stale.example.test:3000',
    SMTP_PASS: 'runtime-test-value',
  };
  delete childEnv.APP_URL;

  try {
    const value = execFileSync(process.execPath, [tsxCli, '--eval',
      `(async () => { const { env } = await import(${JSON.stringify(envModule)}); process.stdout.write(JSON.stringify({baseUrl: env.appBaseUrl, source: env.appBaseUrlSource, smtpValuePreserved: process.env.SMTP_PASS === 'runtime-test-value'})); })();`],
    { cwd: temporaryDirectory, env: childEnv, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(value.trim().split(/\r?\n/).at(-1) || '{}'), {
      baseUrl: 'http://localhost:3000',
      source: 'project .env',
      smtpValuePreserved: true,
    });
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
