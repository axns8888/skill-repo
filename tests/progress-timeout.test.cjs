'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const runner = path.resolve(__dirname, '../skills/axns-devflow-ext-autopilot/scripts/runner.cjs');

test('timed out bridge after a real local write retains ownership and only queries the original dispatch', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-timeout-'));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.ok(path.basename(root).startsWith('devflow-timeout-'));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const id = '20261226-timeout', owner = 'local/probe';
  const record = `_plan/process/${id}/`, runtime = `_plan/autopilot/${id}/`;
  function put(file, value) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  }
  function invoke(cmd, code, ...args) {
    const r = spawnSync(process.execPath, [runner, cmd, '--project', root, '--id', id, ...args], { encoding: 'utf8' });
    assert.equal(r.status, code, r.stderr || r.stdout);
    return JSON.parse(r.stdout);
  }
  put('AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  put('_plan/.active_plan', id);
  put('_plan/autopilot.json', { version: 1, execution: { enabled: true, adapter: 'command', require_units: true,
    require_progress_manifest: true, timeout_seconds: 2, command: { file: process.execPath, args: ['bridge.cjs'] } } });
  put(record + 'one.json', { id: 'one', goal: 'write once', inputs: [], write_scope: [record.slice(0, -1)], done_when: ['verified'],
    stop_when: ['timeout'], budget: { max_steps: 4, max_minutes: 5 } });
  put('bridge.cjs', `
    const fs = require('node:fs');
    const { operation, request } = JSON.parse(fs.readFileSync(0, 'utf8'));
    const dispatch_id = request.dispatch_id;
    fs.appendFileSync('operations', operation + ':' + dispatch_id + '\\n');
    if (operation === 'start') {
      fs.appendFileSync('effect', dispatch_id);
      setTimeout(() => process.exit(1), 12000);
    } else console.log(JSON.stringify({ version: 1, dispatch_id, state: 'stopped', reason: 'local process exited' }));
  `);
  invoke('init', 0, '--owner', 'setup', '--stage', 'P2', '--unit', 'one.json', '--require-progress', '--reason', 'timeout');
  const first = invoke('tick', 2, '--owner', owner);
  assert.equal(first.reason, 'launch_unknown');
  const args = ['--owner', owner, '--dispatch', first.dispatch_id];
  const window = path.join(root, runtime, 'window.json');
  assert.equal(invoke('brief', 0).progress.dispatch_allowed, false);
  assert.equal(invoke('tick', 0, '--owner', 'other').action, 'hold');
  assert.equal(invoke('recover', 2, ...args).reason, 'worker_stopped_without_result');
  assert.equal(JSON.parse(fs.readFileSync(window)).dispatch_id, first.dispatch_id);
  assert.equal(fs.readFileSync(path.join(root, 'effect'), 'utf8'), first.dispatch_id);
  assert.deepEqual(fs.readFileSync(path.join(root, 'operations'), 'utf8').trim().split('\n'),
    ['start:' + first.dispatch_id, 'query:' + first.dispatch_id]);
  put(record + 'stop.md', 'Process exited; write confirmed by dispatch ID. Do not replay.');
  assert.equal(invoke('interrupt', 2, ...args, '--confirmed-stopped', '--evidence', 'stop.md').action, 'interrupted');
  assert.equal(fs.existsSync(window), false);
  assert.equal(invoke('brief', 0).state, 'failed');
});
