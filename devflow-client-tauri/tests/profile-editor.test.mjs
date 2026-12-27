import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';

test('编辑中的配置可直接保存为方案，不改动工作配置', { timeout: 15000 }, async t => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'devflow-profiles-'));
  const data = path.join(root, 'data');
  const directory = path.join(data, 'profiles');
  const working = path.join(data, 'model-routing.json');
  let worker;
  t.after(async () => {
    await worker?.terminate();
    fs.rmSync(root, { recursive: true, force: true });
  });
  for (const file of ['scripts/dev-server.mjs', 'src/lib/config-engine.js', 'src/lib/template-engine.js', 'data/baseline.json', 'package.json']) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(new URL('../' + file, import.meta.url), target);
  }
  const original = fs.readFileSync(path.join(data, 'baseline.json'));
  fs.writeFileSync(working, original);
  const config = { ...JSON.parse(original), description: '尚未应用的编辑内容' };
  worker = new Worker(path.join(root, 'scripts/dev-server.mjs'), { stdout: true, env: { ...process.env, PORT: '0' } });
  const base = await new Promise((resolve, reject) => {
    worker.once('error', reject);
    worker.stdout.once('data', chunk => resolve(chunk.toString().trim().split(' ').at(-1)));
  });
  async function request(route, method = 'GET', payload, status = 200) {
    const response = await fetch(base + '/api/profiles' + route, { method, body: JSON.stringify(payload) });
    const result = await response.json();
    assert.equal(response.status, status, result.error);
    return result;
  }
  const id = 'draft', file = path.join(directory, id + '.json');
  const draft = { id, name: '方案', hosts: [' a ', 'a'], projects: ['b'], states: ['c'], config, revision: 'missing' };
  const save = (patch, status) => request('/save', 'PUT', { ...draft, ...patch }, status);
  const digest = () => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const { profile } = await save();
  const stored = JSON.parse(fs.readFileSync(file));
  assert.deepEqual(stored.config, config);
  assert.equal('file' in stored || 'revision' in stored, false);
  assert.equal(profile.file, file);
  assert.equal(profile.revision, digest());
  const list = await request('?host=a&project=b&state=c');
  assert.equal(list.directory, directory);
  assert.deepEqual(list.profiles, [profile]);
  assert.deepEqual([list.hosts, list.projects, list.states], [['a'], ['b'], ['c']]);
  assert.deepEqual(await request('/get', 'POST', { name: id }), { file, revision: digest(), profile: stored });
  await save({}, 409);
  await save({ id: 'absent', revision: profile.revision }, 409);
  fs.appendFileSync(file, ' ');
  const revision = digest();
  await save({ revision: profile.revision }, 409);
  assert.equal(digest(), revision);
  const updated = await save({ revision, name: '更新' });
  assert.equal(updated.profile.revision, digest());
  assert.equal(updated.profile.name, '更新');
  await save({ revision }, 409);
  await save({ revision: undefined, name: '兼容旧客户端' });
  await request('/meta', 'PUT', { id, name: '编辑标签', hosts: ['x'] });
  const meta = JSON.parse(fs.readFileSync(file));
  assert.equal('file' in meta || 'revision' in meta, false);
  assert.deepEqual(meta.hosts, ['x']);
  for (const patch of [{ id: '../model-routing' }, { id: 'aux' }, { hosts: ['a/b'] }, { config: {} }, { config: null }]) {
    await save({ revision: undefined, ...patch }, 400);
  }
  fs.linkSync(working, path.join(directory, 'linked.json'));
  await save({ id: 'linked', revision: undefined }, 400);
  assert.deepEqual(fs.readFileSync(working), original);
  assert.deepEqual(fs.readdirSync(path.join(data, 'backups')), []);
  assert.deepEqual(fs.readdirSync(directory).sort(), ['draft.json', 'linked.json']);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.renameSync(directory, path.join(data, 'previous'));
  fs.symlinkSync(outside, directory, 'junction');
  await save({}, 400);
  assert.deepEqual(fs.readdirSync(outside), []);
});
