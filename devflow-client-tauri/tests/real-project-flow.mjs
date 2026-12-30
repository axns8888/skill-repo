// node tests/real-project-flow.mjs <便携包根> [--prepare-only [--model-file <纯模型表.json>]]
// 只执行便携包自带的脚本和 Git，不启动任何模型或平台。每次保留独立的临时目录供复核。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  'prepare-only': { type: 'boolean' }, 'model-file': { type: 'string' },
} });
const prepareOnly = values['prepare-only'], modelFile = values['model-file'];
assert(positionals.length === 1 && (!modelFile || prepareOnly),
  '需要一个便携包根目录；仅 --prepare-only 接受 --model-file');
const bundle = fs.realpathSync(positionals[0]);
const packaged = name => path.join(bundle, name);
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file).replace(/^\uFEFF/, ''));
const write = (file, data) => fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifest = json(packaged('devflow-portable.json'));
const node = packaged('runtime/node.exe'), deployScript = packaged('scripts/deploy.cjs');
const runner = packaged('skills/axns-devflow-ext-autopilot/scripts/runner.cjs');
const worktree = packaged('skills/axns-devflow-ext-worktree/scripts/worktree.cjs');
const template = packaged('skills/axns-devflow/assets/model-routing.json');
const unitDraft = 'scripts/lib/unit-draft.cjs';
const supportsUnitExport = Object.hasOwn(manifest.files, unitDraft);
for (const file of [node, deployScript, runner, worktree, template, ...(supportsUnitExport ? [packaged(unitDraft)] : [])]) {
  const name = path.relative(bundle, file).split(path.sep).join('/');
  assert.equal(hash(file), manifest.files[name], `便携包文件与清单不符：${name}`);
}

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-flow-')));
const temp = name => path.join(scratch, name);
const project = temp('project'), home = temp('home'), deployHome = temp('backups');
const evidence = temp('evidence.json'), empty = temp('no-hooks');
for (const dir of [project, home, empty]) fs.mkdirSync(dir);
const file = name => path.join(project, name);
// 不继承用户代理、密钥、Git 工作树/钩子、Node 预载模块或真实配置目录。
const env = {
  PATH: [path.dirname(node), process.env.PATH].join(path.delimiter),
  SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT,
  HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: home,
  TMP: scratch, TEMP: scratch, TMPDIR: scratch, DSH_HOME: temp('unused-dsh'), DEVFLOW_DEPLOY_HOME: deployHome,
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: temp('empty.gitconfig'), GIT_TEMPLATE_DIR: empty,
  GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: empty,
  GIT_CONFIG_KEY_1: 'core.autocrlf', GIT_CONFIG_VALUE_1: 'false',
  GIT_ALLOW_PROTOCOL: 'file', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'DevFlow Test', GIT_AUTHOR_EMAIL: 'flow@example.invalid',
  GIT_COMMITTER_NAME: 'DevFlow Test', GIT_COMMITTER_EMAIL: 'flow@example.invalid',
};

function command(cwd, binary, args, input, code = 0) {
  const run = spawnSync(binary, args, { cwd, env, input, encoding: 'utf8', windowsHide: true, timeout: 90000 });
  const label = [path.basename(binary), binary === node ? path.basename(args[0]) : '',
    binary === node ? args[1] ?? JSON.parse(input).action : args[0]].join(' ');
  assert.ifError(run.error);
  if (run.status !== code) {
    // 不把自定义模型表、完整命令行、平台输出或项目内容抄到报告。
    const detail = modelFile ? '' : run.stderr.replaceAll(scratch, '<临时目录>').replaceAll(bundle, '<便携包>').slice(0, 350);
    throw new Error(`${label}：预期退出 ${code}，实际 ${run.status}。${detail}`);
  }
  return run.stdout.trim();
}
const git = (cwd, ...args) => command(cwd, 'git', args);
const cli = (script, cwd, op, args = [], code = 0) => JSON.parse(command(cwd, node,
  [script, op, '--project', cwd, ...args], undefined, code));
function deploy(action, fields = {}, reject = false) {
  const raw = command(project, node, [deployScript], JSON.stringify({ project, action, ...fields }), reject ? 1 : 0);
  if (reject) return assert.equal(raw, '');
  return JSON.parse(raw);
}

