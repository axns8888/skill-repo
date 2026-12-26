'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const mod = require('../skills/axns-devflow-ext-autopilot/scripts/lib/dsh-profile.cjs');
const page = require('../skills/axns-devflow-ext-autopilot/scripts/model-page.cjs');
const initScript = path.resolve(__dirname, '../skills/axns-config-dsh-env-init/scripts/init.cjs');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-dsh-settings-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const sample = "- id: agent-team\n  name: '@deepseek-ai/dsh-agent-team'\n  config:\n    maxTasks: 256\n    defaultEnabled: true\n- id: subagent\n  name: '@deepseek-ai/dsh-subagent'\n  config:\n    maxActiveSubagents: 20\n";

test('reads six allowlisted DSH parameters and their defaults', t => {
  const root = fixture(t), file = path.join(root, 'cordis.patch.yml'), desired = path.join(root, 'desired.json');
  fs.writeFileSync(file, sample);
  const state = mod.read({ patchFile: file, desiredFile: desired });
  assert.equal(state.rows.length, 6);
  assert.equal(state.settings.defaultEnabled, true);
  assert.equal(state.settings.maxTasks, 256);
  assert.equal(state.settings.maxActiveSubagents, 20);
  assert.equal(state.settings.defaultMaxGoalRounds, null);
  assert.equal(state.effective.defaultMaxGoalRounds, 256);
  assert.equal(state.effective.maxRounds, 64);
});

test('saves expected values separately and applies only differences with backup and recheck', t => {
  const root = fixture(t), file = path.join(root, 'cordis.patch.yml'), desired = path.join(root, 'desired.json');
  fs.writeFileSync(file, sample);
  const before = mod.read({ patchFile: file, desiredFile: desired });
  const saved = mod.saveExpected({ patchFile: file, desiredFile: desired, desiredRevision: before.desiredRevision,
    expected: { defaultMaxGoalRounds: 60, defaultEnabled: true, maxActiveSubagents: 20 } });
  assert.equal(fs.readFileSync(file, 'utf8'), sample, 'saving expected values must not touch the DSH patch');
  const planned = mod.plan({ patchFile: file, desiredFile: desired });
  assert.equal(planned.changes.length, 1);
  assert.equal(planned.changes[0].key, 'defaultMaxGoalRounds');
  assert.equal(planned.skipped.length, 5);
  const applied = mod.applyExpected({ patchFile: file, desiredFile: desired });
  assert.equal(applied.status, 'updated');
  assert.ok(applied.backupFile && fs.existsSync(applied.backupFile));
  assert.equal(applied.unchanged, true);
  assert.equal(applied.settings.defaultMaxGoalRounds, 60);
  assert.equal(applied.settings.defaultEnabled, true);
  assert.equal(applied.settings.maxActiveSubagents, 20);
  assert.ok(fs.readFileSync(file, 'utf8').includes('maxTasks: 256'));
});

test('rejects unknown fields, out-of-range values, invalid types, symlinks and stale revisions', t => {
  const root = fixture(t), file = path.join(root, 'cordis.patch.yml'), desired = path.join(root, 'desired.json');
  fs.writeFileSync(file, sample);
  assert.throws(() => mod.validateSettings({ maxActiveSubagents: 20, extra: 1 }), /未知字段/);
  assert.throws(() => mod.validateSettings({ defaultMaxGoalRounds: 0 }), /整数/);
  assert.throws(() => mod.validateSettings({ defaultEnabled: 1 }), /布尔值/);
  const current = mod.read({ patchFile: file, desiredFile: desired });
  assert.throws(() => mod.saveExpected({ patchFile: file, desiredFile: desired, desiredRevision: 'stale', expected: {} }), error => error.status === 409);
  assert.throws(() => mod.write({ patchFile: file, desiredFile: desired, revision: 'stale', settings: { maxTasks: 10 } }), error => error.status === 409);
  const link = path.join(root, 'link.yml'); fs.symlinkSync(file, link);
  assert.throws(() => mod.read({ patchFile: link, desiredFile: desired }), /符号链接/);
});

test('init script previews by default, refuses --apply without --confirm, and applies with confirmation', t => {
  const root = fixture(t), file = path.join(root, 'cordis.patch.yml'), desired = path.join(root, 'desired.json');
  fs.writeFileSync(file, sample);
  fs.writeFileSync(desired, JSON.stringify({ version: 1, expected: { defaultMaxGoalRounds: 88 } }));
  const env = { ...process.env, DEVFLOW_DSH_PROFILE_PATCH: file, DEVFLOW_DSH_DESIRED_FILE: desired };
  const check = spawnSync(process.execPath, [initScript, '--check'], { env, encoding: 'utf8' });
  assert.equal(check.status, 0);
  assert.ok(check.stdout.includes('有差异'));
  assert.equal(fs.readFileSync(file, 'utf8'), sample);
  const unconfirmed = spawnSync(process.execPath, [initScript, '--apply'], { env, encoding: 'utf8' });
  assert.equal(unconfirmed.status, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), sample);
  const confirmed = spawnSync(process.execPath, [initScript, '--apply', '--confirm'], { env, encoding: 'utf8' });
  assert.equal(confirmed.status, 0);
  assert.ok(confirmed.stdout.includes('已按差异修改 1 项'));
  assert.equal(mod.read({ patchFile: file, desiredFile: desired }).settings.defaultMaxGoalRounds, 88);
});

test('loopback editor exposes desired-state, check and apply endpoints', async t => {
  const root = fixture(t), patch = path.join(root, 'profile.yml'), desired = path.join(root, 'desired.json');
  fs.writeFileSync(patch, sample);
  const prevPatch = process.env.DEVFLOW_DSH_PROFILE_PATCH, prevDesired = process.env.DEVFLOW_DSH_DESIRED_FILE;
  process.env.DEVFLOW_DSH_PROFILE_PATCH = patch; process.env.DEVFLOW_DSH_DESIRED_FILE = desired;
  t.after(() => {
    if (prevPatch === undefined) delete process.env.DEVFLOW_DSH_PROFILE_PATCH; else process.env.DEVFLOW_DSH_PROFILE_PATCH = prevPatch;
    if (prevDesired === undefined) delete process.env.DEVFLOW_DSH_DESIRED_FILE; else process.env.DEVFLOW_DSH_DESIRED_FILE = prevDesired;
  });
  const running = await page.start({ projectRoot: root, port: 0 });
  t.after(async () => { running.server.closeAllConnections(); await new Promise(resolve => running.server.close(resolve)); });
  const call = async (method, endpoint, body) => {
    const response = await fetch(running.origin + endpoint, { method, headers: { 'x-devflow-token': running.token, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  };
  const loaded = await call('GET', '/api/config');
  assert.equal(loaded.status, 200);
  assert.equal(loaded.body.dshSettings.rows.length, 6);
  const saved = await call('PUT', '/api/dsh-settings', { desiredRevision: 'missing', expected: { defaultMaxGoalRounds: 42, defaultEnabled: false } });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.expected.defaultMaxGoalRounds, 42);
  const checked = await call('GET', '/api/dsh-env-check');
  assert.equal(checked.body.changes.length, 2);
  const applied = await call('POST', '/api/dsh-env-apply', {});
  assert.equal(applied.status, 200);
  assert.equal(applied.body.unchanged, true);
  assert.equal(applied.body.settings.defaultMaxGoalRounds, 42);
  assert.equal(applied.body.settings.defaultEnabled, false);
});
