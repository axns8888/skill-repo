'use strict';
const test = require.main === module ? require('node:test') : () => {};
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const scripts = path.resolve(__dirname, '../skills/axns-devflow-ext-autopilot/scripts');
const worktree = path.resolve(__dirname, '../skills/axns-devflow-ext-worktree/scripts/worktree.cjs');
const handoffCheck = require('../devflow-client-tauri/scripts/lib/handoff.cjs').run;
const id = '20261227-scene-lifecycle';
const record = `_plan/process/${id}`;
const runtime = `_plan/autopilot/${id}`;
// 项目与手册是临时样本，会话标识和请求头仅作模拟；调度走本仓命令行，不启动平台或访问模型。
const mockA = { executor: 'dsh', provider: 'offline-fixture', model: 'mock-a' };
const mockB = { ...mockA, model: 'mock-b' };

function put(root, file, value) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value));
}
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function invoke(cwd, file, ...args) {
  // 不继承外部仓库、索引或提交钩子；所有临时仓库均在系统临时目录内。
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_CEILING_DIRECTORIES: os.tmpdir(), GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(cwd, '.fixture-gitconfig'), GIT_AUTHOR_NAME: 'Fixture', GIT_COMMITTER_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' });
  return spawnSync(file, args, { cwd, env, encoding: 'utf8', windowsHide: true });
}
function json(result, status = 0) {
  assert.equal(result.status, status, result.error?.message || result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}
function git(root, ...args) {
  const result = invoke(root, 'git', ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function runner(root, taskId) {
  return (command, ...args) => invoke(root, process.execPath, path.join(scripts, 'runner.cjs'),
    command, '--project', root, '--id', taskId, ...args);
}
function workspace(root, command, ...args) {
  return json(invoke(root, process.execPath, worktree, command, '--project', root, '--id', id, ...args));
}

// 沿用 model-config、progress-recovery 及 autopilot-runner 的隔离夹具结构。
function fixture(t, { useWorktree = false, localGit = false } = {}) {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'scene-lifecycle-')));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(temp)), fs.realpathSync(os.tmpdir()));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, 'project');
  // 切换预设用业务快照外的隔离表；客户端接续预检用标准项目模型表。
  const models = path.join(localGit ? root : temp, localGit ? '_plan/model-routing.json' : 'models.json');
  const scenes = ['planning', 'implementation', 'simple_execution', 'documentation', 'review', 'testing'];
  put(path.dirname(models), path.basename(models), { version: 1, active_preset: 'first',
    models: { a: { label: '模拟甲', enabled: true, ...mockA }, b: { label: '模拟乙', enabled: true, ...mockB } },
    scenarios: Object.fromEntries(scenes.map(key => [key, { label: key, description: '隔离测试' }])),
    stage_scenarios: { P2: 'implementation', P4: 'review' },
    presets: { first: { label: '方案甲', description: '隔离测试', default: { tier: 'a' } },
      second: { label: '方案乙', description: '仅简单执行不同', default: { tier: 'a' },
        scenarios: { simple_execution: { tier: 'b' } } } } });
  put(root, 'AGENTS.md', (useWorktree
    ? 'extensions: [autopilot, worktree]\ntask_workspace: worktree\nintegration_branch: main\n'
    : 'extensions: [autopilot]\ntask_workspace: single\n') + 'autopilot_config: _plan/autopilot.json\n');
  put(root, '_plan/autopilot.json', { version: 1, model_config_file: localGit ? '_plan/model-routing.json' : models,
    execution: { enabled: true, adapter: 'session', require_units: true, require_progress_manifest: true } });
  put(root, 'manual.json', { version: 'v1', title: '使用手册', text: '请在设置页选择工作区。' });
  let taskRoot = root;
  if (useWorktree) {
    put(root, '_plan/prompts/acceptance.json', { version: 1, human_acceptance: { enabled: true, blocking: true } });
    put(root, '.gitignore', '/_plan/autopilot/\n/.worktrees/\n/_plan/active/\n/_plan/archive/\n/_plan/registry.jsonl\n');
    git(root, 'init', '-b', 'main'); git(root, 'add', '.'); git(root, 'commit', '-m', 'fixture');
    put(temp, 'manifest.json', { scope: ['manual.json'], shared_claims: [], depends_on: [], owner: 'fixture/setup' });
    taskRoot = workspace(root, 'register', '--manifest', path.join(temp, 'manifest.json')).worktree;
    assert.equal(path.resolve(taskRoot), path.join(root, '.worktrees', id));
  } else {
    put(root, '_plan/.active_plan', id);
    if (localGit) {
      put(root, '_plan/prompts/project.md', '隔离项目基线');
      put(root, '_plan/flow.md', '隔离执行流程');
      put(root, '.gitignore', '/_plan/autopilot/\n');
      git(root, 'init', '-b', 'main'); git(root, 'add', '.'); git(root, 'commit', '-m', 'fixture');
    }
  }
  return { root, taskRoot, models, run: runner(root, id) };
}
function unit(root, key, title, scenario = 'simple_execution', depends_on = [], inputs = ['manual.json']) {
  const file = `${key}.json`;
  put(root, `${record}/${file}`, { id: key, goal: title, inputs, write_scope: [record],
    done_when: [title], stop_when: ['完成核验或出现阻断'], budget: { max_steps: 8, max_minutes: 10 }, launch: { scenario } });
  return { id: key, title, file, depends_on };
}
function delivery(root, units) {
  put(root, `${record}/execution-plan.json`, { version: 1, task_id: id, units });
  put(root, `${record}/delivery-items.json`, { version: 1, task_id: id, items: units.map(u => ({
    id: u.id, title: u.title, unit_ids: [u.id], depends_on: u.depends_on, acceptance: [u.title], kind: 'business',
    environment: { version: 'v1', role: u.id === 'permission' ? 'admin' : 'reader', account: 'offline-fixture' },
    required_evidence: [u.id === 'title' ? 'acceptance.md' : `${u.id}.proof`] })) });
}
function init(run, file, stage = 'P2') {
  json(run('init', '--stage', stage, '--owner', 'fixture/setup', '--unit', file));
}
function claimArgs(owner, header) {
  return ['--owner', owner, '--executor', header.executor, '--provider', header.provider, '--model', header.model];
}
const binding = q => ['--owner', q.owner, '--dispatch', q.dispatch_id];
function claim(run, owner, header = mockA) {
  const { request } = json(run('claim', ...claimArgs(owner, header)));
  assert.equal(request.route_status, 'route_declared');
  assert.equal(request.route_source, 'unit');
  assert.deepEqual(request.route, header);
  return request;
}
function takeover(run, request, session = `mock/${request.owner}`, header = mockA) {
  return run('takeover', ...binding(request), '--session-id', session, '--cwd', request.cwd,
    '--effective-route', JSON.stringify(header));
}
function take(run, owner, header = mockA) {
  const request = claim(run, owner, header);
  const ack = json(takeover(run, request, undefined, header));
  assert.equal(ack.work_permitted, true);
  return request;
}
function verifyItem(run, q) {
  const item = read(path.join(q.record_dir, 'delivery-items.json')).items.find(i => i.id === q.work_unit.spec.id);
  const result = json(run('evidence', ...binding(q), '--item', item.id, '--kind', item.kind, '--result', 'passed',
    '--assertion', item.acceptance[0], '--env', JSON.stringify(item.environment), '--evidence-file', item.required_evidence[0]));
  assert.equal(result.duplicate, false);
}

