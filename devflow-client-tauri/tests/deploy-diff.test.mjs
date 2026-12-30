import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {createHash} from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { deploy } from '../scripts/lib/deployment.cjs';
import core from '../../skills/axns-devflow-ext-autopilot/scripts/lib/core.cjs';
import policy from '../../skills/axns-devflow-ext-autopilot/scripts/lib/launch-policy.cjs';

const script = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
const config = JSON.parse(fs.readFileSync(new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url)));
const options = { initialize: false, associate: true, worktree: false, branch: 'main', autopilot: true, execution: false };
const environment = { version: 1, dsh: { maxRounds: 66, defaultEnabled: false }, browser: {
  version: 1, enabled: true, defaultPreset: 'wide', matrix: ['wide'],
  presets: [{ id: 'wide', name: '审阅尺寸', width: 1600, height: 900 }],
  overrides: [{ scope: 'scene', key: 'planning', preset: 'wide' }]
} };
const model = '_plan/model-routing.json', envFile = '.devflow/environment.json', settings = '.devflow/settings.json';
const agents = 'AGENTS.md', autopilot = '_plan/autopilot.json';
const declaration = 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\ntask_workspace: single\nintegration_branch: main\n';
const revision = /^[0-9a-f]{64}$/;

function setup(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'devflow-project-read-'));
  const project = path.join(root, '样例'), backups = path.join(root, 'backups');
  fs.mkdirSync(project);
  const previous = process.env.DEVFLOW_DEPLOY_HOME;
  process.env.DEVFLOW_DEPLOY_HOME = backups;
  t.after(() => {
    if (previous === undefined) delete process.env.DEVFLOW_DEPLOY_HOME;
    else process.env.DEVFLOW_DEPLOY_HOME = previous;
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    assert.match(path.basename(root), /^devflow-project-read-\w+$/);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  });
  const file = name => path.join(project, name);
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const read = name => fs.readFileSync(file(name), 'utf8');
  const payload = (action, fields) => ({ project, action, ...(['preview', 'apply'].includes(action) ? { config, options } : {}), ...fields });
  const call = (action, fields = {}) => deploy(payload(action, fields));
  function cli(action, fields = {}, failure = false) {
    const res = spawnSync(process.execPath, [script], { encoding: 'utf8', windowsHide: true, cwd: root,
      input: JSON.stringify(payload(action, fields)), env: { ...process.env, DSH_HOME: path.join(root, 'host'),
        PATH: project + path.delimiter + process.env.PATH } });
    assert.ifError(res.error);
    assert.equal(fs.existsSync(path.join(root, 'host')), false);
    assert.doesNotMatch(res.stdout + res.stderr, /never-export|sk-test-private|dangerous-file|other-file-body/);
    if (failure) {
      assert.notEqual(res.status, 0); assert.equal(res.stdout, ''); assert.match(res.stderr, /^[^\n]+\r?\n$/);
    } else {
      assert.equal(res.status, 0, res.stderr); assert.equal(res.stderr, '');
      return JSON.parse(res.stdout);
    }
  }
  return { project, backups, file, write, read, call, cli };
}

test('新项目无关联，读取只返回白名单模型表与环境，未初始化不创建任何文件', t => {
  const { project, cli, write, backups } = setup(t);
  const fresh = cli('readProject'), inspected = cli('inspect');
  assert.deepEqual(fresh, { config: null, modelFile: model, modelHash:'', projectRevision: inspected.projectRevision });
  assert.match(fresh.projectRevision, revision);
  assert.equal(inspected.associate, false); assert.equal(inspected.hasModel, false);
  assert.deepEqual(fs.readdirSync(project), []);
  write(agents, declaration + '# never-export');
  write(autopilot, { version: 1, model_config_file: 'route/local.json' });
  write('route/local.json', '\uFEFF' + JSON.stringify(config));
  write(settings, { version: 1, model_association: null, unknown: 'never-export' });
  write(envFile, environment);
  write('model-routing.json', { private: 'other-file-body' });
  const state = cli('inspect');
  assert.equal(state.hasDsh && state.hasBrowser && state.hasModel, true);
  assert.equal(state.associate, false);
  assert.notEqual(state.projectRevision, inspected.projectRevision);
  assert.deepEqual(cli('readProject'), { config, environment, modelFile: 'route/local.json', modelHash:createHash('sha256').update('\uFEFF'+JSON.stringify(config)).digest('hex'), projectRevision: state.projectRevision });
  cli('readProject', { modelFile: 'model-routing.json' }, true);
  assert.equal(fs.existsSync(backups), false);
});

