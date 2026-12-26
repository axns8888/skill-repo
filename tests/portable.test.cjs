'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const lib = '../skills/axns-devflow-ext-autopilot/scripts/lib/';
const { offline, checkpoint, portableHold } = require(lib + 'portable.cjs');
const core = require(lib + 'core.cjs');
const progress = require(lib + 'progress.cjs');
const commands = require(lib + 'progress-commands.cjs');
const runtime = require(lib + 'runtime.cjs');
const id = '20261226-portable';
const dir = `_plan/process/${id}/`, state = `_plan/autopilot/${id}/`, file = dir + 'progress-checkpoint.json';
const sensitive = '员工号12345678 token=mysecret C:\\Users\\employee <script>alert(1)</script>';
function put(root, rel, data) {
  const target = path.join(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof data === 'string' ? data : JSON.stringify(data));
}
function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-portable-'));
  t.after(() => {
    assert.equal(path.dirname(tmp), os.tmpdir());
    assert.ok(path.basename(tmp).startsWith('devflow-portable-'));
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const root = path.join(tmp, '原目录'), dest = path.join(tmp, '另一处');
  put(root, 'AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  put(root, '_plan/autopilot.json', { version: 1, execution: { enabled: true } });
  put(root, '_plan/.active_plan', id);
  const units = ['one', 'two'].map(key => ({ id: key, file: key + '.json' }));
  for (const u of units) put(root, dir + u.file, { id: u.id, goal: sensitive, inputs: ['plan.md'], write_scope: [dir.slice(0, -1)],
    done_when: ['通过'], stop_when: ['结束'], budget: { max_steps: 2, max_minutes: 5 } });
  put(root, dir + 'execution-plan.json', { version: 1, task_id: id, units });
  put(root, dir + 'proof/employee-private.txt', sensitive);
  runtime.initialize(root, { id, stage: 'P2', owner: 'controller/setup', unit: 'one.json' });
  const ctx = core.context(root), d = ctx.detailed[0];
  const at = new Date().toISOString(), dispatch = 'a'.repeat(64);
  const item = progress.defaultItems(ctx, d, progress.loadPlanSafe(ctx, d))[0];
  const evidence = 'proof/employee-private.txt';
  const receipt = state + 'receipts/' + dispatch + '.json';
  put(root, receipt, { task_id: id, dispatch_id: dispatch, unit_id: 'one', owner: sensitive, at, outcome: 'yield', head: null, evidence });
  put(root, state + progress.EVENTS_FILE, JSON.stringify({ item_id: 'one', unit_id: 'one', assertion: '通过', kind: 'process',
    result: 'passed', env: { head: null }, evidence_file: evidence, note: sensitive, at, source_dispatch: dispatch,
    fingerprint: progress.fingerprint(ctx, d, item, evidence) }) + '\n');
  commands.setPause(root, { id, item: 'two', reason: sensitive, by: 'operator' });
  commands.setHumanDecision(root, { id, result: 'approved', by: 'operator', reason: sensitive });
  function copy() {
    fs.cpSync(root, dest, { recursive: true, filter: src => src !== path.join(root, '_plan', 'autopilot') });
  }
  return { root, dest, copy, receipt };
}
function hold(root, unit = 'one') {
  const ctx = core.context(root);
  return progress.gate(ctx, ctx.detailed[0], unit, 'work');
}
test('检查点预览只读，确认导出不复制隐私、不改写原回执或阶段', t => {
  const { root, receipt } = fixture(t);
  const original = [receipt, state + 'stage.json'].map(f => fs.readFileSync(path.join(root, f), 'utf8'));
  assert.equal(checkpoint(root, { id }).result.confirmed, false);
  assert.equal(fs.existsSync(path.join(root, file)), false);
  assert.equal(checkpoint(root, { id, confirm: true }).code, 0);
  const data = fs.readFileSync(path.join(root, file), 'utf8');
  assert.doesNotMatch(data, /员工|mysecret|script|Users|employee|operator|source_dispatch|session_id|owner/);
  assert.equal(hold(root), null);
  assert.equal(hold(root, 'two'), 'delivery_item_paused');
  assert.deepEqual([receipt, state + 'stage.json'].map(f => fs.readFileSync(path.join(root, f), 'utf8')), original);
});

test('无运行态跨目录重验指纹，证据改变或缺失保留历史，归档无活动指针可读', t => {
  const { root, dest, copy } = fixture(t);
  checkpoint(root, { id, confirm: true }); copy();
  put(dest, '_plan/.active_plan', '');
  const view = () => offline({ root: dest }, id);
  assert.equal(view().source, 'portable');
  assert.equal(view().summary.progress_text, '1/2');
  assert.equal(view().human_decision.result, 'approved');
  assert.equal(view().items[1].status, 'paused');
  assert.doesNotMatch(JSON.stringify(view()), /mysecret|employee|script|operator/);
  put(dest, dir + 'proof/employee-private.txt', 'changed');
  assert.equal(view().items[0].status, 'review');
  assert.equal(view().items[0].history[0].result, 'passed');
  const proof = path.resolve(dest, dir, 'proof/employee-private.txt');
  assert.ok(proof.startsWith(path.resolve(dest) + path.sep)); fs.unlinkSync(proof);
  put(dest, `_plan/archive/${id}.pointer`, { task_id: id, status: 'completed' });
  assert.equal(view().source, 'archive');
  assert.equal(view().summary.review, 1);
  assert.equal(fs.existsSync(path.join(dest, state)), false);
});

test('跨目录须重新确认，确认不恢复持权、回执或自动解除暂停', t => {
  const { root, dest, copy } = fixture(t);
  checkpoint(root, { id, confirm: true }); copy();
  assert.equal(hold(dest), 'portable_confirmation_required');
  checkpoint(dest, { id, resume: true });
  assert.equal(hold(dest), 'portable_confirmation_required');
  assert.throws(() => checkpoint(dest, { id, confirm: true }));
  checkpoint(dest, { id, resume: true, confirm: true });
  for (const f of ['stage.json', 'window.json', 'receipts', progress.EVENTS_FILE]) assert.equal(fs.existsSync(path.join(dest, state, f)), false);
  assert.equal(hold(dest), null);
  assert.equal(hold(dest, 'two'), 'delivery_item_paused');
  function delivery() {
    const ctx = core.context(dest);
    return progress.delivery(ctx, ctx.detailed[0]);
  }
  assert.equal(delivery().progress_text, '1/2');
  assert.equal(delivery().items[0].evidence[0].portable, true);
  assert.equal(delivery().items[0].history.length, 1);
  runtime.initialize(dest, { id, stage: 'P2', owner: 'controller/new', unit: 'two.json' });
  checkpoint(dest, { id, confirm: true });
  assert.equal(delivery().progress_text, '1/2');
  assert.equal(delivery().items[0].history.length, 1);
  assert.equal(offline({ root: dest }, id).human_decision.result, 'approved');
  put(dest, dir + 'proof/employee-private.txt', 'altered');
  assert.equal(delivery().items[0].status, 'review');
  commands.setPause(dest, { id, item: 'two', resume: true });
  assert.equal(hold(dest, 'two'), null);
  put(dest, file, '{}');
  assert.equal(hold(dest), 'portable_checkpoint_invalid');
  assert.equal(offline({ root: dest }, id).summary.total, null);
});

test('活动窗口拒绝导出，复制本地确认不能跨目录授权', t => {
  const { root, dest } = fixture(t);
  checkpoint(root, { id, confirm: true });
  fs.cpSync(root, dest, { recursive: true });
  const ctx = core.context(dest);
  assert.equal(portableHold(ctx, ctx.detailed[0], 'one', 'work'), 'portable_confirmation_required');
  const at = new Date().toISOString();
  put(root, state + 'window.json', { task_id: id, dispatch_id: 'd'.repeat(64), owner: 'old', stage: 'P2', opened_at: at, heartbeat_at: at });
  assert.throws(() => checkpoint(root, { id, confirm: true }), /原窗口/);
  assert.throws(() => checkpoint(root, { id, resume: true, confirm: true }), /原窗口/);
});

test('导出记录产生的工作区变化仍触发交接快照复核', t => {
  const { root, receipt } = fixture(t);
  const ctx = core.context(root), d = ctx.detailed[0];
  const previous = ctx.read.json(path.join(root, receipt));
  put(root, receipt, { ...previous, owner: d.stage.owner, worktree_snapshot: d.worktreeSnapshot });
  put(root, state + 'stage.json', { ...d.stage, last_dispatch_id: previous.dispatch_id });
  const decision = () => core.evaluate(core.context(root)).result.decisions[0];
  assert.equal(decision().action, 'advance');
  checkpoint(root, { id, confirm: true });
  assert.equal(decision().reason, 'handoff_worktree_changed');
  assert.equal(decision().dispatch_allowed, false);
});
test('明确确认后只允许已复核的单项过程前置，不伪造派发回执', t => {
  const { root, dest, copy } = fixture(t);
  const doc = JSON.parse(fs.readFileSync(path.join(root, dir, 'execution-plan.json')));
  doc.units[1].depends_on = ['one'];
  put(root, dir + 'execution-plan.json', doc);
  checkpoint(root, { id, confirm: true }); copy();
  const setup = () => runtime.initialize(dest, { id, stage: 'P2', owner: 'new/setup', unit: 'two.json' });
  assert.throws(setup, /依赖未完成/);
  checkpoint(dest, { id, resume: true, confirm: true });
  setup();
  assert.equal(hold(dest, 'two'), 'delivery_item_paused');
  commands.setPause(dest, { id, item: 'two', resume: true });
  const request = runtime.reserve(dest, { id, owner: 'new/session' }, 'session').result.request;
  assert.equal(request.work_unit.spec.id, 'two');
  assert.equal(fs.existsSync(path.join(dest, state, 'receipts')), false);
});

test('自动缓存不保留敏感输入和环境身份', t => {
  const { root } = fixture(t);
  for (const name of ['progress-view.json','progress-view.md']) {
    const body = fs.readFileSync(path.join(root, state, name), 'utf8');
    assert.doesNotMatch(body, /mysecret|<script>|员工号12345678|"env"|evidence_path/);
  }
});