test('同场景切换预设：保留在途请求，新短单按预览领取（模拟请求头）', t => {
  const { root, models, run } = fixture(t);
  const config = (op, ...args) => json(invoke(root, process.execPath, path.join(scripts, 'model-config.cjs'),
    op, '--file', models, ...args));
  const preview = () => config('preview', '--scenario', 'simple_execution');
  const title = '核对手册标题';
  const units = [unit(root, 'one', title), unit(root, 'two', title)];
  put(root, `${record}/execution-plan.json`, { version: 1, task_id: id, units });
  init(run, units[0].file);
  const before = preview();
  const first = take(run, 'first');
  assert.deepEqual(first.launch_context, { preset: 'first', scenario: 'simple_execution' });
  assert.deepEqual(first.route, before.route);
  const window = path.join(root, runtime, 'window.json');
  const original = read(window);
  assert.equal(config('use', '--preset', 'second').applies_to, 'new_sessions_only');
  const after = preview();
  assert.deepEqual(after.route, mockB);
  const runningReport=json(run('route'));
  assert.deepEqual(runningReport.configured_route,first.route);
  assert.deepEqual(runningReport.effective_route,first.route);
  assert.equal(runningReport.launch_snapshot.config_sha256,first.config_sha256);
  assert.notEqual(runningReport.config_sha256,first.config_sha256);
  assert.equal(json(run('claim', ...claimArgs('second', mockB))).reason, 'window_active');
  assert.deepEqual(read(window), original, '切换预设或重复领取不得覆盖旧派发');
  const sample = read(path.join(root, 'manual.json'));
  assert.equal(sample.title, '使用手册');
  put(root, `${record}/one.md`, sample.title);
  const previous = json(run('yield', ...binding(first), '--evidence', 'one.md', '--next-unit', units[1].file)).receipt;
  assert.equal(previous.route_status, 'route_verified');
  assert.deepEqual(previous.effective_route, before.route);
  assert.equal(previous.launch_snapshot.scenario, 'simple_execution');
  assert.equal(previous.launch_snapshot.preset, 'first');
  assert.equal(previous.launch_snapshot.config_sha256, first.config_sha256);
  assert.deepEqual(previous.launch_snapshot.route, before.route);
  assert.equal(json(run('claim', ...claimArgs('second', mockA)), 2).reason, 'session_model_mismatch');
  const second = take(run, 'second', mockB);
  assert.deepEqual(second.launch_context, { preset: 'second', scenario: 'simple_execution' });
  assert.deepEqual(second.route, after.route);
  assert.deepEqual(second.team, first.team);
  assert.deepEqual(second.work_unit.spec, { ...first.work_unit.spec, id: 'two' });
  assert.equal(second.previous_dispatch_id, first.dispatch_id);
  assert.notEqual(second.dispatch_id, first.dispatch_id);
  const recheck = read(path.join(root, 'manual.json'));
  assert.equal(recheck.title, sample.title);
  put(root, `${record}/two.md`, recheck.title);
  const result = json(run('complete', ...binding(second), '--evidence', 'two.md', '--handoff'));
  assert.equal(result.receipt.route_status, 'route_verified');
  assert.deepEqual(result.receipt.effective_route, after.route);
  assert.notEqual(previous.launch_snapshot.config_sha256, result.receipt.launch_snapshot.config_sha256);
  assert.equal(result.receipt.launch_snapshot.preset,'second');
  assert.deepEqual(result.receipt.launch_snapshot.route, after.route);
  const finishedReport=json(run('route'));
  assert.deepEqual(finishedReport.configured_route,after.route);
  assert.deepEqual(finishedReport.effective_route,after.route);
  assert.equal(finishedReport.launch_snapshot.config_sha256,second.config_sha256);
  assert.deepEqual(read(path.join(root, runtime, 'receipts', `${first.dispatch_id}.json`)), previous);
});

