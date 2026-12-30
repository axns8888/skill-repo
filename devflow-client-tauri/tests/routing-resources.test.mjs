import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

test('供应商档案与命令发现使用隔离目录，不改模型', { timeout: 15000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-resources-'));
  const data = path.join(root, 'data');
  const file = path.join(data, 'routing-resources.json');
  const working = path.join(data, 'model-routing.json');
  const bin = path.join(root, 'bin');
  const sentinel = path.join(root, 'executed');
  const win = process.platform === 'win32';
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, win ? 'codex.cmd' : 'codex'), win ? `echo bad > "${sentinel}"` : `#!/bin/sh\n: > "${sentinel}"`, { mode: 0o755 });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const name of ['scripts/dev-server.mjs', 'src/lib/config-engine.js', 'src/lib/template-engine.js']) {
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(fileURLToPath(new URL('../' + name, import.meta.url)), dest);
  }
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH'));
  const child = spawn(process.execPath, ['scripts/dev-server.mjs'], { cwd: root, env: { ...env, PORT: '0', PATH: bin } });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^routing-resources-\w+$/);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const [banner] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const url = String(banner).match(/http:\/\/127\.0\.0\.1:\d+/)[0] + '/api/routing-resources';
  async function api(body, status = 200) {
    const res = await fetch(url, body === undefined ? {} : { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await res.json();
    assert.equal(res.status, status, JSON.stringify(result));
    return result;
  }
  const initial = await api();
  assert.equal(initial.revision, 'missing');
  assert.deepEqual(initial.providers, []);
  assert.deepEqual(initial.tools, ['codex', 'claude', 'dsh'].map(id => ({ id, available: id === 'codex' })));
  assert.equal(fs.existsSync(file), false);
  assert.equal(initial.hostname, os.hostname());
  const p = { host: '@local', id: 'Claude Code', label: '供应商', enabled: true, executors: ['dsh', 'claude'], description: '本机' };
  const lower = { ...p, id: 'claude code' };
  const office = { ...p, host: 'office', id: '不同编号' };
  const sameName = { ...p, host: 'another' };
  const legacy = JSON.stringify({ providers: [{ ...p, key:'old' },{...office,key:'old'}] });
  fs.writeFileSync(file,legacy); const prior = await api();
  assert.deepEqual(prior.providers,[p,office]); assert.equal(fs.readFileSync(file,'utf8'),legacy);
  const request = { revision: prior.revision, providers: [p, lower, office, sameName] };
  const saved = await api(request);
  assert.deepEqual(saved.providers, request.providers);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).providers.some(p=>'key' in p), false);
  assert.deepEqual(await api(), saved);
  assert.match(saved.revision, /^[a-f0-9]{64}$/);
  await api(request, 409);
  const { revision } = saved;
  async function requestApi(route, method, body, status = 200) {
    const response = await fetch(new URL('/api/' + route, url), { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
    const result = await response.json();
    assert.equal(response.status, status, route + ': ' + result.error);
    return result;
  }
  const catalog = path.join(data, 'catalog.json');
  fs.writeFileSync(catalog, JSON.stringify({ hosts: [{ id: 'office' }, { id: 'home' }], projects: [{ id: 'alpha' }], states: [{ id: 'active' }] }));
  await requestApi('catalog/delete', 'POST', { kind: 'hosts', id: 'office' }, 400);
  await requestApi('backups/restore', 'POST', { name: 'project-export.json' }, 400);
  await t.test('版本流水只新增，已有版本覆盖严格校验修订与归属，支持读取、列表、导出预览和引用保护', async () => {
    const config = JSON.parse(fs.readFileSync(new URL('../data/baseline.json', import.meta.url)));
    const version = { id: '../ignored', name: '测试', versionHost: 'home', versionProject: 'alpha', config, states: ['active'] };
    const create = (args, status) => requestApi('profiles/save', 'PUT', args, status);
    await create({ ...version, versionHost: 'unknown' }, 400);
    await create({ ...version, versionProject: undefined }, 400);
    const { profile } = await create(version);
    const { id } = profile;
    assert.match(id, /^home\+alpha\+\d{8}\+0001$/);
    assert.deepEqual(profile.hosts, ['home']);
    assert.deepEqual(profile.projects, ['alpha']);
    assert.equal((await create({ ...version, id })).profile.id, id.slice(0, -1) + '2');
    const overwrite = { ...profile, name: '覆盖', config };
    await create({ ...overwrite, revision: undefined }, 400);
    await create({ ...overwrite, revision: 'missing' }, 400);
    await create({ ...overwrite, hosts: ['office'] }, 400);
    await create({ ...overwrite, projects: [] }, 400);
    await create({ ...overwrite, id: id.slice(0, -4) + '9999' }, 409);
    const changed = await create(overwrite);
    assert.equal(changed.profile.id, id);
    assert.equal(changed.profile.name, '覆盖');
    assert.notEqual(changed.profile.revision, profile.revision);
    await create(overwrite, 409);
    await requestApi('profiles/meta', 'PUT', { ...profile, hosts: ['office'] }, 400);
    await requestApi('profiles/meta', 'PUT', { ...profile, name: '更新' });
    assert.equal((await requestApi('profiles/get', 'POST', { name: id })).profile.name, '更新');
    assert.equal((await requestApi('profiles', 'GET')).profiles.length, 2);
    await requestApi('profiles/export-preview', 'POST', { id, project: root });
    for (const [kind, tag] of [['hosts', 'home'], ['projects', 'alpha'], ['states', 'active']])
      await requestApi('catalog/delete', 'POST', { kind, id: tag }, 400);
    await create({ id: 'legacy', name: '兼容', config });
  });
  await api({ revision, providers: [p, { ...p }] }, 400);
  await api({ revision, providers: [p, { ...p, key: 'other' }] }, 400);
  const modelText = JSON.stringify({ models: { m: { enabled: false, provider: p.id, executor: 'claude' } } });
  fs.writeFileSync(working, modelText);
  for (const patch of [{ id: ' 空格' }, { id: '中文 ' }, { id: 'a'.repeat(129) },
    { id: '../file' }, { extra: 'hidden' }, { host: 'Wrong' }, { key: ' a' }, { label: ' ' }, { label: 'a'.repeat(97) }, { description: '文'.repeat(401) },
    { description: 'https://example.test' }, { label: 'sk-test123' }, { description: 'api_key = test' }, { enabled: 0 },
    { executors: [] }, { executors: ['claude', 'claude'] }, { executors: ['custom'] }]) {
    await api({ revision, providers: [{ ...p, ...patch }] }, 400);
  }
  await api({ revision, providers: [p, p] }, 400);
  await api({ revision, providers: [p], file }, 400);
  await api({ revision, providers: Array.from({ length: 129 }, (_, i) => ({ ...p, id: String(i) })) }, 400);
  await api({ revision, providers: [{ ...p, description: 'a'.repeat(65536) }] }, 400);
  assert.deepEqual(await api(), saved);
  const changed = await api({ revision, providers: [{ ...p, id: 'renamed', executors: ['dsh'] }] });
  assert.equal(changed.providers[0].id, 'renamed');
  assert.deepEqual(changed.providers[0].executors, ['dsh']);
  assert.equal(fs.readFileSync(working, 'utf8'), modelText);
  const emptied = await api({ revision: changed.revision, providers: [] });
  assert.deepEqual(emptied.providers, []);
  const disabled = await api({ revision: emptied.revision, providers: [{ ...p, enabled: false }] });
  assert.equal(disabled.providers[0].enabled, false);
  assert.equal(fs.readFileSync(working, 'utf8'), modelText);
  const unregistered = JSON.stringify({ models: { legacy: { provider: 'legacy/unregistered', executor: 'dsh', enabled: true } } });
  fs.writeFileSync(working, unregistered);
  const cleared = await api({ revision: disabled.revision, providers: [] });
  assert.deepEqual(cleared.providers, []);
  assert.equal(fs.existsSync(sentinel), false);
  const link = file + '.tmp';
  fs.linkSync(working, link);
  await api({ revision: cleared.revision, providers: [p] }, 409);
  assert.equal(fs.readFileSync(working, 'utf8'), unregistered);
  await api(undefined, 200);
  fs.linkSync(file, path.join(root, 'another'));
  await api(undefined, 400);
});
