'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'axns-devflow-dsh-live-'));
const id = '20261215-dsh-communication';
const scripts = path.resolve(__dirname, '../../skills/axns-devflow-ext-autopilot/scripts');
const dshBin = 'D:/App/FlyEnv-Data/env/node/node_modules/@deepseek-ai/dsh/lib/bin.js';
function put(name, value) {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n');
}
put('AGENTS.md', [
  'extensions: [autopilot]',
  'autopilot_config: _plan/prompts/autopilot.json',
  '',
  'This is a disposable live DSH communication probe. The supervisor owns runner takeover.',
  'Read the dispatched request and plan. If takeover_confirmed=true and work_permitted=true, execute the one short unit.',
  'Write only the requested tiny output and evidence, invoke the literal callback, then stop immediately.',
  'Do not create another task, delegate, or call takeover yourself.',
  ''
].join('\n'));
put('_plan/.active_plan', id);
put('_plan/prompts/autopilot.json', {
  version: 1,
  capabilities: { advance: { max_stage: 'P2' } },
  models: { dsh: { executor: 'dsh', provider: 'deepseek-official', model: 'deepseek-v4.1-flash', reasoning: 'high' } },
  tiers: { P2: 'dsh' },
  execution: {
    enabled: true,
    adapter: 'command',
    require_units: true,
    timeout_seconds: 45,
    command: { file: process.execPath, args: [path.join(scripts, 'adapters/dsh-bridge.cjs'), '--dsh-bin', dshBin, '--dsh-profile', 'headless'] }
  }
});
put('_plan/process/' + id + '/plan.md', [
  'Live direct DSH communication probe. Execute one bounded P2 unit in this disposable fixture.',
  'Read the dispatched JSON and this plan. Create out/live-result.txt containing exactly DSH live communication plus LF.',
  'Write _plan/process/' + id + '/live.md with the observed session and callback result, then invoke callbacks.complete using live.md.',
  'Use the literal callback argv supplied in the request. Do not call takeover. Stop after the callback succeeds or after a clear credential/runtime failure.',
  ''
].join('\n'));
put('_plan/process/' + id + '/unit1.json', {
  id: 'live-unit-1',
  goal: 'Use one real DSH headless session to create the tiny output, record evidence, and complete P2.',
  inputs: ['_plan/process/' + id + '/plan.md'],
  write_scope: ['out/live-result.txt', '_plan/process/' + id + '/live.md'],
  done_when: ['The output and evidence exist and callbacks.complete succeeds.'],
  stop_when: ['After callback success or a clear credential/runtime failure.'],
  budget: { max_steps: 8, max_minutes: 6, reserve_tokens: 6000 }
});
const init = spawnSync(process.execPath, [path.join(scripts, 'runner.cjs'), 'init', '--project', root, '--id', id, '--stage', 'P2', '--owner', 'controller/dsh-live', '--unit', 'unit1.json'], { encoding: 'utf8', windowsHide: true });
if (init.status !== 0) throw Error(init.stderr || init.stdout);
const info = { root, id, scripts, dshBin, created_at: new Date().toISOString(), init: JSON.parse(init.stdout) };
fs.writeFileSync(path.join(__dirname, 'live-direct-fixture.json'), JSON.stringify(info, null, 2) + '\n');
console.log(JSON.stringify(info));