// 只对已知旧包兼容；新版若缺核验动作、工单回执或差异，必须失败。
const legacy = manifest.version === '0.3.0' &&
  hash(packaged('scripts/lib/deployment.cjs')) === '633b6cc6456c223cafb701315fb4aa633b34de1a8eaa1a53bd2550b7461c6a3f';
// 自备模型表的人工接续原样保留阶段路由；默认验收才指定随包场景。
const exportUnit = supportsUnitExport && !modelFile;
const report = { version: manifest.version, nodeVersion: manifest.node, runnerSha256: hash(runner),
  projectVerification: legacy ? 'unsupported-legacy' : 'required', modelRequest: 'not-run',
  unitExport: supportsUnitExport ? (exportUnit ? 'required' : 'not-run-custom-model') : 'unsupported-legacy' };
function publish(status, links = {}) {
  assert(!fs.existsSync(env.DSH_HOME), '离线验证不应创建宿主配置');
  const summary = { status, ...report, time: new Date().toISOString() };
  write(evidence, summary);
  console.log(JSON.stringify({ ...summary, evidence, ...links }, null, 2));
}

const options = { initialize: true, associate: true, worktree: true, branch: 'main', autopilot: true, execution: true };
const environment = { version: 1, dsh: { maxRounds: 77, defaultEnabled: false } };
const modelPath = '_plan/model-routing.json';
function readConfig() {
  if (!modelFile) return json(template);
  try { return json(modelFile); } catch { throw new Error('无法读取验收模型表，请检查路径和 JSON 格式'); }
}
const config = readConfig();
if (!modelFile) config.active_preset = 'mixed';
function change(payload, rollback = false) {
  const plan = deploy(rollback ? 'rollbackPreview' : 'preview', payload);
  assert(plan.files.some(f => f.path === modelPath && f.action !== 'unchanged'));
  if (!legacy) {
    assert(plan.diff.length > 0 && plan.diff.length <= 120);
    for (const row of plan.diff) {
      for (const key of ['field', 'before', 'after']) assert(typeof row[key] === 'string' && row[key].length <= 160);
    }
  }
  const confirmed = { ...payload, revision: plan.revision, confirm: true };
  if (payload.options?.initialize) {
    assert(!fs.existsSync(file(modelPath)));
    deploy('apply', confirmed, true); // 单独确认启用临时沙盒的本地执行。
    assert(!fs.existsSync(file(modelPath)));
  } else if (!legacy && !rollback) {
    // 预览修订号正确但读取基线已过期时也必须拒绝。
    deploy('apply', { ...confirmed, confirmExecution: true, baseRevision: before.projectRevision }, true);
    assert.equal(hash(file(modelPath)), original);
  }
  const applied = deploy(rollback ? 'rollback' : 'apply', { ...confirmed, confirmExecution: true });
  assert.equal(applied.verified, true);
  return applied.record;
}

git(project, 'init', '-q', '-b', 'main');
write(file('.gitignore'), ['/.worktrees/', '/_plan/active/', '/_plan/archive/',
  '/_plan/registry.jsonl', '/_plan/autopilot/', ''].join('\n'));
