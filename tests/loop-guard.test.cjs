'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawnSync } = require('node:child_process');
const scripts = path.resolve(__dirname, '../skills/axns-devflow-ext-autopilot/scripts');
const controller = require(path.join(scripts, 'controller.cjs'));
const core = require(path.join(scripts, 'lib/core.cjs'));
const command = require(path.join(scripts, 'adapters/command.cjs'));
const guard = require(path.join(scripts, 'lib/loop-guard.cjs'));
const id = '20261226-loop';
const get = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axns-loop-'));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync(root)), fs.realpathSync(os.tmpdir()));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const file = name => path.join(root, '_plan/autopilot', id, name);
  const record = path.join(root, '_plan/process', id);
  fs.mkdirSync(record, { recursive: true });
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  fs.writeFileSync(path.join(root, '_plan/.active_plan'), id);
  const cfg = { version: 1, models: { dsh: { executor: 'dsh', provider: 'test', model: 'known' } }, tiers: { P2: 'dsh' },
    execution: { enabled: true, adapter: 'command', require_units: true,
      command: { file: process.execPath, args: [path.join(scripts, 'adapters/dsh-bridge.cjs'), '--dsh-bin', __filename] } } };
  fs.writeFileSync(path.join(root, '_plan/autopilot.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(record, 'plan.md'), 'Test bounded unit');
  fs.writeFileSync(path.join(record, 'unit.json'), JSON.stringify({ id: 'unit1', goal: 'Verify recovery', inputs: [],
    write_scope: ['_plan/process/' + id], done_when: ['Evidence'], stop_when: ['Callback'], budget: { max_steps: 6, max_minutes: 3 } }));
  const cli = (script, ...args) => spawnSync(process.execPath, [path.join(scripts, script), ...args, '--project', root, '--id', id], { encoding: 'utf8' });
  const init = cli('runner.cjs', 'init', '--stage', 'P2', '--owner', 'test', '--unit', 'unit.json');
  assert.equal(init.status, 0, init.stderr);
  const calls = [];
  t.mock.method(command, 'invoke', (_, op) => { calls.push(op); return { state: 'unknown', reason: 'private diagnostic' }; });
  const blocked = () => {
    const ctx = core.context(root), decision = core.evaluate(ctx).result.decisions[0];
    return guard.suppressed(ctx, ctx.detailed[0], decision);
  };
  const precheck = () => {
    const result = spawnSync(process.execPath, [path.join(scripts, 'runner.cjs'), 'precheck', '--project', root], { encoding: 'utf8' });
    assert.ok([0, 2, 3].includes(result.status), result.stderr);
    return JSON.parse(result.stdout).actionable;
  };
  return { root, file, blocked, calls, cli, precheck, invoke: command.invoke.mock };
}
test('lost launch gets one query across controller restarts, retains the same owner and stores no diagnostic', t => {
  const f = fixture(t);
  assert.equal(controller.step(f.root, id).result.reason, 'launch_unknown');
  const w = get(f.file('window.json'));
  assert.equal(f.blocked(), false);
  assert.equal(controller.step(f.root, id).result.reason, 'launch_unknown');
  assert.equal(f.blocked(), true);
  const before = fs.readFileSync(f.file('loop-guard.json'), 'utf8');
  assert.doesNotMatch(before, /private diagnostic/);
  const next = f.cli('controller.cjs');
  assert.equal(next.status, 2, next.stderr);
  assert.equal(JSON.parse(next.stdout).loop_suppressed, true);
  assert.equal(fs.readFileSync(f.file('loop-guard.json'), 'utf8'), before);
  assert.deepEqual(get(f.file('window.json')), w);
  assert.deepEqual(f.calls, ['start', 'query']);
  fs.writeFileSync(path.join(f.root, 'revision.txt'), 'new facts');
  assert.equal(f.blocked(), false);
  controller.step(f.root, id);
  assert.deepEqual(f.calls, ['start', 'query', 'query']);
});
test('recovery hold suppresses automatic precheck until the stage actually changes', t => {
  const f = fixture(t), stage = get(f.file('stage.json'));
  fs.writeFileSync(f.file('stage.json'), JSON.stringify({ ...stage, state: 'failed' }));
  assert.equal(f.precheck(), true);
  assert.equal(controller.step(f.root, id).result.reason, 'stage_failed');
  assert.equal(f.precheck(), false);
  assert.equal(f.blocked(), true);
  assert.equal(controller.step(f.root, id).result.loop_suppressed, true);
  fs.writeFileSync(f.file('stage.json'), JSON.stringify(stage));
  assert.equal(f.precheck(), true);
  assert.equal(f.blocked(), false);
  controller.step(f.root, id);
  assert.deepEqual(f.calls, ['start']);
});
test('a known refusal does not spend the stage retry budget again on the next automatic wake', t => {
  const f = fixture(t);
  f.invoke.mockImplementationOnce(() => ({ state: 'absent', reason: 'workspace_not_ready' }));
  assert.equal(controller.step(f.root, id).result.action, 'start_failed');
  assert.equal(f.precheck(), false);
  assert.equal(f.blocked(), true);
  assert.equal(controller.step(f.root, id).result.loop_suppressed, true);
  assert.equal(get(f.file('stage.json')).attempts, 1);
  assert.equal(f.invoke.callCount(), 1);
});
test('unknown liveness stops the watch, keeps ownership and rechecks when a process fact arrives', async t => {
  const f = fixture(t);
  f.invoke.mockImplementationOnce(() => ({ state: 'unknown', reason: 'dsh_starting' }));
  f.invoke.mockImplementationOnce(() => ({ state: 'unknown', reason: 'dsh_process_liveness_unconfirmed' }), 1);
  const events = [];
  await controller.run({ project: f.root, id, watch: true, interval: 1, launches: 4, cycles: 10 }, v => events.push(v));
  assert.equal(events.at(-1).loop_suppressed, true);
  assert.equal(events.at(-1).worker_ownership_retained, true);
  assert.equal(f.invoke.callCount(), 2);
  const w = get(f.file('window.json'));
  const base = f.file('dsh/' + w.dispatch_id);
  fs.mkdirSync(base + '.dsh', { recursive: true });
  fs.writeFileSync(base + '.json', JSON.stringify({ request_sha256: 'test' }));
  fs.writeFileSync(path.join(base + '.dsh', 'process.json'), JSON.stringify({ state: 'running' }));
  assert.equal(f.blocked(), false);
  controller.step(f.root, id);
  assert.deepEqual(f.calls, ['query']);
  assert.deepEqual(get(f.file('window.json')), w);
});
test('a busy initial observation retries without replaying a launch; a persistent lock fails closed', t => {
  const f = fixture(t);
  const original = core.context;
  let busy = 1;
  t.mock.method(core, 'context', (...args) => {
    if (busy > 0) { busy--; core.transient('AXNS_COORDINATION_BUSY', 'busy'); }
    return original(...args);
  });
  controller.step(f.root, id);
  assert.deepEqual(f.calls, ['start']);
  busy = 99;
  assert.throws(() => controller.step(f.root, id), { code: 'AXNS_COORDINATION_BUSY' });
  assert.deepEqual(f.calls, ['start']);
});