test('登记为简单执行仍要求清单、技术证据和阻塞式人工验收', t => {
  const { root, taskRoot, run } = fixture(t, { useWorktree: true });
  const base = git(root, 'rev-parse', 'main');
  const check = unit(taskRoot, 'title', '标题为使用手册');
  init(run, check.file, 'P4');
  const missing = json(run('claim', ...claimArgs('checker', mockA)), 2).decisions[0];
  assert.equal(missing.reason, 'execution_plan_missing');
  assert.equal(missing.dispatch_allowed, false);
  assert.equal(fs.existsSync(path.join(root, runtime, 'window.json')), false);
  delivery(taskRoot, [check]);
  const q = take(run, 'checker');
  assert.equal(q.launch_context.scenario, 'simple_execution');
  assert.equal(q.cwd, taskRoot);
  const sample = read(path.join(taskRoot, 'manual.json'));
  assert.equal(sample.title, '使用手册');
  put(taskRoot, `${record}/acceptance.md`, `离线样本标题核对：${sample.title}；人工待确认。`);
  const { head } = workspace(taskRoot, 'commit');
  assert.notEqual(head, base);
  const complete = () => run('complete', ...binding(q), '--accepted-head', head, '--evidence', 'acceptance.md', '--handoff');
  const incomplete = complete();
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /delivery_incomplete/);
  verifyItem(run, q);
  assert.equal(json(complete()).receipt.head, head);
  const stage = read(path.join(root, runtime, 'stage.json'));
  assert.deepEqual(stage.acceptance, { result: 'passed', accepted_head: head });
  assert.equal(stage.human_acceptance, undefined);
  const finish = json(run('finish'));
  assert.equal(finish.action, 'hold');
  assert.equal(finish.assessment.decisions[0].reason, 'awaiting_human_acceptance');
  assert.equal(finish.assessment.decisions[0].human_acceptance, 'pending');
  assert.equal(git(root, 'rev-parse', 'main'), base);
  assert.equal(git(taskRoot, 'rev-parse', 'HEAD'), head);
});

function precheck(root, taskId, state, blocks) {
  const result = handoffCheck({ action: 'handoffCheck', project: root, taskId });
  assert.equal(result.summary.state, state);
  assert.equal(result.blocked, blocks.length > 0);
  assert.deepEqual(result.summary.blocks, blocks);
  assert.deepEqual(result.checks.filter(check => check.level === 'block').map(check => check.id), blocks);
  return result;
}