const order = { challenge: randomUUID(), lines: [{ count: 3, cents: 175 }, { count: 2, cents: 49 }] };
const expected = { challenge: order.challenge, units: 5, cents: 623 };
write(file('order.json'), order);
git(project, 'add', '--', '.gitignore', 'order.json');
git(project, 'commit', '-qm', 'Initial order fixture');
const before = deploy('inspect');
assert.equal(before.initialized, false);
if (!legacy) {
  assert.equal(deploy('verifyProject').state, 'uninitialized');
  const blank = deploy('readProject');
  assert.equal(blank.config, null);
  assert(blank.projectRevision && blank.projectRevision === before.projectRevision);
}
const initial = { options, config, environment, ...(!legacy && { baseRevision: before.projectRevision }) };
change(initial);
const deployed = deploy('inspect');
for (const key of ['initialized', 'worktree', 'autopilot', 'associate', 'execution', 'hasModel', 'hasDsh']) {
  assert.equal(deployed[key], true, key);
}
const original = hash(file(modelPath));
if (!legacy) {
  const saved = deploy('readProject');
  assert.equal(saved.projectRevision, deployed.projectRevision);
  assert.notEqual(saved.projectRevision, before.projectRevision);
  assert.equal(saved.config.active_preset, config.active_preset);
  assert.equal(saved.modelFile, modelPath);
  assert.deepEqual(saved.environment, environment);
  deploy('preview', initial, true);
}
git(project, 'add', '--all');
git(project, 'commit', '-qm', 'Deploy portable workflow');
const baseline = git(project, 'rev-parse', 'HEAD');
const scope = temp('scope.json');
write(scope, { scope: ['result.json'], shared_claims: [], depends_on: [], owner: 'local/controller' });
const registered = cli(worktree, project, 'register', ['--type', 'A', '--title', 'order-summary', '--manifest', scope]);
const { task_id: taskId, worktree: cwd } = registered;
assert.equal(registered.status, 'claimed');
assert.equal(registered.base_commit, baseline);
assert.match(taskId, /^\d{6}-A01-order-summary$/);
assert.equal(path.relative(file(`.worktrees/${taskId}`), cwd), '');
const task = (op, args = []) => cli(worktree, cwd, op, ['--id', taskId, ...args]);
const run = (op, args = [], code = 0) => cli(runner, project, op, ['--id', taskId, ...args], code);
assert.equal(task('check').result, 'passed');
const records = `_plan/process/${taskId}`;
const record = name => path.join(cwd, records, name);
const unit = 'calculate.json', promptFile = 'challenge.txt';
const unitScenario = 'simple_execution';
const stages = [
  { stage: 'P2', id: 'calculate', goal: '按每行件数和单价（分）汇总订单', proof: 'calculation.json' },
  { stage: 'P3', id: 'review', goal: '独立核对输入、挑战编号、件数及金额', proof: 'review-result.json' },
  { stage: 'P4', id: 'accept', goal: '核验待合入提交与技术证据', proof: 'acceptance.md' },
];
const assertion = '已提交候选的订单件数、金额和挑战编号均与原始订单一致';
write(record('plan.md'), [`# ${taskId}`, '只处理本仓库的测试订单，不调用外部服务。',
  ...stages.map(s => `${s.stage}：${s.goal}，证据：${s.proof}`), assertion, ''].join('\n'));
write(record(promptFile), ['请只计算以下订单的总件数、总金额（整数分），原样回传挑战编号。',
  '只返回 JSON 对象，字段为 challenge、units、cents；不要调用工具、读写文件或联网。', JSON.stringify(order)].join('\n'));
for (const { id, goal, stage, proof } of stages) {
  const spec = { id, goal, inputs: ['order.json', ...(stage === 'P2' ? [] : ['result.json'])],
    write_scope: [`${records}/${proof}`, ...(stage === 'P2' ? ['result.json'] : [])],
    done_when: [goal + '并记录检查结果'], stop_when: ['完成或遇到差异'], budget: { max_steps: 20, max_minutes: 20 },
    ...(stage === 'P2' && !modelFile && { launch: { scenario: unitScenario } }),
  };
  if (stage === 'P2' && exportUnit) importExportedUnit(spec);
  else write(record(`${id}.json`), spec);
}
write(record('execution-plan.json'), { version: 1, task_id: taskId, units: stages.map(({ id }, i) => ({
  id, file: `${id}.json`, depends_on: i ? [stages[i - 1].id] : [],
})) });
write(record('delivery-items.json'), { version: 1, task_id: taskId, items: [{
  id: 'order', kind: 'process', acceptance: [assertion], unit_ids: stages.map(s => s.id),
  required_evidence: stages.map(s => s.proof),
}] });
const controller = ['--owner', 'local/controller'];
const initialized = run('init', [...controller, '--stage', 'P2', '--unit', unit, '--require-progress',
  '--reason', '验收真实工单流转与订单汇总']);
assert.equal(initialized.action, 'initialized');
if (exportUnit) {
  assert.deepEqual([initialized.task_id, initialized.stage], [taskId, 'P2']);
  const ready = run('brief');
  assert.equal(ready.work_unit.file, unit);
  assert.equal(ready.work_unit.id, stages[0].id);
  assert.equal(ready.work_unit.sha256, report.unitExport.specSha256);
}
report.taskId = taskId;

