'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const runner = path.join(repo, 'skills/axns-devflow-ext-autopilot/scripts/runner.cjs');
const id = '20261214-plan-progress';
const env = { ...process.env, GIT_CEILING_DIRECTORIES: path.join(repo, '.cache') };
function put(root, file, value) {
  const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
function run(root, command, ...args) {
  return spawnSync(process.execPath, [runner, command, '--project', root, ...args], { env, encoding: 'utf8', windowsHide: true });
}
function json(result, code = 0) {
  assert.equal(result.status, code, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}
function fixture(t) {
  const cache = path.join(repo, '.cache'); fs.mkdirSync(cache, { recursive: true });
  const temp = fs.mkdtempSync(path.join(cache, 'execution-plan-'));
  const root = path.join(temp, '项目 with spaces'); fs.mkdirSync(root);
  put(root, 'AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/prompts/autopilot.json\n');
  put(root, '_plan/.active_plan', id);
  put(root, '_plan/prompts/autopilot.json', { version: 1, execution: { enabled: true, require_units: true } });
  const record = `_plan/process/${id}`;
  put(root, `${record}/plan.md`, 'Two bounded units.\n');
  for (const [n, unitId] of [[1, 'unit-one'], [2, 'unit-two']]) put(root, `${record}/unit${n}.json`, {
    id: unitId, goal: `Execute unit ${n}`, inputs: ['plan.md'], write_scope: [record],
    done_when: ['Evidence is written'], stop_when: ['Callback is complete'], budget: { max_steps: 3, max_minutes: 3 }
  });
  put(root, `${record}/execution-plan.json`, { version: 1, task_id: id, title: 'Windowed plan', units: [
    { id: 'unit-one', file: 'unit1.json', depends_on: [] },
    { id: 'unit-two', file: 'unit2.json', depends_on: ['unit-one'] }
  ] });
  t.after(() => { assert.ok(fs.realpathSync(temp).startsWith(fs.realpathSync(cache) + path.sep)); fs.rmSync(temp, { recursive: true, force: true }); });
  return { root, record };
}
function init(f) { return json(run(f.root, 'init', '--id', id, '--stage', 'P2', '--owner', 'controller/test', '--unit', 'unit1.json')); }
function plan(f, command = 'plan') { return json(run(f.root, command, '--id', id)); }

test('execution plan reports item progress and binds each fresh window to a unit', t => {
  const f = fixture(t); init(f);
  let view = plan(f);
  assert.equal(view.plan.title, 'Windowed plan');
  assert.deepEqual(view.summary, { total: 2, pending: 1, ready: 1, running: 0, completed: 0, blocked: 0, failed: 0, skipped: 0, in_progress: 0, progress_percent: 0, current_unit_id: null, next_unit_id: 'unit-one' });
  assert.deepEqual(view.units.map(item => [item.id, item.status]), [['unit-one', 'ready'], ['unit-two', 'pending']]);

  const first = json(run(f.root, 'claim', '--id', id, '--owner', 'session/one'));
  assert.equal(first.request.execution_plan.summary.next_unit_id, 'unit-one');
  let window = JSON.parse(fs.readFileSync(path.join(f.root, '_plan/autopilot', id, 'window.json'), 'utf8'));
  assert.deepEqual([window.unit_id, window.window_index], ['unit-one', 1]);
  view = plan(f, 'progress'); assert.equal(view.action, 'progress'); assert.deepEqual([view.summary.running, view.summary.current_unit_id], [1, 'unit-one']);

  json(run(f.root, 'takeover', '--id', id, '--owner', 'session/one', '--dispatch', first.request.dispatch_id,
    '--session-id', 'native-session-one', '--cwd', f.root));
  put(f.root, `${f.record}/first.md`, 'Unit one evidence\n');
  json(run(f.root, 'yield', '--id', id, '--owner', 'session/one', '--dispatch', first.request.dispatch_id,
    '--evidence', 'first.md', '--next-unit', 'unit2.json'));
  view = plan(f);
  assert.equal(view.summary.progress_percent, 50);
  assert.deepEqual(view.units.map(item => [item.id, item.status]), [['unit-one', 'completed'], ['unit-two', 'ready']]);

  const second = json(run(f.root, 'claim', '--id', id, '--owner', 'session/two'));
  window = JSON.parse(fs.readFileSync(path.join(f.root, '_plan/autopilot', id, 'window.json'), 'utf8'));
  assert.deepEqual([window.unit_id, window.window_index], ['unit-two', 1]);
  json(run(f.root, 'takeover', '--id', id, '--owner', 'session/two', '--dispatch', second.request.dispatch_id,
    '--session-id', 'native-session-two', '--cwd', f.root));
  put(f.root, `${f.record}/second.md`, 'Unit two evidence\n');
  json(run(f.root, 'complete', '--id', id, '--owner', 'session/two', '--dispatch', second.request.dispatch_id,
    '--evidence', 'second.md', '--handoff'));
  view = plan(f);
  assert.equal(view.summary.progress_percent, 100);
  assert.deepEqual(view.units.map(item => [item.id, item.status]), [['unit-one', 'completed'], ['unit-two', 'completed']]);
});


test('execution plan blocks a unit until declared dependencies have completed', t => {
  const f = fixture(t);
  const result = run(f.root, 'init', '--id', id, '--stage', 'P2', '--owner', 'controller/test', '--unit', 'unit2.json');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /unit-two 依赖未完成：unit-one/);
});
test('execution plan rejects a unit file whose id is not listed', t => {
  const f = fixture(t);
  const planFile = path.join(f.root, f.record, 'execution-plan.json');
  const value = JSON.parse(fs.readFileSync(planFile, 'utf8')); value.units[0].id = 'wrong-id';
  fs.writeFileSync(planFile, JSON.stringify(value));
  const result = run(f.root, 'plan', '--id', id);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /wrong-id 与 unit1\.json 的 unit\.id 不一致|execution-plan/);
});