// 乙在新 Node 进程运行，交接入口只接收隔离项目与工单编号；没有真实平台会话或模型请求。
function resumeCitation(root, taskId) {
  const run = runner(root, taskId);
  const window = path.join(root, '_plan/autopilot', taskId, 'window.json');
  const originalCheck=precheck(root, taskId, 'ready', ['authority']);
  const brief = json(run('brief'));
  assert.equal(brief.window, null);
  assert.equal(brief.receipt.outcome, 'yield');
  assert.equal(brief.decision.reason, 'delivery_item_paused');
  const plan = json(run('plan'));
  assert.deepEqual(plan.plan, brief.execution_plan.plan);
  const dir = path.dirname(path.join(brief.cwd, plan.plan.file));
  const items = plan.progress.delivery.items;
  const imported = items.find(i => i.id === 'import');
  assert.equal(imported.business_verified, true);
  assert.equal(imported.evidence[0].source_dispatch, brief.last_success_step.dispatch_id);
  assert.equal(imported.evidence[0].evidence_path, brief.last_success_step.evidence_path);
  const receipt = read(brief.receipt.file);
  assert.equal(receipt.dispatch_id, brief.last_success_step.dispatch_id);
  assert.equal(receipt.next_unit.sha256, brief.work_unit.sha256);
  const permission = items.find(i => i.id === 'permission');
  assert.equal(permission.status, 'paused');
  assert.match(permission.blocker, /等待管理员/);
  const available = items.filter(i => i.status === 'pending' && !i.waiting_for.length);
  assert.deepEqual(available.map(i => i.id), ['citation']);
  const next = plan.units.find(u => available[0].unit_ids.includes(u.id));
  const source = read(path.join(brief.cwd, next.inputs[0]));
  const document = read(brief.last_success_step.evidence_path);
  assert.equal(imported.evidence[0].env.version, source.version);
  assert.deepEqual(document, source);
  assert.equal(json(run('claim', ...claimArgs('reader', mockA)), 2).decisions[0].reason, 'delivery_item_paused');
  const denied = run('prepare', '--owner', 'fixture/continue', '--unit', receipt.next_unit.file);
  assert.equal(denied.status, 1);
  assert.match(denied.stderr, /delivery_item_paused/);
  assert.equal(fs.existsSync(window), false);
  json(run('prepare', '--owner', 'fixture/continue', '--unit', next.file));
  const prepared = json(run('brief'));
  assert.equal(prepared.execution_plan.next_unit_id, next.id);
  assert.equal(prepared.receipt.next_unit, receipt.next_unit.file, '历史回执仍应指向被暂停的旧短单');
  assert.equal(prepared.work_unit.id, next.id);
  assert.equal(prepared.work_unit.sha256, next.sha256);
  assert.equal(prepared.decision.action, 'advance');
  const availableCheck = precheck(root, taskId, 'ready', []);
  assert.equal(availableCheck.checks.find(check => check.id === 'authority').level, 'warn');
  assert.equal(availableCheck.summary.receipt,originalCheck.summary.receipt);
  assert.notEqual(availableCheck.summary.nextUnit,originalCheck.summary.nextUnit);
  const oldOwner = run('claim', ...claimArgs(receipt.owner, mockA));
  assert.equal(oldOwner.status, 1);
  assert.match(oldOwner.stderr, /独立 owner/);
  assert.equal(fs.existsSync(window), false);
  const q = claim(run, 'reader');
  assert.notEqual(q.owner, receipt.owner);
  assert.notEqual(q.dispatch_id, receipt.dispatch_id);
  assert.equal(q.previous_dispatch_id, receipt.dispatch_id);
  assert.equal(q.previous_session_id, receipt.session_id);
  assert.equal(q.worktree_snapshot, receipt.worktree_snapshot);
  assert.equal(q.work_unit.sha256, next.sha256);
  assert.equal(q.launch_context.scenario, 'testing');
  assert.equal(read(window).acknowledged_at, undefined);
  const beforeTakeover = run('heartbeat', ...binding(q), '--steps', '1');
  assert.equal(beforeTakeover.status, 1);
  assert.match(beforeTakeover.stderr, /尚未 takeover/);
  const inFlight = ['authority', 'stage', 'evidence', 'version', 'config', 'route'];
  precheck(root, taskId, 'running', inFlight);
  const oldSession = takeover(run, q, receipt.session_id);
  assert.equal(oldSession.status, 1);
  assert.match(oldSession.stderr, /新的平台会话/);
  const ack = json(takeover(run, q));
  assert.equal(ack.work_permitted, true);
  assert.notEqual(ack.session_id, receipt.session_id);
  assert.equal(read(window).session_id, ack.session_id);
  assert.equal(read(window).route_evidence.source, 'platform_session_header'); // 夹具传入的模拟头。
  precheck(root, taskId, 'running', inFlight);
  const active = read(window);
  const oldCallback = run('heartbeat', ...binding(receipt), '--steps', '1');
  assert.equal(oldCallback.status, 1);
  assert.match(oldCallback.stderr, /回调与已完成回执不匹配/);
  assert.deepEqual(read(window), active);
  assert.equal(json(run('heartbeat', ...binding(q), '--steps', '1')).work_permitted, true);
  const citation = read(path.join(brief.cwd, next.inputs[1]));
  assert.equal(citation.title, document.title);
  assert.ok(citation.quote && document.text.includes(citation.quote));
  put(dir, 'citation.proof', citation);
  verifyItem(run, q);
  // 管理员尚未到场，交还执行权，不能把独立核对完成写成整阶段通过。
  const successor = json(run('yield', ...binding(q), '--evidence', 'citation.proof', '--next-unit', receipt.next_unit.file)).receipt;
  assert.equal(successor.owner, q.owner);
  assert.equal(successor.session_id, ack.session_id);
  assert.equal(successor.unit_id, next.id);
  assert.equal(successor.route_status, 'route_verified'); // 仅验证模拟请求头与路由一致。
  assert.equal(fs.existsSync(window), false);
  precheck(root, taskId, 'ready', ['authority']);
  return { pid: process.pid, dispatch: successor.dispatch_id, unit: successor.unit_id };
}
module.exports = { resumeCitation };