function importExportedUnit(spec) {
  const snapshot = () => fs.readdirSync(project, { recursive: true }).sort().map(name =>
    [name, fs.lstatSync(file(name)).isFile() ? hash(file(name)) : null]);
  const beforeExport = snapshot();
  const payload = { scope: '@local', baseRevision: deployed.projectRevision, preset: config.active_preset, unit: spec };
  const preview = deploy('unitPreview', payload);
  for (const key of ['folder', 'revision']) assert.match(preview[key], /^[a-f0-9]{64}$/);
  assert.equal(preview.folder, createHash('sha256').update(project).digest('hex'));
  assert.equal(preview.name, `unit-${preview.revision}.json`);
  assert.equal(preview.scene, spec.launch.scenario);
  assert.equal(preview.preset, payload.preset);
  const exported = path.join(deployHome, preview.folder, 'work-orders', preview.name);
  assert(!fs.existsSync(exported), '预览不得写出短工单');
  assert.deepEqual(deploy('unitExport', { ...payload, revision: preview.revision, confirm: true }), preview);
  assert.deepEqual(snapshot(), beforeExport, '从预览到导出均不得写项目或工作树');
  const saved = json(exported);
  assert.deepEqual(saved, spec);
  // 测试控制者明确导入原始文件；导出命令并不登记、写入项目或启动执行。
  fs.copyFileSync(exported, record(unit), fs.constants.COPYFILE_EXCL);
  const fileSha256 = hash(exported);
  assert.equal(hash(record(unit)), fileSha256);
  report.unitExport = { stage: 'P2', scenario: preview.scene, preset: preview.preset, fileSha256,
    specSha256: createHash('sha256').update(JSON.stringify(saved)).digest('hex') };
}

function verifyRouting(expectedHash) {
  const route = run('route'), brief = run('brief');
  assert.equal(route.action, 'route_report');
  assert.equal(route.stage, 'P2');
  assert.equal(route.config_sha256, expectedHash);
  assert.equal(route.route_status, 'route_declared');
  assert.equal(route.effective_route, null);
  assert.equal(route.runner_contract.runner_sha256, report.runnerSha256);
  assert.equal(brief.state, 'ready');
  assert.equal(brief.decision.route_source, modelFile ? 'stage' : 'unit');
  assert(brief.decision.model.model === route.configured_route.model);
  if (exportUnit) {
    assert.deepEqual(route.short_unit_override, { scenario: report.unitExport.scenario });
    assert.equal(route.route_source, 'unit');
    assert.equal(brief.work_unit.sha256, report.unitExport.specSha256);
  }
  if (!legacy) {
    const verified = deploy('verifyProject', { taskId });
    assert.equal(verified.state, 'loaded');
    assert.equal(verified.configHash, expectedHash);
    assert.equal(verified.modelFile, modelPath);
    assert(verified.preset === json(file(modelPath)).active_preset);
    assert.deepEqual(verified.routes.map(r => r.stage), ['P0', 'P1', 'P2', 'P3', 'P4']);
    const p2 = verified.routes.find(r => r.stage === 'P2');
    assert(p2.model && p2.scenario === config.stage_scenarios.P2);
    if (!modelFile && original === expectedHash) assert.notEqual(p2.model, route.configured_route.model);
    const t = verified.task;
    assert.equal(t.id, taskId);
    assert.equal(t.stage, route.stage);
    assert.equal(t.status, brief.state);
    assert.equal(t.source, brief.decision.route_source);
    assert(t.configured.includes(route.configured_route.model));
    assert.equal(t.effective, '');
    assert.equal(t.evidence, '');
    report.projectVerification = 'loaded';
    report.taskVerification = { ready: `${t.stage}/${t.source}`, stageCount: verified.routes.length };
  }
  return route;
}
const selected = verifyRouting(original);
report.configHash = original;
report.route = { stage: selected.stage, source: modelFile ? 'stage' : 'unit', status: selected.route_status };
if (prepareOnly) {
  publish('ready', { project, cwd, unit, promptFile, runner, node, deployHome, recordDir: record('') });
} else {
  exercise();
}

