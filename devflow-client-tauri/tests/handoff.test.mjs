import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { run } from '../scripts/lib/handoff.cjs';
import catalog from '../../skills/axns-devflow-ext-autopilot/scripts/lib/model-config.cjs';

// 直接测试组件使用的解析和比对函数，不加载界面、剪贴板或原生服务。
const component = fs.readFileSync(new URL('../src/components/HandoffPanel.vue', import.meta.url), 'utf8');
const pure = component.match(/<script lang="ts">([\s\S]+?)<\/script>/)[1];
const { parseSummary, compareSummary } = await import('data:text/javascript;base64,' +
  Buffer.from(stripTypeScriptTypes(pure)).toString('base64'));
const taskId = '20261228-private-ticket';
const runtime = `_plan/autopilot/${taskId}`;
const stageFile = `${runtime}/stage.json`;
const modelFile = '_plan/model-routing.json';
const digest = value => createHash('sha256').update(value).digest('hex');
const dispatch = digest('private-dispatch');
const receiptFile = `${runtime}/receipts/${dispatch}.json`;
const now = Date.now() - 5000;
const stamp = (ms = 0) => new Date(now + ms).toISOString();
const template = new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url);
const deploy = fileURLToPath(new URL('../scripts/deploy.cjs', import.meta.url));
const ids = ['registration', 'authority', 'stage', 'evidence', 'version', 'config', 'route', 'stability'];
const forbidden = /private|devflow-handoff-|worktrees|\.md|[\\/]/i;

// 核对 Rust 原生桥的返回形状；这里走同一个部署子进程协议，不调用 Rust 或桌面。
function assertWireShape(result) {
  assert.deepEqual(Object.keys(result).sort(), ['blocked', 'checks', 'summary']);
  assert.deepEqual(result.checks.map(c => c.id), ids);
  for (const check of result.checks) {
    assert.deepEqual(Object.keys(check).sort(), ['id', 'level']);
    assert.ok(['ok', 'warn', 'block'].includes(check.level));
  }
  assert.deepEqual(result.checks.filter(c => c.level === 'block').map(c => c.id), result.summary.blocks);
  assert.equal(result.blocked, result.summary.blocks.length > 0);
  assert.deepEqual(parseSummary(JSON.stringify(result.summary, null, 2)), result.summary);
}