test('旧项目缺少显式设置时沿用真实路由；工单覆盖在编辑和回滚后保持有效', t => {
  const { project, call, write, read, file } = setup(t);
  const task = '261227-A01-example';
  const launch = { default: { scenario: 'planning' }, tasks: { [task]: { tier: 'deepseek_main' } } };
  write(agents, declaration);
  write(autopilot, { version: 1, launch });
  write('model-routing.json', config);
  const before = call('readProject');
  assert.equal(call('inspect').associate, true);
  const route = () => {
    const ctx = core.context(project);
    assert.equal(ctx.enabled, true); assert.equal(ctx.cfg.execution.enabled, false);
    const effective = policy.resolve(ctx.cfg, task, 'P1');
    core.verify(ctx);
    assert.equal(effective.route_source, 'task');
    return effective.model.model;
  };
  assert.equal(route(), config.models.deepseek_main.model);
  const changed = structuredClone(config);
  changed.models.deepseek_main.model = 'test-v2';
  const input = { config: changed, baseRevision: before.projectRevision };
  const preview = call('preview', input);
  const result = call('apply', { ...input, confirm: true, revision: preview.revision });
  assert.equal(route(), 'test-v2'); assert.equal(fs.existsSync(file(model)), false);
  assert.deepEqual(JSON.parse(read(autopilot)).launch, launch);
  const undo = call('rollbackPreview', { record: result.record });
  call('rollback', { record: result.record, revision: undo.revision, confirm: true });
  assert.equal(route(), config.models.deepseek_main.model);
  assert.deepEqual(call('readProject'), before);
  assert.equal(fs.existsSync(file(settings)), false);
});

test('项目修订覆盖声明、计划、调度、模型、便携环境和设置；未选环境也防冲突', t => {
  const { call, write, backups } = setup(t);
  write(model, config); write(agents, declaration); write(autopilot, { version: 1 });
  const baseRevision = call('readProject').projectRevision;
  const preview = call('preview', { baseRevision });
  assert.throws(() => call('preview', { baseRevision: '' }), /重新读取/);
  write('unrelated.json', { test: 1 });
  assert.equal(call('inspect').projectRevision, baseRevision);
  let previous = baseRevision;
  for (const [name, data] of [[envFile, environment], [settings, { version: 1, model_association: null }],
    [agents, declaration + '# 变更'], [autopilot, { version: 1, slots: 4 }], [model, { ...config, active_preset: 'mixed' }],
    ['_plan/flow.md', '# 流程'], ['_plan/prompts/project.md', '# 项目'], ['_plan/prompts/acceptance.json', { enabled: false }]]) {
    write(name, data);
    const latest = call('readProject').projectRevision;
    assert.notEqual(latest, previous, name); assert.equal(call('inspect').projectRevision, latest);
    assert.throws(() => call('preview', { baseRevision: previous }), /重新读取/);
    assert.throws(() => call('apply', { revision: preview.revision, confirm: true }), /重新预览/);
    const updated = call('preview', { baseRevision: latest });
    assert.throws(() => call('apply', { baseRevision, revision: updated.revision, confirm: true }), /重新读取/);
    previous = latest;
  }
  assert.equal(fs.existsSync(backups), false);
});