test('损坏展示缓存后仅凭项目与编号恢复：权限暂停、引用可办、导入不重放', t => {
  const { root, run } = fixture(t, { localGit: true });
  const first = unit(root, 'import', '只导入一次手册', 'documentation');
  const permission = unit(root, 'permission', '管理员核实权限', 'review', ['import']);
  const citation = unit(root, 'citation', '核对引用来源和原文', 'testing', ['import'], ['manual.json', `${record}/answer.json`]);
  delivery(root, [first, permission, citation]);
  put(root, `${record}/answer.json`, { title: '使用手册', quote: '选择工作区' });
  init(run, first.file);
  const q = take(run, 'writer');
  const source = fs.readFileSync(path.join(root, 'manual.json'), 'utf8');
  const imported = path.join(q.record_dir, 'import.proof');
  // 模拟追加式导入；重放会新增一行，而不是覆盖成相同内容。
  fs.appendFileSync(imported, source + '\n');
  assert.equal(fs.readFileSync(imported, 'utf8'), source + '\n');
  verifyItem(run, q);
  const handoff = () => json(run('yield', ...binding(q), '--evidence', 'import.proof', '--next-unit', permission.file));
  const original = handoff().receipt;
  precheck(root, id, 'ready', []);
  json(run('blocker', '--item', 'permission', '--reason', '等待管理员确认角色'));
  const cache = path.join(root, runtime, 'progress-view.json');
  assert.equal(read(cache).summary.progress_text, '1/3');
  fs.writeFileSync(cache, '{broken');
  const worker = 'process.stdout.write(JSON.stringify(require(process.argv[1]).resumeCitation(process.argv[2], process.argv[3])))';
  const resumed = json(invoke(root, process.execPath, '-e', worker, __filename, root, id));
  assert.notEqual(resumed.pid, process.pid);
  assert.notEqual(resumed.dispatch, original.dispatch_id);
  assert.equal(resumed.unit, 'citation');
  const replay = handoff();
  assert.equal(replay.duplicate, true);
  assert.deepEqual(replay.receipt, original);
  assert.equal(fs.readFileSync(imported, 'utf8'), source + '\n');
  const plan = json(run('plan'));
  assert.equal(plan.dispatch_allowed, false);
  assert.equal(plan.progress.delivery.progress_text, '2/3');
  assert.deepEqual(plan.units.map(u => [u.id, u.window_count]), [['import', 1], ['permission', 0], ['citation', 1]]);
  assert.equal(plan.progress.delivery.items.find(i => i.id === 'import').history.length, 1);
  assert.equal(read(cache).summary.progress_text, '2/3');
  put(root, `${record}/citation.proof`, '引用已改变');
  const changed = json(run('progress')).progress.delivery.items;
  assert.deepEqual(changed.map(i => [i.id, i.status]), [['import', 'completed'], ['permission', 'paused'], ['citation', 'review']]);
});
