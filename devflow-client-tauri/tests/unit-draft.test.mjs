import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
const template = new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url);
const modelFile = '_plan/model-routing.json';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const revision = /^[a-f0-9]{64}$/;

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-unit-draft-')));
  const project = path.join(root, '样例 项目');
  const storage = path.join(root, 'deployments');
  const home = path.join(root, 'empty-home');
  const host = path.join(root, 'unused-dsh');
  fs.mkdirSync(project);
  fs.mkdirSync(home);
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const file = name => path.join(project, name);
  function write(name, data) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data));
  }
  const config = { ...JSON.parse(fs.readFileSync(template)), active_preset: 'mixed' };
  write('AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\ntask_workspace: single\n');
  write('_plan/autopilot.json', { version: 1 });
  write('_plan/flow.md', '流程');
  write('_plan/prompts/project.md', '项目基线');
  write(modelFile, config);
  write('fixtures/order.json', { items: 2 });
  const env = {
    PATH: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home,
    DSH_HOME: host, DEVFLOW_DEPLOY_HOME: storage, TEMP: root, TMP: root, TMPDIR: root,
    ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
  };
  const snapshot = () => fs.readdirSync(project, { recursive: true }).sort().map(name => {
    const info = fs.lstatSync(file(name));
    return [name, info.isSymbolicLink() ? fs.readlinkSync(file(name)) : info.isFile() ? hash(fs.readFileSync(file(name))) : null];
  });
  function call(action, fields = {}, error) {
    const before = snapshot();
    const run = spawnSync(process.execPath, [entry], { cwd: project, env, encoding: 'utf8', windowsHide: true,
      timeout: 15000, input: JSON.stringify({ action, project, ...fields }) });
    assert.ifError(run.error);
    assert.deepEqual(snapshot(), before, `${action} 不得修改项目、登记工单或创建运行态`);
    assert.equal(fs.existsSync(host), false);
    if (error) {
      assert.equal(run.status, 1, `${action} 应拒绝请求`);
      assert.equal(run.stdout, '');
      assert.match(run.stderr.trim(), error);
      assert(!run.stderr.includes(root), '拒绝信息不得泄露本机路径');
      return;
    }
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, '');
    return JSON.parse(run.stdout);
  }
  const unit = { id: 'count-order', goal: '汇总测试订单', inputs: ['fixtures/order.json'], write_scope: ['result.json'],
    done_when: ['总件数等于输入合计'], stop_when: ['完成或遇到输入差异'], budget: { max_steps: 12, max_minutes: 20 },
    launch: { scenario: 'simple_execution' } };
  const payload = { scope: '@local', baseRevision: call('readProject').projectRevision, preset: config.active_preset, unit };
  return { root, project, storage, file, write, config, unit, payload, call };
}

test('短工单预览不落盘；确认后导出标准 JSON，重复导出不重写且内容冲突不覆盖', t => {
  const { project, storage, unit, payload, call } = fixture(t);
  const preview = call('unitPreview', payload);
  assert.match(preview.revision, revision);
  assert.deepEqual(preview, { revision: preview.revision, folder: hash(project), name: `unit-${preview.revision}.json`,
    scene: 'simple_execution', preset: 'mixed' });
  assert.equal(fs.existsSync(storage), false);
  const fields = { ...payload, revision: preview.revision, confirm: true };
  assert.deepEqual(call('unitExport', fields), preview);
  const dir = path.join(storage, preview.folder, 'work-orders');
  const exported = path.join(dir, preview.name);
  const source = fs.readFileSync(exported, 'utf8');
  assert.deepEqual(JSON.parse(source), unit);
  assert.equal(source, JSON.stringify(unit, null, 2) + '\n');
  const prior = new Date('2020-01-01T00:00:00.000Z');
  fs.utimesSync(exported, prior, prior);
  const before = fs.statSync(exported);
  assert.deepEqual(call('unitExport', fields), preview);
  assert.deepEqual(fs.readdirSync(dir), [preview.name]);
  assert.equal(fs.statSync(exported).mtimeMs, before.mtimeMs);
  assert.equal(fs.readFileSync(exported, 'utf8'), source);
  fs.writeFileSync(exported, '已有不同内容\n');
  call('unitExport', fields, /内容不同/);
  assert.equal(fs.readFileSync(exported, 'utf8'), '已有不同内容\n');
});

