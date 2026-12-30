'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { verifyResult } = require('../skills/dsh-browser-execution/viewport.cjs');
const script = require.resolve('../skills/dsh-browser-execution/viewport.cjs');

test('viewport verifier accepts applied verified result with opened tab', () => {
  const result = { ok: true, opened: { id: 'tab-1' }, viewport: {
    status: 'applied_verified', requested: { width: 1920, height: 1080 }, mode: 'isolated',
    created: { width: 1264, height: 805 }, actual: { width: 1920, height: 1080 }, final: null, attempts: 1, reused: false, verification: 'measured', reason: null,
  } };
  const out = verifyResult(result);
  assert.equal(out.verified, true);
  assert.deepEqual(out.target, { width: 1920, height: 1080 });
  assert.equal(out.opened, 'tab-1');
});

test('viewport verifier rejects mismatch, failure, unspecified and missing opened id', () => {
  const base = { ok: true, opened: { id: 'tab-1' }, viewport: {
    status: 'applied_verified', requested: { width: 1920, height: 1080 }, actual: { width: 1920, height: 1080 }, final: { width: 1920, height: 1080 },
  } };
  assert.equal(verifyResult({ ...base, viewport: { ...base.viewport, status: 'mismatch', actual: { width: 1636, height: 989 } } }).verified, false);
  assert.equal(verifyResult({ ...base, viewport: { ...base.viewport, status: 'unspecified' } }).verified, false);
  assert.equal(verifyResult({ ok: false, viewport: { status: 'failed', reason: 'VIEWPORT_APPLY_FAILED' } }).verified, false);
  assert.equal(verifyResult({ ...base, opened: null }).verified, false);
  assert.equal(verifyResult({ ...base, viewport: { ...base.viewport, final: { width: 1280, height: 720 } } }).verified, false);
});

test('viewport.cjs exposes only verify CLI and no project config commands', () => {
  const help = spawnSync(process.execPath, [script, 'plan'], { encoding: 'utf8' });
  assert.equal(help.status, 1);
  assert.match(help.stderr, /用法：viewport\.cjs verify/);
  const result = { ok: true, opened: { id: 'tab-2' }, viewport: { status: 'applied_verified', requested: { width: 1440, height: 900 }, actual: { width: 1440, height: 900 } } };
  const ok = spawnSync(process.execPath, [script, 'verify', '--result', JSON.stringify(result)], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).verified, true);
  const bad = spawnSync(process.execPath, [script, 'verify', '--result', JSON.stringify({ ok: false })], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).verified, false);
});