// 仅在独立临时目录模拟运行器与本地版本引用，不运行 Git、项目命令或模型。
function fixture(t, { worktree = false, yielded = false, at = stamp() } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-handoff-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const write = (name, data) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof data === 'string' ? data : JSON.stringify(data));
  };
  const mode = worktree ? 'worktree' : 'single';
  write('AGENTS.md', `extensions: [${worktree ? 'autopilot, worktree' : 'autopilot'}]\ntask_workspace: ${mode}\nintegration_branch: main\nautopilot_config: _plan/autopilot.json`);
  write('_plan/autopilot.json', { version: 1 });
  write('_plan/prompts/project.md', '基线');
  write('_plan/flow.md', '流程');
  const doc = JSON.parse(fs.readFileSync(template));
  write(modelFile, doc);
  const head = 'a'.repeat(40), snapshot = digest('private-snapshot');
  write('.git/HEAD', 'ref: refs/heads/main\n');
  write('.git/refs/heads/main', head);
  const records = (worktree ? `.worktrees/${taskId}/` : '') + `_plan/process/${taskId}`;
  if (worktree) {
    const admin = `.git/worktrees/${taskId}`, location = `.worktrees/${taskId}`;
    const pointer = { task_id: taskId, worktree: file(location), branch: `task/${taskId}`, status: 'claimed', holds_claims: true, depends_on: [] };
    write(`_plan/active/${taskId}.pointer`, pointer);
    write(`${records}/parallel.json`, pointer);
    write(`${location}/.git`, `gitdir: ${file(admin)}`);
    write(`${admin}/gitdir`, file(`${location}/.git`));
    write(`${admin}/commondir`, '../..');
    write(`${admin}/HEAD`, `ref: refs/heads/task/${taskId}`);
    write(`.git/refs/heads/task/${taskId}`, head);
  } else write('_plan/.active_plan', taskId);
  const scene = doc.stage_scenarios.P2;
  const route = catalog.preview(doc, doc.active_preset, scene).route;
  const launch = { route, preset: doc.active_preset, scenario: scene, config_sha256: digest(JSON.stringify(doc)) };
  const identity = { stage: 'P2', task_id: taskId, owner: 'private-owner' };
  const evidence = 'private-proof.md';
  const receipt = { ...identity, dispatch_id: dispatch, at, outcome: yielded ? 'yield' : 'complete',
    evidence, session_id: 'private-session', head, worktree_snapshot: snapshot, launch_snapshot: launch,
    route_source: 'stage', effective_route: route, route_status: 'route_verified',
    route_evidence: { ...route, source: 'platform_session_header', verified: true } };
  const stage = { ...identity, updated_at: at, state: yielded ? 'ready' : 'completed', evidence,
    last_dispatch_id: dispatch, last_session_id: receipt.session_id };
  const proof = name => fs.utimesSync(file(`${records}/${name}`), new Date(0), new Date(Date.parse(at) - 1000));
  if (yielded) {
    const spec = { id: 'next', inputs: [], write_scope: [], goal: 'private-goal', done_when: ['结束'],
      stop_when: ['停止'], budget: { max_minutes: 5, max_steps: 3 } };
    const unit = { file: 'next.json', sha256: digest(JSON.stringify(spec)), spec };
    receipt.next_unit = stage.next_unit = unit; stage.next_unit_stage = stage.stage;
    write(`${records}/${unit.file}`, spec); proof(unit.file);
  } else Object.assign(stage, { completed_head: head, completed_worktree: snapshot });
  write(`${records}/${evidence}`, 'private-body sk-private-value'); proof(evidence);
  write(receiptFile, receipt); write(stageFile, stage);
  write(`${runtime}/events.jsonl`, { ...identity, dispatch_id: dispatch, at: new Date(Date.parse(at) - 1000).toISOString(), action: 'reserved', adapter: 'session' });
  const eventFile = `${records}/autopilot-events.jsonl`;
  write(eventFile, { ...identity, at, action: receipt.outcome, dispatch_id: dispatch, evidence, next_unit: receipt.next_unit?.file });
  const request = { action: 'handoffCheck', project: root, taskId };
  const check = () => {
    const result = run(request);
    const encoded = JSON.stringify(result);
    assert.doesNotMatch(encoded, forbidden);
    for (const value of [root, taskId, route.model, dispatch, head, snapshot]) assert.ok(!encoded.includes(value));
    assertWireShape(result);
    return result;
  };
  const expectBlock = code => { const result = check(); assert.ok(result.summary.blocks.includes(code), JSON.stringify(result)); };
  return { root, file, write, request, check, expectBlock, stage, receipt, records, doc, eventFile };
}

test('展示缓存损坏不影响原记录，只读、脱敏，提交一致也未宣称工作目录一致', t => {
  const { root, file, write, check, records } = fixture(t);
  write(`${runtime}/progress-view.json`, '{private-broken');
  write('git.cmd', '@echo invoked > sentinel');
  const tree = () => fs.readdirSync(root, { recursive: true }).sort().map(name =>
    [name, fs.lstatSync(file(name)).isFile() ? digest(fs.readFileSync(file(name))) : '']);
  const before = tree();
  const opened = [];
  const open = fs.openSync;
  const observation = t.mock.method(fs, 'openSync', (name, ...args) => { opened.push(name); return open(name, ...args); });
  const report = check();
  observation.mock.restore();
  assert.deepEqual(report.summary.blocks, []);
  assert.equal(report.checks.find(c => c.id === 'version').level, 'warn');
  assert.ok(!opened.includes(file(`${records}/private-proof.md`)));
  assert.ok(!opened.includes(file(`${runtime}/progress-view.json`)));
  assert.deepEqual(tree(), before);
});