test('结构化预览和反向差异不含正文、凭据或任意文本，未修改内容保留原有字节', t => {
  const { call, write, read, cli } = setup(t);
  const existing = structuredClone(config);
  existing.notes = ['never-export'];
  const incoming = structuredClone(existing);
  incoming.models.deepseek_main.model = 'example-v2';
  incoming.presets.mixed.scenarios.planning.tier = 'deepseek_main';
  incoming.active_preset = 'mixed'; incoming.notes = ['other-file-body'];
  incoming.models.deepseek_main.description = 'dangerous-file';
  write(model, existing); write(agents, declaration + '# never-export'); write(autopilot, { version: 1 });
  write(settings, { version: 1, model_association: { workspace_mode: 'single', preset: existing.active_preset }, extra: 'never-export' });
  write(envFile, environment);
  const same = { config: Object.fromEntries(Object.entries(existing).reverse()), environment };
  const clean = call('preview', same);
  assert.deepEqual(clean.diff, []); assert.ok(clean.files.every(item => item.action === 'unchanged'));
  const fields = { config: incoming, environment: { ...environment, dsh: { maxRounds: 88, defaultEnabled: false } } };
  const preview = cli('preview', fields);
  const find = (rows, pair) => rows.some(item => item.before === pair[0] && item.after === pair[1]);
  const pairs = [[existing.active_preset, 'mixed'], ['66', '88'], [existing.models.deepseek_main.model, 'example-v2'], ['codex_main', 'deepseek_main']];
  for (const pair of pairs) assert.ok(find(preview.diff, pair), JSON.stringify(pair));
  const { record } = cli('apply', { ...fields, revision: preview.revision, confirm: true });
  assert.equal(read(autopilot), JSON.stringify({ version: 1 }));
  const reverse = cli('rollbackPreview', { record });
  for (const [before, after] of pairs) assert.ok(find(reverse.diff, [after, before]));
  write(agents, declaration + '# 用户后续改动');
  assert.throws(() => call('rollback', { record, revision: reverse.revision, confirm: true }), /重新预览/);
  assert.equal(read(model), JSON.stringify(incoming, null, 2) + '\n');
});

test('拒绝借项目模型入口读取任意文件、单行凭据、未知字段或隐式类型转换', t => {
  const { call, cli, write, backups } = setup(t);
  write(agents, declaration);
  write(autopilot, { version: 1, model_config_file: 'dangerous-file.json' });
  write('dangerous-file.json', { account: 'never-export', password: 'sk-test-private' });
  cli('readProject', {}, true);
  cli('preview', {}, true);
  write(autopilot, { version: 1 });
  const cases = [
    doc => { doc.models.deepseek_main.apiKey = 'never-export'; },
    doc => { doc.presets.mixed.description = 'Bearer never-export'; },
    doc => { doc.notes = ['API_KEY=never-export']; },
    doc => { doc.models.deepseek_main.label = 'SECRET_KEY: never-export'; },
    doc => { doc.models.deepseek_main.provider = 'https://test:never-export@example.invalid'; },
    doc => { doc.models.claude_main.model = 'sk-test-private'; },
    doc => { doc.stage_scenarios.P1 = ['planning']; },
    doc => { doc.dsh.child_preset = ['dsh_native']; },
    doc => { doc.dsh.scenarios = [['planning']]; },
    doc => { doc.dsh.native_reasoning_models = [['codex_main']]; },
    doc => { doc.presets.mixed.scenarios = null; },
    doc => { doc.active_preset = 'claude_only'; },
  ];
  for (const change of cases) {
    const doc = structuredClone(config); change(doc); write(model, doc);
    assert.throws(() => call('readProject'), error => !/never-export|sk-test-private/.test(error.message));
  }
  cli('readProject', {}, true);
  write(model, config); write(envFile, { ...environment, extra: 'never-export' });
  cli('readProject', {}, true);
  write(envFile, { version: 1 });
  cli('preview', { config: { ...config, notes: ['cookie: never-export'] } }, true);
  assert.equal(fs.existsSync(backups), false);
});

