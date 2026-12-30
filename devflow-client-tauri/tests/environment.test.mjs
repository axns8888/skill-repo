import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const config = {
  version: 1, active_preset: 'demo', stage_scenarios: {},
  models: { demo: { label: '测试', enabled: false, executor: 'dsh' } },
  scenarios: Object.fromEntries(['planning', 'implementation', 'simple_execution'].map(id => [id, { label: id, description: id }])),
  presets: { demo: { label: '示例', description: '测试', default: { tier: 'demo' } } }
};
const preset = { id: 'desktop', name: '桌面', width: 1920, height: 1080 };
const rule = { scope: 'scene', key: 'planning', preset: 'desktop' };
const browser = { version: 1, enabled: true, defaultPreset: 'desktop', presets: [preset], matrix: ['desktop'], overrides: [rule] };
const environment = { version: 1, dsh: { defaultEnabled: false, defaultMaxGoalRounds: 10000, blockedAfterConsecutiveRounds: 1, maxTasks: 100000, maxActiveSubagents: 1000, maxRounds: 64 }, browser };
const draft = { id: 'demo', name: '示例方案', config };

test('方案环境隔离接口', { timeout: 20000 }, async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-env-'));
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  for (const name of ['scripts/dev-server.mjs', 'src/lib/config-engine.js', 'src/lib/template-engine.js']) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.copyFileSync(new URL('../' + name, import.meta.url), path.join(root, name));
  }
  // 只在临时子进程中模拟第二次发布失败。
  fs.writeFileSync(path.join(root, 'fault.cjs'), [
    "const fs = require('node:fs'), rename = fs.renameSync;",
    "let held=0;",
    "fs.renameSync = (src, dst) => {",
    "  if (process.platform==='win32' && dst.endsWith('retry.json') && held++<5) throw Object.assign(Error('占用'),{code:'EPERM'});",
    "  if (process.platform==='win32' && dst.endsWith('concurrent.json') && !fs.existsSync('raced')) {fs.writeFileSync('raced','');const row=JSON.parse(fs.readFileSync(dst));row.name='外部更新';fs.writeFileSync(dst,JSON.stringify(row));throw Object.assign(Error('占用'),{code:'EBUSY'});}",
    "  if (dst.endsWith('environment.json') && fs.existsSync('fail')) throw Error('模拟发布失败');",
    "  return rename(src, dst);",
    "};"
  ].join('\n'));
  const child = spawn(process.execPath, ['--require', './fault.cjs', 'scripts/dev-server.mjs'], { cwd: root, env: { ...process.env, PORT: '0', HOME: root, USERPROFILE: root } });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) { const exit = once(child, 'exit'); child.kill(); await exit; }
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.match(path.basename(root), /^devflow-env-\w+$/);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const [banner] = await once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const base = String(banner).match(/http:\/\/127\.0\.0\.1:\d+/)[0] + '/api/profiles';
  async function api(route, body, expected = 200) {
    const method = !route ? 'GET' : route === '/save' ? 'PUT' : 'POST';
    const res = await fetch(base + route, { method, body: JSON.stringify(body) });
    const data = await res.json();
    assert.equal(res.status, expected, route + ': ' + JSON.stringify(data));
    return data;
  }
  const target = { id: draft.id, project };
  const preview = () => api('/export-preview', target);
  const confirm = p => ({ ...target, confirm: true, revision: p.revision, environmentRevision: p.environmentRevision, profileRevision: p.profile.revision });
  const get = () => api('/get', { name: draft.id });
  await t.test('保存、摘要、覆盖继承与模型隔离', async () => {
    const { profile } = await api('/save', { ...draft, environment });
    assert.ok(profile.hasBrowser && profile.hasDsh);
    await api('/save', { ...draft, revision: profile.revision });
    const saved = await get();
    assert.deepEqual(saved.profile.environment, environment);
    assert.deepEqual(saved.profile.config, config);
    const [summary] = (await api('')).profiles;
    assert.ok(summary.hasBrowser && summary.hasDsh);
  });
  await t.test('按主机和项目另存版本，旧客户端覆盖仍保留环境', async () => {
    const catalog = { hosts: [{ id: 'pc' }], projects: [{ id: 'app' }], states: [] };
    fs.writeFileSync(path.join(root, 'data/catalog.json'), JSON.stringify(catalog));
    const { profile } = await api('/save', { ...draft, environment, versionHost: 'pc', versionProject: 'app' });
    const { id, revision, hosts, projects } = profile;
    assert.match(id, /^pc\+app\+\d{8}\+0001$/);
    await api('/save', { ...draft, id, revision, hosts, projects });
    assert.deepEqual((await api('/get', { name: id })).profile.environment, environment);
  });
  if(process.platform==='win32') await t.test('短暂占用可恢复，重试期间的并发更新不覆盖',async()=>{
    for(const id of ['retry','concurrent']){
      const {profile}=await api('/save',{...draft,id,environment});
      await api('/save',{...draft,id,name:'本次更新',revision:profile.revision},id==='retry'?200:409);
      const saved=await api('/get',{name:id});assert.equal(saved.profile.name,id==='retry'?'本次更新':'外部更新');
      assert.deepEqual(saved.profile.environment,environment);
    }
  });
  await t.test('拒绝未知字段、非便携配置、非法尺寸及超限数据', async () => {
    for (const dsh of [null, { expected: {} }, { maxTasks: 100001 }, { maxRounds: 0 }, { defaultEnabled: 1 }, { maxActiveSubagents: 1.1 }]) {
      await api('/save', { ...draft, environment: { version: 1, dsh } }, 400);
    }
    for (const bad of [{ revision: 'x' }, { overrides: [{ ...rule, scope: 'host' }] }, { overrides: [{ ...rule, key: '/tmp' }] },
      { presets: [{ ...preset, width: 319 }] }, { presets: [{ ...preset, name: 'token' }] }, { matrix: ['desktop', 'desktop'] },
      { overrides: Array.from({ length: 256 }, (_, i) => ({ ...rule, key: 'a'.repeat(60) + i })), presets: Array.from({ length: 64 }, (_, i) => ({ ...preset, id: i ? 'p' + i : 'desktop', name: '大'.repeat(64) })) }]) {
      await api('/save', { ...draft, environment: { version: 1, browser: { ...browser, ...bad } } }, 400);
    }
    await api('/save', { ...draft, environment: { version: 1, file: 'local' } }, 400);
    const models = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i ? 'm' + i : 'demo', { ...config.models.demo, description: '大'.repeat(2000) }]));
    await api('/save', { ...draft, config: { ...config, models } }, 400);
    assert.deepEqual((await get()).profile.environment, environment);
  });
  await t.test('验证三项修订及路径，备份两份文件，模拟第二份发布失败回滚', async () => {
    const p = await preview();
    assert.equal(p.environmentExists, false);
    assert.equal(p.environmentTarget, path.join(fs.realpathSync(project), '.devflow', 'environment.json'));
    for (const field of ['revision', 'environmentRevision', 'profileRevision']) await api('/export-to-project', { ...confirm(p), [field]: undefined }, 409);
    fs.writeFileSync(path.join(project, 'AGENTS.md'), 'autopilot_config: plan.json');
    fs.writeFileSync(path.join(project, 'plan.json'), JSON.stringify({ model_config_file: 'other.json' }));
    await api('/export-to-project', confirm(p), 409);
    fs.writeFileSync(path.join(project, 'plan.json'), '{}');
    await api('/export-to-project', confirm(p));
    assert.deepEqual(JSON.parse(fs.readFileSync(p.target)), config);
    assert.deepEqual(JSON.parse(fs.readFileSync(p.environmentTarget)), environment);
    const before = await preview();
    fs.writeFileSync(p.environmentTarget, 'old environment');
    await api('/export-to-project', confirm(before), 409);
    fs.writeFileSync(p.target, 'old model');
    fs.writeFileSync(path.join(root, 'fail'), '');
    const result = await api('/export-to-project', confirm(await preview()), 400);
    assert.match(result.error, /模拟发布失败/);
    assert.equal(fs.readFileSync(p.target, 'utf8'), 'old model');
    assert.equal(fs.readFileSync(p.environmentTarget, 'utf8'), 'old environment');
    const dir = path.join(root, 'data/backups');
    assert.deepEqual(fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).sort(), ['old environment', 'old model']);
  });
  await t.test('旧方案不修改项目环境，空环境可显式保存', async () => {
    const old = { ...draft, id: 'legacy' };
    const { profile } = await api('/save', old);
    assert.equal(profile.hasDsh, false);
    assert.equal(profile.hasBrowser, false);
    const p = await api('/export-preview', { project, id: old.id });
    assert.ok(!('environmentTarget' in p));
    await api('/export-to-project', { project, id: old.id, confirm: true, revision: p.revision });
    assert.equal(fs.readFileSync(path.join(project, '.devflow/environment.json'), 'utf8'), 'old environment');
    await api('/save', { ...old, environment: { version: 1 } });
  });
  await t.test('拒绝目录链接以及普通文件硬链接', async () => {
    const linked = path.join(root, 'linked');
    fs.mkdirSync(linked);
    fs.symlinkSync(project, path.join(linked, '.devflow'), 'junction');
    await api('/export-preview', { ...target, project: linked }, 400);
    fs.linkSync(path.join(project, 'plan.json'), path.join(project, 'mirror.json'));
    await api('/export-preview', target, 400);
  });
});