test('让渡核对原始预留与回执、下一短单；缺失、半写或重复时不接续', t => {
  const { write, file, check, records, expectBlock, stage, receipt } = fixture(t, { yielded: true });
  assert.deepEqual(check().summary.blocks, []);
  write(stageFile, { ...stage, next_unit: { ...stage.next_unit, sha256: digest('other') } });
  expectBlock('evidence'); write(stageFile, stage);
  write(receiptFile, { ...receipt, owner: 'private-other' }); expectBlock('evidence'); write(receiptFile, receipt);
  write(`${records}/next.json`, 'changed'); expectBlock('evidence');
  fs.utimesSync(file(`${records}/next.json`), new Date(0), new Date(0));
  fs.appendFileSync(file(`${runtime}/events.jsonl`), '\n' + JSON.stringify({ action: 'reserved', dispatch_id: digest('unknown') }));
  expectBlock('evidence');
});

test('预检子进程返回与原生白名单一致的形状，且持权前后不泄露模拟身份', t => {
  const { root, request, write, file } = fixture(t, { yielded: true });
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^NODE_(OPTIONS|PATH)$/i.test(key)));
  const report = () => {
    const child = spawnSync(process.execPath, ['--', deploy], { cwd: root, env, encoding: 'utf8', windowsHide: true,
      input: JSON.stringify(request) });
    assert.equal(child.status, 0, child.error?.message || child.stderr);
    assert.doesNotMatch(child.stdout, forbidden);
    const result = JSON.parse(child.stdout);
    assertWireShape(result);
    return result.summary.blocks;
  };
  assert.deepEqual(report(), []);
  const windowFile = `${runtime}/window.json`;
  write(windowFile, { owner: 'private-owner', session_id: 'private-session', prompt: 'private-body' });
  assert.ok(report().includes('authority'));
  fs.unlinkSync(file(windowFile));
  assert.deepEqual(report(), []);
});

test('下一短单内容与回执不符时，只恢复旧修改时间不能通过', t => {
  const { receipt, records, file, write, expectBlock } = fixture(t, { yielded: true });
  const name = `${records}/${receipt.next_unit.file}`;
  const { atime, mtime } = fs.statSync(file(name));
  write(name, { ...receipt.next_unit.spec, goal: '被替换的目标' });
  fs.utimesSync(file(name), atime, mtime);
  expectBlock('evidence');
});

test('主目录绑定独立工作树：拒绝其他工作区、错误分支和伪造反向引用', t => {
  const { write, check, expectBlock, records } = fixture(t, { worktree: true });
  assert.deepEqual(check().summary.blocks, []);
  write(`.git/worktrees/${taskId}/HEAD`, 'ref: refs/heads/main'); expectBlock('version');
  write(`.git/worktrees/${taskId}/HEAD`, `ref: refs/heads/task/${taskId}`);
  write(`.git/worktrees/${taskId}/gitdir`, '../private-other'); expectBlock('version');
  write(`${records}/parallel.json`, {}); expectBlock('registration');
});

test('在途窗口、陈旧心跳、锁、暂停、待复核和失败均不得推断已交权', t => {
  const { write, file, stage, expectBlock } = fixture(t);
  for (const [name, data] of [[`${runtime}/window.json`, { heartbeat_at: stamp(-86400000), prompt: 'private-body' }],
    [`${runtime}/progress-pause.json`, { task_id: taskId, items: [{}] }], [`${runtime}/loop-guard.json`, { exhausted: true }],
    ['_plan/autopilot/.lock', 'private-lock'], ['.git/axns-devflow.lock', '{}']]) {
    write(name, data); expectBlock('authority'); fs.unlinkSync(file(name));
  }
  for (const state of ['running', 'failed', 'ready']) { write(stageFile, { ...stage, state }); expectBlock('authority'); }
  write(stageFile, stage); write('_plan/.active_plan', '20261228-other'); expectBlock('registration');
});