function exercise() {
  assert.equal(selected.tier, config.presets.mixed.scenarios[unitScenario].tier);
  assert.equal(selected.configured_route.model, config.models[selected.tier].model);
  const blocked = run('claim', [], 2);
  assert.equal(blocked.reason, 'session_model_mismatch');
  assert.equal(blocked.route_status, 'route_unverified');
  assert.equal(run('brief').window, null);
  if (exportUnit) assert.deepEqual(blocked.required_route, selected.configured_route);
  report.unsupportedClaim = blocked.reason;

  // 修改项目中的活动方案，读回同一已登记短单的实际决策，而不是仅比较文件。
  const updatedConfig = { ...config, active_preset: 'project_balanced' };
  const update = { config: updatedConfig, options: { ...options, initialize: false },
    ...(!legacy && { baseRevision: deployed.projectRevision }) };
  const backup = change(update);
  const updatedHash = hash(file(modelPath));
  assert.notEqual(updatedHash, original);
  const changed = verifyRouting(updatedHash);
  assert.equal(changed.tier, config.presets.project_balanced.scenarios[unitScenario].tier);
  assert.notEqual(changed.configured_route.model, selected.configured_route.model);
  if (!legacy) deploy('preview', update, true);
  change({ record: backup }, true);
  assert.equal(hash(file(modelPath)), original);
  assert.deepEqual(verifyRouting(original).configured_route, selected.configured_route);
  assert.equal(git(project, 'status', '--porcelain'), '');
  report.revisions = { initial: original, updated: updatedHash, restored: hash(file(modelPath)) };

  // 真实本地计算不扮演模型。只在无活动窗口时暂停沙盒的选模能力；不改任何运行态和回执。
  const policy = file('_plan/autopilot.json'), initialPolicy = read(policy);
  const local = JSON.parse(initialPolicy);
  local.capabilities = { ...local.capabilities, switch_model: { enabled: false } };
  write(policy, local);
  assert.equal(run('brief').decision.model, null);
  if (!legacy) assert.equal(deploy('verifyProject').state, 'disabled');
  const progress = count => {
    const view = run('progress');
    assert.equal(view.summary.total, stages.length);
    assert.equal(view.summary.completed, count);
    assert.equal(view.summary.progress_percent, Math.round(100 * count / stages.length));
    assert.equal(view.progress.delivery.progress_percent, count === stages.length ? 100 : 0);
    return view.summary.progress_percent;
  };
  report.progress = [progress(0)];
  report.stages = [];
  let candidate;
  for (const [i, { stage, id, proof }] of stages.entries()) {
    if (i > 0) assert.equal(run('prepare', [...controller, '--unit', `${id}.json`]).stage, stage);
    const { request } = run('claim');
    assert.equal(request.stage, stage);
    assert.equal(request.work_unit.spec.id, id);
    assert.equal(request.cwd, cwd);
    assert.equal(request.route, null);
    assert.equal(request.runner_contract.runner_sha256, report.runnerSha256);
    const exportedP2 = exportUnit && stage === 'P2';
    if (exportedP2) {
      assert.equal(request.work_unit.file, unit);
      assert.deepEqual(request.work_unit.spec, json(record(unit)));
      assert.equal(request.work_unit.sha256, report.unitExport.specSha256);
      assert.equal(request.config_sha256, original);
      assert.deepEqual(request.launch_context, { preset: report.unitExport.preset, scenario: report.unitExport.scenario });
      assert.deepEqual(run('route').short_unit_override, request.work_unit.spec.launch);
    }
    const identity = ['--owner', request.owner, '--dispatch', request.dispatch_id, '--runner-sha256', report.runnerSha256];
    const session = `local-node/${process.pid}/${request.dispatch_id}`;
    assert.equal(run('takeover', [...identity, '--session-id', session, '--cwd', cwd]).work_permitted, true);
    assert.equal(run('heartbeat', [...identity, '--steps', '1']).work_permitted, true);
    assert.equal(task('check').result, 'passed');
    const result = path.join(cwd, 'result.json');
    if (stage === 'P2') {
      const input = json(path.join(cwd, 'order.json'));
      const totals = input.lines.reduce((s, row) => ({ units: s.units + row.count,
        cents: s.cents + row.count * row.cents }), { units: 0, cents: 0 });
      write(result, { challenge: input.challenge, ...totals });
      assert.deepEqual(json(result), expected);
      write(record(proof), { ...totals, outputSha256: hash(result) });
    } else if (stage === 'P3') {
      assert.deepEqual(json(path.join(cwd, 'order.json')), order);
      assert.deepEqual(json(result), expected);
      assert.equal(json(record(stages[0].proof)).outputSha256, hash(result));
      git(cwd, 'diff', '--check');
      write(record(proof), { challengeMatched: true, units: expected.units, cents: expected.cents, outputSha256: hash(result) });
    } else {
      assert.equal(json(record(stages[1].proof)).outputSha256, hash(result));
      assert.deepEqual(json(result), expected);
      write(record(proof), `两行订单回读通过：5 件，共 623 分，挑战编号一致。结果摘要：${hash(result)}。\n`);
      candidate = task('commit').head;
      assert.equal(git(cwd, 'rev-parse', 'HEAD'), candidate);
      assert.equal(git(cwd, 'status', '--porcelain'), '');
      git(cwd, 'diff', '--check', baseline, candidate);
      assert.deepEqual(JSON.parse(git(cwd, 'show', `${candidate}:result.json`)), expected);
      assert.deepEqual(JSON.parse(git(cwd, 'show', `${candidate}:order.json`)), order);
      const recorded = run('evidence', [...identity, '--item', 'order', '--assertion', assertion,
        '--kind', 'process', '--result', 'passed', '--evidence-file', proof]);
      assert.equal(recorded.action, 'evidence_recorded');
      assert.equal(recorded.entry.env.head, candidate);
    }
    const { receipt, handoff } = run('complete', [...identity, '--handoff', '--evidence', proof,
      ...(stage === 'P4' ? ['--accepted-head', candidate] : [])]);
    assert(handoff && receipt.outcome === 'complete' && receipt.dispatch_id === request.dispatch_id);
    assert.equal(receipt.unit_id, id);
    assert.equal(receipt.session_id, session);
    assert.equal(receipt.runner_contract_status, 'verified');
    assert.equal(receipt.route_status, 'route_unverified');
    assert.equal(receipt.effective_route, null);
    if (exportedP2) {
      const snapshot = { ...request.launch_context, config_sha256: request.config_sha256, tier: null, route: null };
      assert.deepEqual(receipt.launch_snapshot, snapshot);
      const completedRoute = run('route');
      assert.deepEqual(completedRoute.launch_snapshot, snapshot);
      assert.equal(completedRoute.route_status, 'route_unverified');
      assert.equal(completedRoute.runner_contract.runner_sha256, report.runnerSha256);
      report.unitExport.configHash = receipt.launch_snapshot.config_sha256;
      report.unitExport.receiptRoute = completedRoute.route_status;
    }
    const brief = run('brief');
    assert.equal(brief.state, 'completed');
    assert.equal(brief.receipt.evidence, proof);
    assert.equal(brief.window, null);
    report.progress.push(progress(i + 1));
    report.stages.push({ stage, unit: id, outcome: receipt.outcome, route: receipt.route_status,
      evidenceSha256: hash(record(proof)), receiptSha256: hash(brief.receipt.file) });
  }
  write(policy, initialPolicy);
  assert.equal(git(project, 'status', '--porcelain'), '');
  if (!legacy) {
    // 归档之前再读一次实际完成回执。恢复选模不应给历史离线执行补上模型证据。
    const verified = deploy('verifyProject', { taskId });
    assert.equal(verified.state, 'loaded');
    assert.equal(verified.configHash, original);
    assert.equal(verified.task.id, taskId);
    assert.equal(verified.task.stage, 'P4');
    assert.equal(verified.task.status, 'completed');
    assert.equal(verified.task.effective, '');
    assert.equal(verified.task.evidence, '');
    report.taskVerification.completed = 'P4';
    if (manifest.files['scripts/lib/pilot-store.cjs']) {
      const actual=deploy('pilotFacts',{taskId,scope:'@local'});
      assert.equal(actual.taskId,taskId);assert.equal(actual.routeVerified,false);
      assert.equal(actual.recoveryMinutes,null);assert.ok(actual.elapsedMinutes>0,JSON.stringify(actual));
      report.observation={stage:actual.status,minutes:actual.elapsedMinutes,recovery:actual.recoveryMinutes,modelVerified:actual.routeVerified};
      assert.equal(deploy('pilotRead',{scope:'@local',kind:'development'}).rows.length,0);
    }
  }
  const finish = run('finish');
  assert.equal(finish.action, 'finished');
  assert.equal(finish.task.status, 'completed');
  assert.equal(git(project, 'rev-parse', 'main'), candidate);
  assert.equal(git(project, 'branch', '--list', `task/${taskId}`), '');
  assert(!fs.existsSync(cwd) && !fs.existsSync(file(`_plan/active/${taskId}.pointer`)));
  assert.equal(json(file(`_plan/archive/${taskId}.pointer`)).status, 'completed');
  assert.deepEqual(json(file('result.json')), expected);
  assert.equal(git(project, 'status', '--porcelain'), '');
  report.closure = { action: finish.action, candidate, archived: true, workspaceReleased: true };
  publish('passed');
}