test('含链接、外部路径、重名模型或旧版内联路由时拒绝读取和覆盖', t => {
  const { call, write, file } = setup(t);
  write(agents, declaration);
  for (const model_config_file of ['../private.json', 'C:/private.json', '.git/private.json', '.devflow/environment.json', '_plan/autopilot.json', 'NUL.json']) {
    write(autopilot, { version: 1, model_config_file });
    assert.throws(() => call('readProject'));
  }
  write(autopilot, { version: 1, tiers: { P1: 'default' } });
  assert.throws(() => call('readProject'), /内联/);
  write(autopilot, { version: 1 }); write(model, config); write('model-routing.json', config);
  assert.throws(() => call('readProject'), /多份/);
  fs.unlinkSync(file('model-routing.json'));
  fs.linkSync(file(model), file('alias'));
  assert.throws(() => call('readProject'), /链接/);
  fs.unlinkSync(file('alias'));
  fs.mkdirSync(file('outside'));
  fs.symlinkSync(file('outside'), file('.devflow'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => call('readProject'), /链接/);
});

test('繁多路由的单值截断、差异上限和换行保护', t => {
  const { call } = setup(t);
  const a = structuredClone(config);
  a.models.codex_main.model = 'x'.repeat(250);
  for (let i = 0; i < 30; i++) a.models['m' + i] = { ...a.models.codex_main };
  const { diff, warnings } = call('preview', { config: a, environment });
  assert.equal(diff.length, 120);
  assert.ok(diff.some(row => row.after.length === 160));
  assert.ok(warnings.some(message => message.includes('120')));
  for (const item of diff) {
    assert.deepEqual(Object.keys(item), ['field', 'before', 'after']);
    for (const text of Object.values(item)) { assert.ok(text.length <= 160); assert.doesNotMatch(text, /[\r\n]/); }
    assert.match(item.field, /^[a-z0-9一-龥 ·_…-]+$/i);
    for (const value of [item.before, item.after]) assert.match(value, /^(开启|关闭|已设置|已修改|Claude Code|[a-z0-9_./@:+,…-]*)$/i);
  }
  assert.doesNotMatch(JSON.stringify(diff), /审阅尺寸|主模型|擅长范围/);
});

test('读取过程检测并发变化；活动单工作区不允许切换分支', t => {
  const { call, write, file } = setup(t);
  write(model, config); write(agents, declaration); write(autopilot, { version: 1 });
  const original = fs.openSync;
  let changed = false;
  const hook = t.mock.method(fs, 'openSync', (name, ...args) => {
    if (!changed && name === file(model)) { changed = true; write(model, { ...config, active_preset: 'mixed' }); }
    return original(name, ...args);
  });
  assert.throws(() => call('readProject'), /已变化/);
  hook.mock.restore();
  write('_plan/.active_plan', '261227-A01-example');
  assert.throws(() => call('preview', { options: { ...options, branch: 'release' } }), /活动任务/);
});

test('拒绝调度命令，普通初始化、检测、回滚均不运行项目程序或钩子', t => {
  const { cli, call, file, write } = setup(t);
  const body = process.platform === 'win32' ? '@echo yes > unexpected' : '#!/bin/sh\necho yes > unexpected';
  for (const name of ['git.cmd', 'git', '.git/hooks/post-checkout', '.git/hooks/post-merge']) {
    write(name, body); fs.chmodSync(file(name), 0o755);
  }
  write('package.json', { scripts: { postinstall: 'echo yes > unexpected' } });
  const fields = { options: { ...options, initialize: true } };
  const p = cli('preview', fields);
  const result = cli('apply', { ...fields, confirm: true, revision: p.revision });
  assert.deepEqual(cli('readProject').config, config);
  const loaded = cli('verifyProject');
  assert.equal(loaded.state, 'loaded');
  assert.deepEqual(loaded.routes.map(route => route.stage), ['P0', 'P1', 'P2', 'P3', 'P4']);
  const undo = cli('rollbackPreview', { record: result.record });
  cli('rollback', { record: result.record, revision: undo.revision, confirm: true });
  assert.equal(cli('verifyProject').state, 'uninitialized');
  write(agents, declaration);
  write(autopilot, { version: 1, execution: { enabled: true, adapter: 'command', command: { file: 'git.cmd', args: [] } } });
  for (const action of ['readProject', 'inspect', 'preview', 'rollbackPreview']) {
    assert.throws(() => call(action, action === 'rollbackPreview' ? { record: result.record } : {}), /命令派发/);
  }
  assert.equal(cli('verifyProject').state, 'error');
  assert.equal(fs.existsSync(file('unexpected')), false);
});