test('窗口占用仅查元数据，必需清单缺失或工单错配必须停手', t => {
  const { write, file, expectBlock, receipt, records, check } = fixture(t);
  const name = `${runtime}/window.json`;
  write(name, { prompt: 'private-sensitive' });
  const open = fs.openSync;
  let touched = false;
  const probe = t.mock.method(fs, 'openSync', (source, ...args) => {
    if (source === file(name)) touched = true;
    return open(source, ...args);
  });
  expectBlock('authority'); probe.mock.restore(); assert.equal(touched, false);
  fs.unlinkSync(file(name));
  write(`${runtime}/progress-policy.json`, { task_id: taskId, required: true });
  expectBlock('authority');
  const plan = { version: 1, task_id: taskId, units: [{ id: 'current', file: 'current.json' }] };
  write(`${records}/execution-plan.json`, { ...plan, task_id: '20261228-other' }); expectBlock('authority');
  write(`${records}/execution-plan.json`, plan); expectBlock('authority');
  write(receiptFile, { ...receipt, unit_id: 'current' });
  assert.deepEqual(check().summary.blocks, []);
  write('.git/index.lock', ''); expectBlock('version');
});

test('缺少、过期、未来、伪造或错配的回执和证据全部阻断', t => {
  fixture(t, { at: stamp(-86400000) }).expectBlock('stage');
  fixture(t, { at: stamp(90000000) }).expectBlock('stage');
  const { write, file, expectBlock, receipt, records, eventFile } = fixture(t);
  for (const wrong of [{ task_id: '20261228-other' }, { head: 'c'.repeat(40) }, { worktree_snapshot: digest('other') },
    { outcome: 'interrupt' }, { session_id: 'private-other' }, { dispatch_id: digest('other') }]) {
    write(receiptFile, { ...receipt, ...wrong }); expectBlock('evidence');
  }
  write(receiptFile, receipt);
  write(`${records}/${receipt.evidence}`, 'private-later'); expectBlock('evidence');
  fs.utimesSync(file(`${records}/${receipt.evidence}`), new Date(0), new Date(0));
  write(eventFile, '{broken'); expectBlock('evidence');
  fs.unlinkSync(file(receiptFile)); expectBlock('authority');
});

test('配置变动、无派发摘要、请求头不明及历史路由与当前选模不符', t => {
  const { write, expectBlock, receipt, doc } = fixture(t);
  write(receiptFile, { ...receipt, launch_snapshot: undefined }); expectBlock('config');
  write(receiptFile, { ...receipt, route_evidence: { ...receipt.route_evidence, verified: false } }); expectBlock('route');
  const route = { ...receipt.effective_route, model: 'private-other' };
  write(receiptFile, { ...receipt, effective_route: route, route_evidence: { ...receipt.route_evidence, ...route },
    launch_snapshot: { ...receipt.launch_snapshot, route } }); expectBlock('route');
  write(receiptFile, receipt);
  write(modelFile, JSON.stringify(doc, null, 2)); expectBlock('config');
  write(modelFile, doc); write('.devflow/settings.json', { version: 1, model_association: { preset: 'missing', workspace_mode: 'single' } });
  expectBlock('config');
});

test('只比较本机提交，拒绝未知版本、路径越界、链接和夹带动作', t => {
  const { file, request, write, expectBlock, records } = fixture(t);
  for (const extra of [{ action: 'claim' }, { owner: 'private-owner' }, { taskId: '../private' }, { project: '../private' }]) {
    assert.throws(() => run({ ...request, ...extra }), /^Error: 交接预检需要/);
  }
  write('.git/HEAD', 'ref: refs/heads/../../private'); expectBlock('version');
  write('.git/HEAD', 'b'.repeat(40)); expectBlock('version');
  fs.unlinkSync(file('.git/HEAD')); expectBlock('version');
  fs.linkSync(file(receiptFile), file('linked')); expectBlock('evidence'); fs.unlinkSync(file('linked'));
  fs.renameSync(file(records), file('moved'));
  fs.symlinkSync(file('moved'), file(records), process.platform === 'win32' ? 'junction' : 'dir'); expectBlock('registration');
});

