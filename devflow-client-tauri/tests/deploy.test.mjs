import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { deploy } from '../scripts/lib/deployment.cjs';

const script = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
const config = JSON.parse(fs.readFileSync(new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url)));
const environment = { version: 1, dsh: { maxRounds: 77, defaultEnabled: false } };
const options = { initialize: true, associate: true, worktree: false, branch: 'main', autopilot: true, execution: false };
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-deploy-test-'));
  const project = path.join(root, '已有 项目'), home = path.join(root, 'backups');
  fs.mkdirSync(project);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(project, name);
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const read = name => fs.readFileSync(file(name), 'utf8');
  const payload = { project, config, environment, options };
  function call(action, fields = {}, fail = false) {
    const input = JSON.stringify({ ...(action === 'apply' || action === 'preview' ? payload : { project }), action, ...fields });
    const result = spawnSync(process.execPath, [script], { input, encoding: 'utf8', windowsHide: true, cwd: project,
      env: { ...process.env, DEVFLOW_DEPLOY_HOME: home, DSH_HOME: path.join(root, 'host') } });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, /sensitive-value|active_preset|defaultEnabled/);
    assert.equal(fs.existsSync(path.join(root, 'host')), false);
    if (fail) {
      assert.notEqual(result.status, 0); assert.equal(result.stdout, ''); assert.match(result.stderr, /^[^\n]+\r?\n$/);
      return result.stderr;
    }
    assert.equal(result.status, 0, result.stderr); assert.equal(result.stderr, '');
    return JSON.parse(result.stdout);
  }
  return { project, home, file, write, read, payload, call };
}

test('初始化只补缺失文件，预览只读、执行校验、重复执行不改写、撤销可恢复', t => {
  const { call, file, project, read, write, home } = setup(t);
  write('_plan/flow.md', 'sensitive-value');
  write('AGENTS.md', '# 用户规则\r\nextensions:\r\n  - extra\r\n');
  assert.equal(call('inspect').initialized, false);
  const preview = call('preview');
  assert.deepEqual(fs.readdirSync(project).sort(), ['AGENTS.md', '_plan']);
  assert.equal(fs.existsSync(home), false);
  assert.ok(preview.files.length > 20);
  const { revision } = preview;
  call('apply', { revision }, true);
  call('apply', { confirm: true, revision, options: { ...options, associate: false } }, true);
  const result = call('apply', { revision, confirm: true });
  assert.equal(result.verified, true);
  assert.match(read('AGENTS.md'), /用户规则\r\nextensions: \[extra, autopilot\]/);
  assert.equal(read('_plan/flow.md'), 'sensitive-value');
  assert.deepEqual(JSON.parse(read('_plan/model-routing.json')), config);
  assert.deepEqual(JSON.parse(read('.devflow/environment.json')), environment);
  assert.deepEqual(JSON.parse(read('.devflow/settings.json')).model_association, { workspace_mode: 'single', preset: config.active_preset });
  assert.equal(call('history').records[0].id, result.record);
  assert.equal(call('inspect').hasDsh, true);
  assert.ok(call('preview').files.every(row => row.action === 'unchanged'));
  const record = result.record, reverse = call('rollbackPreview', { record });
  call('rollback', { record, revision: reverse.revision }, true);
  const restored = call('rollback', { record, revision: reverse.revision, confirm: true });
  assert.equal(read('AGENTS.md'), '# 用户规则\r\nextensions:\r\n  - extra\r\n');
  assert.equal(fs.existsSync(file('_plan/model-routing.json')), false);
  assert.equal(fs.existsSync(file('_plan/prompts/project.md')), false);
  assert.equal(call('history').records[0].kind, 'rollback');
  assert.ok(call('rollbackPreview', { record: restored.record }).files.some(row => row.action === 'create'));
});

