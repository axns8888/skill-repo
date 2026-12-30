import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyProject } from '../scripts/lib/verify-project.cjs';

const template = new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url);
const runner = fileURLToPath(new URL('../../skills/axns-devflow-ext-autopilot/scripts/runner.cjs', import.meta.url));
const entry = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
const id = '20261227-offline-check';
const agents = 'extensions: [autopilot]\ntask_workspace: single\nautopilot_config: _plan/autopilot.json\n';
const hash = text => createHash('sha256').update(text).digest('hex');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-verify-')));
  const project = path.join(root, '核验 项目');
  fs.mkdirSync(project);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(project, name);
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const doc = { ...JSON.parse(fs.readFileSync(template)), active_preset: 'mixed' };
  function setup(config = {}) {
    write('AGENTS.md', agents);
    write('_plan/autopilot.json', { version: 1, ...config });
    write('_plan/flow.md', '流程');
    write('_plan/prompts/project.md', '项目基线');
    write('_plan/model-routing.json', doc);
  }
  const tree = () => fs.readdirSync(project, { recursive: true }).sort().map(name =>
    [name, fs.lstatSync(file(name)).isFile() ? hash(fs.readFileSync(file(name))) : '']);
  function verify(taskId) {
    const before = tree();
    const result = verifyProject({ project, taskId });
    assert.deepEqual(tree(), before);
    assert.doesNotMatch(JSON.stringify(result), /not-for-display|sk-secret|owner-test|private-session/);
    return result;
  }
  // 运行已知的随包脚本，封闭主机配置与外部命令搜索路径；绝不启动模型进程。
  function cli(args, input, search = root) {
    const home = path.join(root, 'empty-home');
    const result = spawnSync(process.execPath, args, { cwd: project, encoding: 'utf8', input, windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, PATH: search, HOME: home, USERPROFILE: home, DSH_HOME: home, GIT_CONFIG_NOSYSTEM: '1' } });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  }
  const run = (action, ...args) => cli([runner, action, '--project', project, '--id', id, ...args]);
  return { root, project, file, write, doc, setup, verify, cli, run };
}

test('区分空目录、未关联、禁用扩展与关闭切模；未登记调度文件不得加载', t => {
  const { verify, write, setup } = fixture(t);
  assert.equal(verify().state, 'uninitialized');
  setup();
  write('.devflow/settings.json', { version: 1, model_association: null });
  assert.equal(verify().state, 'unlinked');
  write('.devflow/settings.json', { version: 1, model_association: { workspace_mode: 'single', preset: 'mixed' } });
  write('AGENTS.md', 'task_workspace: single\nautopilot_config: _plan/autopilot.json');
  assert.equal(verify().state, 'disabled');
  write('AGENTS.md', agents);
  write('_plan/autopilot.json', { version: 1, capabilities: { switch_model: { enabled: false } } });
  assert.equal(verify().state, 'disabled');
  assert.deepEqual(verify().routes, []);
  assert.equal(verify(id).state, 'disabled');
  write('AGENTS.md', 'extensions: [autopilot]');
  assert.equal(verify().state, 'error');
  const bare = fixture(t);
  bare.write('AGENTS.md', 'extensions: [autopilot]');
  bare.write('_plan/flow.md', '流程');
  bare.write('_plan/prompts/project.md', '项目基线');
  bare.write('model-routing.json', bare.doc);
  bare.write('.devflow/settings.json', { version: 1, model_association: { workspace_mode: 'single', preset: 'mixed' } });
  assert.equal(bare.verify().state, 'error');
});

test('非版本库无设置文件时采用唯一模型表，原始字节摘要与真实调度器一致', t => {
  const { project, write, doc, setup, verify, cli } = fixture(t);
  setup();
  const raw = '\uFEFF' + JSON.stringify(doc, null, 2).replaceAll('\n', '\r\n') + '\r\n';
  write('_plan/model-routing.json', raw);
  write('.devflow/environment.json', { version: 1, dsh: { defaultEnabled: false, maxRounds: 18 } });
  const report = verify();
  assert.equal(report.state, 'loaded', JSON.stringify(report.checks));
  assert.equal(report.preset, 'mixed');
  assert.equal(report.modelFile, '_plan/model-routing.json');
  assert.equal(report.configHash, hash(Buffer.from(raw)));
  assert.equal(report.configHash, cli([runner, 'route', '--project', project]).config_sha256);
  assert.deepEqual(report.routes.map(route => route.stage), ['P0', 'P1', 'P2', 'P3', 'P4']);
  assert.deepEqual(report.routes[2], { stage: 'P2', scenario: 'implementation', tier: 'codex_main', executor: 'codex',
    provider: doc.models.codex_main.provider, model: doc.models.codex_main.model, reasoning: 'high', source: 'stage' });
  const check = name => report.checks.find(row => row.label.includes(name));
  assert.equal(check('自动执行').status, 'warn');
  assert.equal(check('供应商').status, 'unknown');
  assert.equal(check('子任务').status, 'pass');
  assert.doesNotMatch(check('浏览器').detail, /默认尺寸/);
  assert.equal(check('期望').status, 'unknown');
  assert.match(check('期望').detail, /2 项/);
});

