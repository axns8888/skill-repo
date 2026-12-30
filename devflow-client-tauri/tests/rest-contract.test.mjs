import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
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
  assert.equal(c.data.inspection.models_count, 4);
  assert.equal(c.data.inspection.scenarios_count, 19);
  assert.equal(c.data.inspection.presets_count, 4);
  assert.ok(c.data.autopilot && c.data.projectSettings && c.data.upgradePrompt);
  assert.equal(typeof c.data.appliedProfile, 'string');
});

test('execution center rejects writes', async () => {
  const result = await api('POST', '/api/execution-center', { project: 'ignored' });
  assert.equal(result.status, 404);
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

test('catalog maintains hosts, projects and states independently', async () => {
  const saved = await api('PUT', '/api/catalog/save', { kind: 'hosts', id: 'pc-test', name: '测试主机', description: '契约回归' });
  assert.equal(saved.status, 200);
  assert.ok(saved.data.catalog.hosts.some(h => h.id === 'pc-test'));
  const project = await api('PUT', '/api/catalog/save', { kind: 'projects', id: 'proj-test', name: '测试项目', description: '' });
  assert.equal(project.status, 200);
  const state = await api('PUT', '/api/catalog/save', { kind: 'states', id: 'state-test', name: '测试状态', description: '' });
  assert.equal(state.status, 200);
  const loaded = await api('GET', '/api/catalog');
  assert.equal(loaded.status, 200);
  assert.ok(loaded.data.catalog.projects.some(p => p.id === 'proj-test'));
  assert.ok(loaded.data.catalog.states.some(s => s.id === 'state-test'));
  for (const [kind, id] of [['hosts', 'pc-test'], ['projects', 'proj-test'], ['states', 'state-test']]) {
    assert.equal((await api('POST', '/api/catalog/delete', { kind, id })).status, 200);
  }
});

test('profiles support multiple hosts, generic schemes, export, apply and delete', async () => {
  const id = 'test-profile-contract', generic = 'test-profile-generic';
  const current = await api('GET', '/api/config');
  const saved = await api('PUT', '/api/profiles/save', { id, name: '测试方案', description: '契约回归', hosts: ['pc-a', 'pc-b'], projects: ['skill-repo'], states: ['phase3'], config: current.data.doc });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.profile.hosts, ['pc-a', 'pc-b']);
  assert.deepEqual(saved.data.profile.projects, ['skill-repo']);
  assert.deepEqual(saved.data.profile.states, ['phase3']);
  const genericSaved = await api('PUT', '/api/profiles/save', { id: generic, name: '通用方案', description: '', hosts: [], projects: [], states: [], config: current.data.doc });
  assert.equal(genericSaved.status, 200);
  const list = await api('GET', '/api/profiles?host=pc-a');
  assert.equal(list.status, 200);
  assert.ok(list.data.hosts.includes('pc-a'));
  assert.ok(list.data.profiles.some(p => p.id === id && p.hosts.includes('pc-b')));
  assert.ok(list.data.profiles.some(p => p.id === generic));
  const onlyGeneric = await api('GET', '/api/profiles?host=__generic__');
  assert.ok(onlyGeneric.data.profiles.some(p => p.id === generic));
  assert.equal(onlyGeneric.data.profiles.some(p => p.id === id), false);
  const byProject = await api('GET', '/api/profiles?project=skill-repo&state=phase3');
  assert.ok(byProject.data.projects.includes('skill-repo'));
  assert.ok(byProject.data.states.includes('phase3'));
  assert.ok(byProject.data.profiles.some(p => p.id === id));
  assert.ok(byProject.data.profiles.some(p => p.id === generic), '通用方案在各筛选下仍可见');
  const onlyGenericProject = await api('GET', '/api/profiles?project=__generic__');
  assert.ok(onlyGenericProject.data.profiles.some(p => p.id === generic));
  assert.equal(onlyGenericProject.data.profiles.some(p => p.id === id), false);
  const meta = await api('PUT', '/api/profiles/meta', { id, name: '测试方案改名', description: '新说明', hosts: ['pc-c'], projects: ['other-project'], states: ['phase4'] });
  assert.equal(meta.status, 200);
  assert.equal(meta.data.profile.name, '测试方案改名');
  assert.deepEqual(meta.data.profile.hosts, ['pc-c']);
  const afterMeta = await api('POST', '/api/profiles/get', { name: id });
  assert.deepEqual(afterMeta.data.profile.config, current.data.doc, '编辑元数据不得改变配置内容');
  const exported = await api('POST', '/api/profiles/get', { name: id });
  assert.equal(exported.status, 200);
  assert.equal(exported.data.profile.config.active_preset, current.data.doc.active_preset);
  const applied = await api('POST', '/api/profiles/apply', { id, revision: current.data.revision });
  assert.equal(applied.status, 200);
  assert.equal(applied.data.appliedProfile, id);
  const diverged = await api('PUT', '/api/config', { doc: { ...current.data.doc, description: '关联解除验证' }, revision: applied.data.revision });
  assert.equal(diverged.status, 200);
  assert.equal(diverged.data.appliedProfile, '', '本机配置偏离已应用方案后应解除关联');
  const restored = await api('PUT', '/api/config', { doc: current.data.doc, revision: diverged.data.revision });
  assert.equal(restored.status, 200);
  assert.equal(restored.data.appliedProfile, id);
  const stale = await api('POST', '/api/profiles/apply', { id, revision: 'deadbeef' });
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /CONFLICT/);
  const targetProject = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-export-'));
  try {
    const preview = await api('POST', '/api/profiles/export-preview', { id, project: targetProject });
    assert.equal(preview.status, 200);
    assert.equal(preview.data.exists, false);
    assert.equal(preview.data.revision, 'missing');
    assert.ok(preview.data.target.endsWith(path.join('_plan', 'model-routing.json')));
    const exported = await api('POST', '/api/profiles/export-to-project', { id, project: targetProject, revision: 'missing', confirm: true });
    assert.equal(exported.status, 200);
    const written = JSON.parse(fs.readFileSync(exported.data.target, 'utf8'));
    assert.equal(written.active_preset, current.data.doc.active_preset);
    const overwrite = await api('POST', '/api/profiles/export-to-project', { id, project: targetProject, revision: 'missing', confirm: true });
    assert.equal(overwrite.status, 409);
  } finally {
    fs.rmSync(targetProject, { recursive: true, force: true });
  }
  assert.equal((await api('POST', '/api/profiles/delete', { name: id })).status, 200);
  assert.equal((await api('POST', '/api/profiles/delete', { name: generic })).status, 200);
  assert.equal((await api('GET', '/api/config')).data.appliedProfile, '');
});

test('backups endpoint lists local backups', async () => {
  const b = await api('GET', '/api/backups');
  assert.equal(b.status, 200);
  assert.ok(Array.isArray(b.data.backups));
});
