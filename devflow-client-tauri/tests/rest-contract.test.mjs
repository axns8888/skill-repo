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

test('host profiles save, list, apply and delete independently of active config', async () => {
  const id = 'test-host-contract';
  const current = await api('GET', '/api/config');
  const saved = await api('PUT', '/api/hosts/save', { id, name: '测试主机', description: '契约回归', config: current.data.doc });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.host.id, id);
  const list = await api('GET', '/api/hosts');
  assert.equal(list.status, 200);
  assert.ok(list.data.hosts.some(h => h.id === id && h.name === '测试主机'));
  const exported = await api('POST', '/api/hosts/get', { name: id });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.host.id, id);
  assert.equal(exported.data.host.config.active_preset, current.data.doc.active_preset);
  const applied = await api('POST', '/api/hosts/apply', { id, revision: current.data.revision });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.doc.active_preset, current.data.doc.active_preset);
  const stale = await api('POST', '/api/hosts/apply', { id, revision: 'deadbeef' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /CONFLICT/);
  const removed = await api('POST', '/api/hosts/delete', { name: id });
  assert.equal(removed.status, 200);
  const after = await api('GET', '/api/hosts');
  assert.equal(after.data.hosts.some(h => h.id === id), false);
});

test('backups endpoint lists local backups', async () => {
  const b = await api('GET', '/api/backups');
  assert.equal(b.status, 200);
  assert.ok(Array.isArray(b.data.backups));
});