test('显式登记优先、默认回退和冲突处理；不将模型说明或工作流正文回传', t => {
  const { setup, write, doc, verify } = fixture(t);
  setup();
  write('model-routing.json', doc);
  assert.equal(verify().state, 'error');
  delete doc.stage_scenarios.P2;
  doc.notes = ['not-for-display'];
  doc.scenarios.browser_operation.browser = { mode: 'workflow', workflow: 'not-for-display' };
  write('routes/primary.json', doc);
  write('_plan/autopilot.json', { version: 1, model_config_file: 'routes/primary.json', launch: { default: { scenario: 'simple_execution' } } });
  const report = verify();
  assert.equal(report.modelFile, 'routes/primary.json');
  assert.equal(report.routes[2].source, 'default');
  assert.equal(report.routes[2].tier, 'deepseek_main');
  assert.equal(report.routes[2].reasoning, '');
});

test('真实登记、初始化、路由和接管命令：短工单覆盖高于任务及阶段，声明不是回执', t => {
  const { setup, write, file, doc, verify, run, project } = fixture(t);
  setup({ execution: { enabled: true, require_units: true }, launch: { tasks: { [id]: { tier: 'codex_main' } } } });
  const processDir = `_plan/process/${id}`;
  write('_plan/.active_plan', id);
  write(`${processDir}/unit.json`, { id: 'offline', goal: 'not-for-display', inputs: [], write_scope: [], done_when: ['测试'],
    stop_when: ['停止'], budget: { max_steps: 3, max_minutes: 5 }, launch: { scenario: 'simple_execution' } });
  write(`${processDir}/proof.md`, 'not-for-display');
  run('init', '--owner', 'owner-test', '--stage', 'P2', '--unit', 'unit.json');
  const declared = run('route');
  const { task } = verify(id);
  assert.equal(task?.source, 'unit');
  assert.equal(task.status, 'ready');
  assert.equal(task.stage, 'P2');
  assert.equal(declared.configured_route.model, doc.models.deepseek_main.model);
  assert.ok(task.configured.includes(declared.configured_route.model));
  assert.equal(task.effective, '');
  assert.equal(task.evidence, '');
  const claimed = run('claim', '--owner', 'owner-test', ...Object.entries(declared.configured_route).flatMap(([key, value]) => ['--' + key, value]));
  assert.equal(claimed.action, 'claimed');
  const args = ['--owner', 'owner-test', '--dispatch', claimed.request.dispatch_id];
  assert.equal(verify(id).task.effective, '');
  // 仅为回执格式边界测试提供合成请求头，绝不作为真实模型调用证据。
  run('takeover', ...args, '--session-id', 'private-session', '--cwd', project, '--effective-route', JSON.stringify(declared.configured_route));
  assert.match(verify(id).task.evidence, /不证明模型调用成功/);
  run('complete', ...args, '--evidence', 'proof.md', '--handoff');
  const completed = verify(id).task;
  assert.equal(completed.status, 'completed');
  assert.equal(completed.source, 'unit');
  assert.equal(completed.scene,'simple_execution');
  assert.equal(completed.preset,doc.active_preset);
  assert.equal(completed.configHash,declared.config_sha256);
  assert.equal(completed.actualRoute.model,declared.configured_route.model);
  assert.deepEqual(completed.actualRoute,completed.expectedRoute);
  assert.ok(completed.configured.includes(declared.configured_route.model));
  assert.ok(completed.effective.includes(declared.configured_route.model));
  assert.match(completed.evidence, /历史记录/);
  const name = `_plan/autopilot/${id}/receipts/${claimed.request.dispatch_id}.json`;
  const receipt = JSON.parse(fs.readFileSync(file(name)));
  delete receipt.launch_snapshot;write(name,receipt);
  const legacy=verify(id).task;
  assert.equal(legacy.scene,'');assert.equal(legacy.configHash,'');assert.equal(legacy.configured,'');
  assert.equal(legacy.actualRoute.model,declared.configured_route.model);
  receipt.route_evidence.source = 'config_declared';
  write(name, receipt);
  assert.equal(verify(id).task.effective, '');
  receipt.dispatch_id = '0'.repeat(64);
  write(name, receipt);
  assert.equal(verify(id).state, 'error');
});

test('拒绝伪造登记、越界模型、凭据、硬链接及项目命令；不启动项目自带程序', t => {
  const { root, project, file, setup, write, doc, verify, cli } = fixture(t);
  setup();
  assert.equal(verify(id).state, 'error');
  assert.equal(verify('../task').state, 'error');
  write('_plan/autopilot.json', { version: 1, model_config_file: '../outside.json' });
  assert.equal(verify().state, 'error');
  write('_plan/autopilot.json', { version: 1, execution: { enabled: true, adapter: 'command', command: { file: 'not-for-display', args: [] } } });
  assert.equal(verify().state, 'error');
  write('_plan/autopilot.json', { version: 1 });
  write('git.cmd', '@echo invoked > sentinel');
  write('git', '#!/bin/sh\necho invoked > sentinel\n');
  fs.chmodSync(file('git'), 0o755);
  write('.git/config', '[core]\n fsmonitor = not-for-display\n');
  const result = cli([entry], JSON.stringify({ action: 'verifyProject', project }), project);
  assert.equal(result.state, 'loaded');
  assert.equal(fs.existsSync(file('sentinel')), false);
  write('_plan/model-routing.json', { ...doc, notes: ['sk-secret'] });
  assert.equal(verify().state, 'error');
  write('_plan/model-routing.json', doc);
  fs.linkSync(file('_plan/model-routing.json'), path.join(root, 'linked.json'));
  assert.equal(verify().state, 'error');
});
