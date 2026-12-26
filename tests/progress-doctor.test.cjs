'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const core = require('../skills/axns-devflow-ext-autopilot/scripts/lib/core.cjs');
const units = require('../skills/axns-devflow-ext-autopilot/scripts/lib/units.cjs');
const { doctor, recover } = require('../skills/axns-devflow-ext-autopilot/scripts/lib/progress-recovery.cjs');
const runner = path.resolve(__dirname, '../skills/axns-devflow-ext-autopilot/scripts/runner.cjs');
const id = '20261226-old-project';
const candidate = 'draft/候选.json';
const manifest = 'execution-plan.json';
const plan = { version: 1, task_id: id, units: [{ id: 'a', file: 'a.json' }, { id: 'b', file: 'b.json', depends_on: ['a'] }] };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'progress-doctor-'));
  t.after(() => {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('progress-doctor-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const record = path.join(root, '_plan/process', id);
  const state = path.join(root, '_plan/autopilot', id);
  function put(file, data, dir = record) {
    const dest = path.join(dir, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    return dest;
  }
  put('AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n', root);
  put('_plan/autopilot.json', { version: 1, execution: { enabled: true, require_progress_manifest: true } }, root);
  put('_plan/.active_plan', id, root);
  for (const key of ['a', 'b']) put(`${key}.json`, { id: key, goal: key, inputs: [], write_scope: [],
    done_when: ['通过'], stop_when: ['停止'], budget: { max_steps: 1, max_minutes: 1 } });
  put(candidate, plan);
  const preview = () => recover(root, { id, candidate }).result;
  const apply = revision => recover(root, { id, candidate, apply: true, confirm: true, revision }).result;
  const rollback = revision => recover(root, { id, rollback: true, confirm: true, revision }).result;
  return { root, state, put, preview, apply, rollback, target: path.join(record, manifest) };
}

test('诊断区分可确定、待核实、缺失依赖、循环、缺失证据；不生成运行态', t => {
  const f = fixture(t);
  f.put('delivery-items.json', { version: 1, task_id: id, items: [{ id: 'A', unit_ids: ['a'], acceptance: ['验证'], required_evidence: ['proof.md'] }] });
  const first = doctor(f.root, { id }).result;
  assert.equal(first.health, 'missing');
  assert.equal(first.determinable.unit_candidates.length, 2);
  assert.ok(first.to_verify.length);
  assert.equal(first.missing_evidence[0].path, 'proof.md');
  assert.equal(recover(f.root, { id }).result.applicable, false);
  for (const [dependency, issue] of [['missing', 'missing_dependency'], ['b', 'dependency_cycle']]) {
    const broken = structuredClone(plan);
    broken.units[0].depends_on = [dependency];
    f.put(manifest, broken);
    assert.ok(doctor(f.root, { id }).result.conflicts.some(c => c.issue === issue));
    f.put(candidate, broken);
    assert.throws(f.preview, /候选清单无效/);
  }
  assert.ok(!fs.existsSync(f.state));
});

test('命令行执行缺失清单预览、确认、回滚；禁止重复回滚', t => {
  const f = fixture(t);
  function cli(...args) {
    const r = spawnSync(process.execPath, [runner, 'progress', ...args, '--project', f.root, '--id', id], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    return JSON.parse(r.stdout);
  }
  assert.equal(cli('doctor').health, 'missing');
  const preview = cli('recover', '--preview', '--candidate', candidate);
  assert.equal(preview.applicable, true);
  assert.ok(!fs.existsSync(f.target));
  const applied = cli('recover', '--candidate', candidate, '--apply', '--confirm', '--revision', preview.revision);
  assert.equal(applied.action, 'progress_recovered');
  assert.deepEqual(JSON.parse(fs.readFileSync(f.target, 'utf8')), plan);
  assert.equal(cli('recover', '--rollback', '--confirm', '--revision', applied.revision).action, 'progress_rolled_back');
  assert.ok(!fs.existsSync(f.target));
  assert.throws(() => f.rollback(applied.revision), /已回滚/);
});

test('损坏清单按字节还原，交接回执和阶段快照不变', t => {
  const f = fixture(t);
  const bytes = Buffer.from([255, 254, 123, 13, 10]);
  f.put(manifest, bytes);
  const dispatch = 'a'.repeat(64);
  const receipt = f.put(`receipts/${dispatch}.json`, { task_id: id, dispatch_id: dispatch, unit_id: 'a', outcome: 'yield', owner: 'old', head: null, worktree_snapshot: 'old', evidence: 'proof.md' }, f.state);
  const ctx = core.context(f.root);
  const next = units.load(ctx, ctx.detailed[0], 'b.json');
  const stage = f.put('stage.json', { task_id: id, owner: 'old', stage: 'P2', state: 'ready', updated_at: new Date().toISOString(),
    last_dispatch_id: dispatch, next_unit: next, next_unit_stage: 'P2' }, f.state);
  const originals = [receipt, stage].map(file => fs.readFileSync(file));
  const applied = f.apply(f.preview().revision);
  assert.equal(f.preview().rollback_revision, applied.revision);
  assert.equal(core.evaluate(core.context(f.root)).result.decisions[0].reason, 'handoff_worktree_changed');
  assert.deepEqual([receipt, stage].map(file => fs.readFileSync(file)), originals);
  f.rollback(applied.revision);
  assert.deepEqual(fs.readFileSync(f.target), bytes);
  assert.deepEqual([receipt, stage].map(file => fs.readFileSync(file)), originals);
});

test('拒绝越界、错误身份、未知字段、缺少确认、版本过期、重复应用及篡改后的回滚', t => {
  const f = fixture(t);
  for (const file of ['../outside.json', f.target, manifest]) assert.throws(() => recover(f.root, { id, candidate: file }));
  for (const invalid of [{ ...plan, task_id: 'other' }, { ...plan, extra: 1 }, { ...plan, units: [plan.units[0], plan.units[0]] }]) {
    f.put(candidate, invalid);
    assert.throws(f.preview, /候选清单无效/);
  }
  f.put(candidate, plan);
  const revision = f.preview().revision;
  assert.throws(() => recover(f.root, { id, apply: true, candidate, revision }), /confirm/);
  assert.throws(() => recover(f.root, { id, apply: true, rollback: true }), /互斥/);
  f.put(candidate, { ...plan, title: '已改变' });
  assert.throws(() => f.apply(revision), /预览版本/);
  assert.ok(!fs.existsSync(f.target));
  const applied = f.apply(f.preview().revision);
  assert.throws(() => f.apply(f.preview().revision), /仅允许恢复/);
  f.put(manifest, 'manual');
  assert.throws(() => f.rollback(applied.revision), /拒绝回滚/);
  assert.equal(fs.readFileSync(f.target, 'utf8'), 'manual');
});

test('备份内容被修改时不提供可用回滚版本，也不写目标', t => {
  const f = fixture(t);
  const applied = f.apply(f.preview().revision);
  const backup = JSON.parse(fs.readFileSync(path.join(f.state, applied.backup), 'utf8'));
  f.put(applied.backup, { ...backup, before: 'YWJj' }, f.state);
  assert.throws(f.preview, /备份校验/);
  assert.throws(() => f.rollback(applied.revision), /备份校验/);
  assert.deepEqual(JSON.parse(fs.readFileSync(f.target, 'utf8')), plan);
});

test('持权冲突时拒绝变更，诊断仍可读', t => {
  const f = fixture(t);
  const revision = f.preview().revision;
  const at = new Date().toISOString();
  f.put('window.json', { task_id: id, owner: 'old', dispatch_id: 'd', stage: 'P2', opened_at: at, heartbeat_at: at }, f.state);
  assert.ok(doctor(f.root, { id }).result.conflicts.some(c => c.issue === 'window_active'));
  assert.throws(() => f.apply(revision), /持权/);
  assert.ok(!fs.existsSync(f.target));
});