test('不读取自定义模型路径指向的其他项目文件，读取中新增窗口必停手', t => {
  const { file, write, expectBlock } = fixture(t);
  write('private.json', '{"secret":"private-value"}');
  write('_plan/autopilot.json', { version: 1, model_config_file: 'private.json' });
  let opened = false;
  const open = fs.openSync;
  const probe = t.mock.method(fs, 'openSync', (name, ...args) => {
    if (name === file('private.json')) opened = true;
    return open(name, ...args);
  });
  expectBlock('config'); probe.mock.restore(); assert.equal(opened, false);
  write('_plan/autopilot.json', { version: 1 });
  const stat = fs.lstatSync;
  let added = false;
  t.mock.method(fs, 'lstatSync', (name, ...args) => {
    const previous = stat(name, ...args);
    if (name === file(`${runtime}/window.json`) && !added) {
      added = true; write(`${runtime}/window.json`, { note: 'private-owner' });
    }
    return previous;
  });
  expectBlock('authority');
});

test('模拟异机：本地重读区分工作区、配置与版本，不能把无差异当成授权', t => {
  const first = fixture(t), other = fixture(t);
  const local = first.check().summary;
  const incoming = parseSummary(JSON.stringify(other.check().summary));
  assert.deepEqual(compareSummary(local, incoming).different, ['本地工作区']);
  other.write('.git/refs/heads/main', 'b'.repeat(40));
  other.write('_plan/autopilot.json', { version: 1, slots: 1 });
  const diff = compareSummary(local, other.check().summary);
  assert.ok(diff.blocked); assert.deepEqual(diff.different, ['本地工作区', '配置', '当前提交']);
  assert.equal(diff.changes[0].local, local.location.slice(0, 10) + '…');
  assert.equal(diff.changes[0].incoming, incoming.location.slice(0, 10) + '…');
  assert.equal(compareSummary(local, local).blocked, false);
  assert.equal(compareSummary(local, { ...local, checkedAt: stamp(-86400000) }).blocked, true);
  assert.equal(compareSummary(local, { ...local, checkedAt: stamp(86400000) }).expired, true);
  const unknown = { ...local, head: null };
  assert.ok(compareSummary(unknown, unknown).blocked);
  assert.ok(compareSummary({ ...local, blocks: ['authority'] }, local).blocked);
  assert.ok(compareSummary(local, { ...local, blocks: ['authority'] }).blocked);
});

test('粘贴和文件均只解析脱敏白名单，不接受原文、额外字段、伪造状态、重复键和超限值', t => {
  const summary = fixture(t).check().summary;
  for (const patch of [{ schema: 'other' }, { project: 'private-path' }, { action: 'claim' }, { checkedAt: 'not-a-date' },
    { task: 'private-owner' }, { head: ['a'.repeat(64)] }, { blocks: ['unknown'] }, { blocks: ['authority', 'authority'] },
    { state: 'constructor' }, { mode: '__proto__' }, { route: null, note: 'private' }]) {
    assert.throws(() => parseSummary(JSON.stringify({ ...summary, ...patch })));
  }
  const valid = JSON.stringify(summary);
  for (const invalid of ['{', 'null', ' '.repeat(4096) + valid, '{"__proto__":{},' + valid.slice(1), '{"state":"failed",' + valid.slice(1)]) {
    assert.throws(() => parseSummary(invalid));
  }
});

test('旧版摘要仍可只读导入，但缺少当前短单指纹时不推断一致',t=>{
  const local=fixture(t,{yielded:true}).check().summary;
  const {nextUnit,...old}=local;const incoming=parseSummary(JSON.stringify(old));
  assert.equal(compareSummary(local,incoming).blocked,true);
  assert(compareSummary(local,incoming).different.includes('当前短工单'));
});