test('确认缺失、内容或场景变化、活动方案或项目修订过期均不可导出', t => {
  const { storage, write, config, unit, payload, call } = fixture(t);
  const preview = call('unitPreview', payload);
  const fields = { ...payload, revision: preview.revision, confirm: true };
  call('unitExport', { ...fields, confirm: false }, /草稿或来源已变化/);
  call('unitExport', { ...fields, unit: { ...unit, goal: '目标已更新' } }, /草稿或来源已变化/);
  call('unitExport', { ...fields, unit: { ...unit, launch: { scenario: 'implementation' } } }, /草稿或来源已变化/);
  call('unitPreview', { ...payload, preset: 'project_balanced' }, /活动方案/);
  write(modelFile, { ...config, active_preset: 'project_balanced' });
  call('unitExport', fields, /重新读取/);
  const updated = { ...payload, preset: 'project_balanced', baseRevision: call('readProject').projectRevision };
  assert.notEqual(updated.baseRevision, payload.baseRevision);
  assert.notEqual(call('unitPreview', updated).revision, preview.revision);
  assert.equal(fs.existsSync(storage), false);
});

test('短工单只接受已有场景，不接受独立模型、协作覆盖和浏览器操作', t => {
  const { config, storage, unit, payload, call } = fixture(t);
  const currentTier = config.presets.mixed.scenarios.simple_execution.tier;
  const tier = Object.keys(config.models).find(id => id !== currentTier);
  assert(tier);
  for (const launch of [{ tier }, { ...unit.launch, tier }, { ...unit.launch, reasoning: 'high' },
    { ...unit.launch, team: { enabled: true, mode: 'subagent' } }, { scenario: 'unknown_scene' }]) {
    call('unitPreview', { ...payload, unit: { ...unit, launch } }, /项目已有场景/);
  }
  assert(Object.hasOwn(config.scenarios, 'browser_operation'));
  call('unitPreview', { ...payload, unit: { ...unit, launch: { scenario: 'browser_operation' } } }, /浏览器操作需使用专用方式/);
  assert.equal(fs.existsSync(storage), false);
});

test('项目外路径、配置与运行记录、硬链接和额外导出位置均被拒绝', t => {
  const { root, storage, file, write, unit, payload, call } = fixture(t);
  const outside = path.join(root, 'outside.json');
  fs.writeFileSync(outside, '边界文件');
  for (const name of ['../outside.json', outside, 'fixtures/../../outside.json', 'AGENTS.md', modelFile,
    '.devflow/environment.json', '.env.local', '_plan/autopilot/task/window.json']) {
    call('unitPreview', { ...payload, unit: { ...unit, inputs: [name] } }, /短单格式|不安全|不能指向/);
    call('unitPreview', { ...payload, unit: { ...unit, write_scope: [name] } }, /短单格式|不安全|不能指向/);
  }
  fs.linkSync(outside, file('linked.json'));
  call('unitPreview', { ...payload, unit: { ...unit, write_scope: ['linked.json'] } }, /独立文件/);
  write('directory/child.json', { ok: true });
  call('unitPreview', { ...payload, unit: { ...unit, inputs: ['directory'] } }, /独立文件/);
  const preview = call('unitPreview', payload);
  call('unitExport', { ...payload, confirm: true, revision: preview.revision, destination: outside }, /只接受短工单草稿字段/);
  assert.equal(fs.existsSync(storage), false);
  assert.equal(fs.readFileSync(outside, 'utf8'), '边界文件');
});