test('已有项目复用登记模型，保留无关设置，自动执行需单独授权', t => {
  const { call, read, write, file } = setup(t);
  write('AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  write('_plan/autopilot.json', { version: 1, model_config_file: 'route/local.json', slots: 4, execution: { timeout_seconds: 45 } });
  write('route/local.json', config);
  write('.devflow/settings.json', { version: 1, model_association: null, extra: 'sensitive-value' });
  write('.devflow/environment.json', environment);
  const fields = { options: { ...options, initialize: false, execution: true }, environment: undefined };
  const { revision } = call('preview', fields);
  call('apply', { ...fields, revision, confirm: true }, true);
  call('apply', { ...fields, revision, confirm: true, confirmExecution: true });
  assert.equal(fs.existsSync(file('_plan/model-routing.json')), false);
  assert.equal(JSON.parse(read('_plan/autopilot.json')).execution.timeout_seconds, 45);
  assert.equal(JSON.parse(read('.devflow/settings.json')).extra, 'sensitive-value');
  assert.equal(read('.devflow/environment.json'), JSON.stringify(environment));
  const disabled = { options: { ...options, initialize: false } };
  const result = call('apply', { ...disabled, revision: call('preview', disabled).revision, confirm: true });
  const record = result.record, undo = call('rollbackPreview', { record });
  assert.ok(undo.warnings.includes('回滚将重新启用自动执行，请单独确认'));
  call('rollback', { record, revision: undo.revision, confirm: true }, true);
  call('rollback', { record, revision: undo.revision, confirm: true, confirmExecution: true });
  assert.equal(call('inspect').execution, true);
});

test('拒绝失效预览、文件冲突、跨路径回滚和篡改备份', t => {
  const { call, home, write } = setup(t);
  const fields = { options: { ...options, initialize: false } };
  const { revision } = call('preview', fields);
  write('AGENTS.md', '# 原有规范');
  call('apply', { ...fields, revision, confirm: true }, true);
  const { record } = call('apply', { ...fields, revision: call('preview', fields).revision, confirm: true });
  call('rollbackPreview', { record: '../other' }, true);
  write('.devflow/environment.json', { version: 1 });
  call('rollbackPreview', { record }, true);
  write('.devflow/environment.json', JSON.stringify(environment) + '\n');
  const backup = path.join(home, fs.readdirSync(home)[0], record + '.json');
  const data = JSON.parse(fs.readFileSync(backup, 'utf8'));
  data.changes[0].name = '../evil';
  fs.writeFileSync(backup, JSON.stringify(data));
  assert.match(call('rollbackPreview', { record }, true), /篡改/);
});

test('拒绝共享、旧内联、未知配置、命令派发和可疑环境，错误不回显内容', t => {
  const { call, write } = setup(t);
  const fields = { options: { ...options, initialize: false } };
  call('preview', { ...fields, environment: { version: 1, password: 'sensitive-value' } }, true);
  call('preview', { ...fields, config: { ...config, active_preset: 'sensitive-value' } }, true);
  call('preview', { ...fields, options: { ...options, execution: true, autopilot: false } }, true);
  write('AGENTS.md', 'extensions: sensitive-value');
  call('preview', fields, true);
  write('AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  for (const bad of [{ model_config_file: '../shared.json' }, { models: {} }, { version: 7 },
    { execution: { adapter: 'command', command: { file: 'sensitive-value', args: [] } } }]) {
    write('_plan/autopilot.json', { version: 1, ...bad });
    call('preview', fields, true);
  }
});

test('只允许已存在的本地集成分支，活动任务阻止工作区变更与回滚', t => {
  const { call, write, file } = setup(t);
  const fields = { options: { ...options, initialize: false, worktree: true } };
  call('preview', fields, true);
  write('.git/refs/heads/main', 'a'.repeat(40));
  const { revision } = call('preview', fields);
  write('_plan/active/T.pointer', { worktree: 'active' });
  call('apply', { ...fields, confirm: true, revision }, true);
  fs.unlinkSync(file('_plan/active/T.pointer'));
  const { record } = call('apply', { ...fields, confirm: true, revision });
  assert.equal(call('inspect').worktree, true);
  write('_plan/active/T.pointer', { worktree: 'active' });
  call('rollbackPreview', { record }, true);
});

test('目录链接与硬链接不得读写', t => {
  const { call, write, file, home } = setup(t);
  const fields = { options: { ...options, initialize: false } };
  write('model-routing.json', config);
  fs.linkSync(file('model-routing.json'), file('alias'));
  call('preview', fields, true);
  fs.unlinkSync(file('alias'));
  fs.mkdirSync(home);
  fs.symlinkSync(home, file('.devflow'), process.platform === 'win32' ? 'junction' : 'dir');
  call('preview', fields, true);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('中途写入失败按反序自动还原，清除本次新增文件且不登记成功历史', t => {
  const { home, payload, read, write, file } = setup(t);
  const previous = process.env.DEVFLOW_DEPLOY_HOME;
  process.env.DEVFLOW_DEPLOY_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DEVFLOW_DEPLOY_HOME;
    else process.env.DEVFLOW_DEPLOY_HOME = previous;
  });
  write('model-routing.json', config);
  write('AGENTS.md', '# 项目规范');
  const input = { ...payload, options: { ...options, initialize: false } };
  const { revision } = deploy({ ...input, action: 'preview' });
  const original = fs.renameSync;
  const rename = t.mock.method(fs, 'renameSync', (src, target) => {
    if (target === file('AGENTS.md')) throw Error('模拟原子替换失败');
    return original(src, target);
  });
  assert.throws(() => deploy({ ...input, action: 'apply', revision, confirm: true }), /模拟原子替换失败/);
  rename.mock.restore();
  assert.equal(read('model-routing.json'), JSON.stringify(config));
  assert.equal(read('AGENTS.md'), '# 项目规范');
  assert.equal(fs.existsSync(file('.devflow')), false, fs.existsSync(file('.devflow')) ? JSON.stringify(fs.readdirSync(file('.devflow'))) : '');
  assert.deepEqual(deploy({ project: input.project, action: 'history' }).records, []);
});
