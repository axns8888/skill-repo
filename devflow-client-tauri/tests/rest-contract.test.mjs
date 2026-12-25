import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = 51929;
const base = 'http://127.0.0.1:' + port;

let child;
test.before(async () => {
  child = spawn(process.execPath, [path.join(root, 'scripts/dev-server.mjs')], {
    cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore'
  });
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(base + '/health'); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  throw Error('REST dev server did not start');
});
test.after(() => { child?.kill(); });

async function api(method, path, body) {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: res.status, data: await res.json() };
}

test('health and config contract match 19321 shape', async () => {
  const h = await api('GET', '/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.status, 'ok');
  assert.match(h.data.revision, /^[0-9a-f]{64}$/);
  const c = await api('GET', '/api/config');
  assert.equal(c.status, 200);
  assert.equal(c.data.doc.version, 1);
  assert.equal(c.data.inspection.models_count, 10);
  assert.equal(c.data.inspection.scenarios_count, 19);
  assert.equal(c.data.inspection.presets_count, 9);
  assert.ok(c.data.autopilot && c.data.projectSettings && c.data.upgradePrompt);
});

test('template preview and 409 revision conflict enforcement', async () => {
  const c = await api('GET', '/api/config');
  const t = await api('POST', '/api/template-update', { action: 'preview', doc: c.data.doc, source: 'personal' });
  assert.equal(t.status, 200);
  assert.equal(t.data.template.label, '常用模板');
  const stale = await api('PUT', '/api/config', { doc: c.data.doc, revision: 'deadbeef' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /CONFLICT/);
});

test('backups endpoint lists local backups', async () => {
  const b = await api('GET', '/api/backups');
  assert.equal(b.status, 200);
  assert.ok(Array.isArray(b.data.backups));
});
