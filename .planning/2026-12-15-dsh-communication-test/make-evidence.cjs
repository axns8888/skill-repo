'use strict';
const fs = require('node:fs');
const path = require('node:path');
const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, 'live-direct-fixture.json'), 'utf8'));
const root = fixture.root;
const id = fixture.id;
const base = path.join(root, '_plan', 'autopilot', id, 'dsh');
const processDir = fs.readdirSync(base).map(name => path.join(base, name)).find(file => file.endsWith('.dsh'));
const processFile = path.join(processDir, 'process.json');
const process = JSON.parse(fs.readFileSync(processFile, 'utf8'));
const dshDir = processDir;
const dshEventsFile = path.join(dshDir, 'events.jsonl');
const dshEvents = fs.readFileSync(dshEventsFile, 'utf8');
const evidence = {
  checked_at: new Date().toISOString(),
  scope: 'direct command adapter live DSH probe',
  fixture_root: root,
  task_id: id,
  dispatch_id: process.dispatch_id,
  session_id: process.session_id,
  dsh_version: '0.2.2-rc.5',
  route: { executor: 'dsh', provider: 'deepseek-official', model: 'deepseek-v4.1-flash', reasoning: 'high' },
  transport: {
    session_event: dshEvents.includes('"type":"session"'),
    cwd_identity: dshEvents.includes('"cwd":' + JSON.stringify(root)),
    takeover_confirmed: process.takeover_confirmed,
    work_permitted: process.work_permitted,
    final_event: dshEvents.includes('"type":"final"'),
    process_exit_code: process.exit_code,
    final_quiescent: process.final_quiescent
  },
  business: {
    callback_completed: false,
    output_created: false,
    reason: 'MISSING_CREDENTIAL',
    credential_message: 'No API key for provider route deepseek-official',
    completion: 'unverified'
  },
  idempotency: {
    query_state: 'stopped',
    query_reason: 'dsh_process_closed_without_business_receipt',
    repeated_start_state: 'stopped',
    same_dispatch: true
  },
  context: { snapshot_created: true, current_tokens: 9902, limit_tokens: 1000000, source: 'local_estimate' },
  deterministic_tests: {
    dsh_direct_and_controller: '19 passed',
    dsh_context_schemas: '5 passed',
    context_scenes_execution: '21 passed, 1 skipped without AXNS_TEST_DSH_BIN',
    full_npm_test: 'started but stopped after worktree isolation stalled; not counted as pass'
  }
};
fs.writeFileSync(path.join(__dirname, 'live-direct-evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
