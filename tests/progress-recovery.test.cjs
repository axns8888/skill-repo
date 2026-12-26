'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const runner = path.join(repo, 'skills/axns-devflow-ext-autopilot/scripts/runner.cjs');
const autopilot = path.join(repo, 'skills/axns-devflow-ext-autopilot/scripts/autopilot.cjs');
const id = '20261226-progress-recovery';
const env = { ...process.env, GIT_CEILING_DIRECTORIES: path.join(repo, '.cache') };
function put(root, file, value) {
  const target = path.join(root, file); fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
function run(root, script, command, ...args) {
  return spawnSync(process.execPath, [script, command, '--project', root, ...args], { env, encoding: 'utf8', windowsHide: true });
}
function r(root, command, ...args) { return run(root, runner, command, ...args); }
function json(result, code = 0) {
  assert.equal(result.status, code, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}
function decide(root, code = 0) { return json(run(root, autopilot, 'decide', '--summary'), code); }
function decideFull(root, code = 0) { return json(run(root, autopilot, 'decide'), code); }
function git(root, ...args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
function fixture(t, opts = {}) {
  const cache = path.join(repo, '.cache'); fs.mkdirSync(cache, { recursive: true });
  const temp = fs.mkdtempSync(path.join(cache, 'progress-recovery-'));
  const root = path.join(temp, '项目 with spaces'); fs.mkdirSync(root);
  const record = '_plan/process/' + id;
  put(root, 'AGENTS.md', 'extensions: [autopilot]\nautopilot_config: _plan/autopilot.json\n');
  put(root, '_plan/.active_plan', id);
  put(root, '_plan/autopilot.json', { version: 1, execution: { enabled: true, require_units: true,
    require_progress_manifest: opts.required !== false } });
  put(root, `${record}/plan.md`, 'Deliver verifiable progress.\n');
  for (const [n, unitId, title] of [[1, 'unit-one', '识别授权资源'], [2, 'unit-two', '真实账号问答']])
    put(root, `${record}/unit${n}.json`, { id: unitId, goal: title, inputs: ['plan.md'], write_scope: [record],
      done_when: [title], stop_when: ['Callback complete'], budget: { max_steps: 3, max_minutes: 3 } });
  if (opts.manifest !== false)
    put(root, `${record}/execution-plan.json`, { version: 1, task_id: id, title: '交付清单', units: [
      { id: 'unit-one', file: 'unit1.json', depends_on: [] },
      { id: 'unit-two', file: 'unit2.json', depends_on: ['unit-one'] }] });
  if (opts.delivery)
    put(root, `${record}/delivery-items.json`, { version: 1, task_id: id, title: '员工能打开授权资料并看到带来源的答案',
      items: [
        { id: 'A', title: '识别已授权资源', acceptance: ['资源归属已核实'], unit_ids: ['unit-one'], kind: 'process', environment: { version: 'v1' } },
        { id: 'B', title: '真实账号选择空间并带引用问答', acceptance: ['指定空间可用', '回答带来源引用'],
          unit_ids: ['unit-two'], required_evidence: ['proof/source.md'], depends_on: ['A'], kind: 'business', environment: { version: 'v1', role: 'employee', account: 'real-user' } }] });
  if (opts.git) {
    git(root, 'init', '-b', 'main');
    git(root, 'config', 'user.email', 'test@example.com');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'commit.gpgsign', 'false');
    git(root, 'config', 'core.autocrlf', 'false');
    put(root, '.gitignore', '/_plan/autopilot/\n');
    put(root, 'src/a.txt', 'initial\n');
    git(root, 'add', '-A'); git(root, 'commit', '-m', 'init');
  }
  t.after(() => {
    assert.ok(fs.realpathSync(temp).startsWith(fs.realpathSync(cache) + path.sep));
    fs.rmSync(temp, { recursive: true, force: true });
  });
  return { root, record, temp };
}
function init(f) { return json(r(f.root, 'init', '--id', id, '--stage', 'P2', '--owner', 'controller/setup', '--unit', 'unit1.json')); }
function claim(f, owner = 'session/one') {
  return json(r(f.root, 'claim', '--id', id, '--owner', owner, '--provider', 'own', '--model', 'known')).request;
}
function takeover(f, request, sessionId) {
  return json(r(f.root, 'takeover', '--id', id, '--owner', request.owner, '--dispatch', request.dispatch_id,
    '--session-id', sessionId, '--cwd', f.root));
}
function yieldUnit(f, request, evidence = 'first.md', next = 'unit2.json') {
  put(f.root, `${f.record}/${evidence}`, 'Handoff evidence\n');
  return json(r(f.root, 'yield', '--id', id, '--owner', request.owner, '--dispatch', request.dispatch_id,
    '--evidence', evidence, '--next-unit', next));
}

test('A batch: required mode gives consistent health and read-only recovery draft for missing and corrupt plans', t => {
  for (const mode of ['missing', 'corrupt']) {
    const f = fixture(t, { manifest: false });
    init(f);
    if (mode === 'corrupt') put(f.root, `${f.record}/execution-plan.json`, '{ broken json');
    const progress = json(r(f.root, 'progress', '--id', id));
    const brief = json(r(f.root, 'brief', '--id', id));
    const decision = decide(f.root, 2).decisions[0];
    const expectedStatus = mode === 'missing' ? 'missing' : 'corrupt';
    assert.equal(progress.progress.health.status, expectedStatus);
    assert.equal(brief.progress.health, expectedStatus);
    assert.equal(decision.reason, 'execution_plan_' + expectedStatus);
    assert.equal(progress.dispatch_allowed, false);
    assert.equal(brief.progress.dispatch_allowed, false);
    assert.equal(decision.dispatch_allowed, false);
    assert.equal(progress.progress.delivery.progress_percent, null);
    assert.match(progress.progress.delivery.progress_text, /进度暂不可计算/);
    assert.equal(progress.progress.next_action.action, 'wait');
    assert.ok(progress.recovery_draft.determinable.unit_candidates.some(item => item.id === 'unit-one'));
    assert.ok(progress.recovery_draft.to_verify.length >= 1);
    assert.ok(progress.recovery_draft.conflicts.some(item => item.issue === 'execution_plan_' + expectedStatus));
    const draft = json(r(f.root, 'recovery-draft', '--id', id));
    assert.equal(draft.action, 'recovery_draft');
    const blockedClaim = json(r(f.root, 'claim', '--id', id, '--owner', 'session/blocked', '--provider', 'own', '--model', 'known'), 2);
    assert.equal(blockedClaim.decisions[0].reason, 'execution_plan_' + expectedStatus);
    const filesBefore = fs.readdirSync(path.join(f.root, '_plan/autopilot', id)).sort();
    json(r(f.root, 'recovery-draft', '--id', id));
    assert.deepEqual(fs.readdirSync(path.join(f.root, '_plan/autopilot', id)).sort(), filesBefore);
    if (mode === 'corrupt') assert.equal(r(f.root, 'plan', '--id', id).status, 1);
  }
});

test('A batch: plan required mode is explicit and normal units-only tasks stay compatible', t => {
  const f = fixture(t, { manifest: false, required: false });
  init(f);
  const progress = json(r(f.root, 'progress', '--id', id));
  assert.equal(progress.progress.health.required, false);
  assert.equal(progress.dispatch_allowed, true, 'units-only task remains compatible without a manifest');
  const claimResult = json(r(f.root, 'claim', '--id', id, '--owner', 'session/one', '--provider', 'own', '--model', 'known'));
  assert.equal(claimResult.action, 'claimed');
  assert.equal(claimResult.request.execution_plan, null);
  assert.equal(decide(f.root).decisions[0].reason, 'window_active');
  json(r(f.root, 'progress-policy', '--id', id, '--reason', '用户要求跨会话清单', '--by', 'controller/test'));
  const first = claimResult.request;
  assert.equal(r(f.root, 'takeover', ...binding(first), '--session-id', 'native/first', '--cwd', f.root).status, 1);
  put(f.root, `${f.record}/stop.md`, '缺少清单，安全停止。');
  json(r(f.root, 'fail', ...binding(first), '--evidence', 'stop.md', '--handoff'), 2);
  assert.equal(fs.existsSync(windowPath(f)), false);
  const after = decideFull(f.root, 2).decisions[0];
  assert.equal(after.dispatch_allowed, false);
  assert.ok(after.progress.blockers.some(b => b.code === 'execution_plan_missing'));
  assert.equal(after.recovery_draft.determinable.task_id, id);
});

function binding(request) { return ['--id', id, '--owner', request.owner, '--dispatch', request.dispatch_id]; }
function windowPath(f) { return path.join(f.root, '_plan/autopilot', id, 'window.json'); }
function viewOf(f) { return json(r(f.root, 'view', '--id', id)).view; }
function prepareSecond(f) {
  init(f);
  const first = claim(f); takeover(f, first, 'native/one');
  json(r(f.root, 'evidence', ...binding(first), '--item', 'A', '--assertion', '资源归属已核实',
    '--kind', 'process', '--result', 'passed', '--env', JSON.stringify({ version: 'v1' })));
  yieldUnit(f, first);
  return first;
}
const employee = { version: 'v1', role: 'employee', account: 'real-user' };
function recordB(f, request, { assertion = '指定空间可用', kind = 'business', environment = employee, file = 'proof/answer.md' } = {}) {
  return r(f.root, 'evidence', ...binding(request), '--item', 'B', '--assertion', assertion,
    '--kind', kind, '--result', 'passed', '--env', JSON.stringify(environment), ...(file ? ['--evidence-file', file] : []));
}
function passB(f, request) {
  json(recordB(f, request));
  assert.equal(viewOf(f).summary.progress_percent, 50, 'one assertion cannot complete the item');
  json(recordB(f, request, { assertion: '回答带来源引用' }));
  const view = viewOf(f);
  assert.equal(view.items.find(i => i.id === 'B').status, 'completed');
  assert.equal(view.summary.progress_percent, 100);
}
function proof(f) {
  put(f.root, `${f.record}/proof/answer.md`, '指定空间可用，回答引用了授权资料。');
  put(f.root, `${f.record}/proof/source.md`, '授权资料的引用记录');
}

test('B batch: process evidence never substitutes for business evidence, and stale evidence goes to review', t => {
  const f = fixture(t, { delivery: true });
  prepareSecond(f);
  const second = claim(f, 'session/two'); takeover(f, second, 'native/two');
  proof(f);
  json(recordB(f, second, { kind: 'process', file: null }));
  json(recordB(f, second, { assertion: '回答带来源引用', kind: 'process', file: null }));
  let view = viewOf(f);
  assert.equal(view.items.find(i => i.id === 'A').status, 'completed');
  assert.notEqual(view.items.find(i => i.id === 'B').status, 'completed');
  assert.equal(view.items.find(i => i.id === 'B').business_verified, false);
  assert.equal(view.summary.progress_percent, 50);
  passB(f, second);
  const manifestPath = path.join(f.root, f.record, 'delivery-items.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.items[1].environment.version = 'v2';
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  view = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(view.items.find(i => i.id === 'B').status, 'review');
  assert.equal(view.items.find(i => i.id === 'B').status_label, '未完成 · 待复核');
  assert.ok(view.items.find(i => i.id === 'B').history.length >= 3);
  assert.equal(view.summary.progress_percent, 50);
});

test('B batch: business evidence needs a matching live takeover, declared environment and nonempty files', t => {
  const f = fixture(t, { delivery: true });
  proof(f);
  const first = prepareSecond(f);
  assert.equal(recordB(f, first).status, 1, 'a historical receipt for A cannot verify B');
  const second = claim(f, 'session/two');
  assert.equal(recordB(f, second).status, 1, 'a reservation is not a takeover');
  takeover(f, second, 'native/two');
  for (const key of Object.keys(employee)) {
    const environment = { ...employee }; delete environment[key];
    assert.equal(recordB(f, second, { environment }).status, 1, `missing ${key}`);
    assert.equal(recordB(f, second, { environment: { ...employee, [key]: 'other' } }).status, 1, `wrong ${key}`);
  }
  assert.equal(recordB(f, second, { file: null }).status, 1);
  put(f.root, `${f.record}/proof/empty.md`, '   ');
  assert.equal(recordB(f, second, { file: 'proof/empty.md' }).status, 1);
  fs.unlinkSync(path.join(f.root, f.record, 'proof/source.md'));
  assert.equal(recordB(f, second).status, 1, 'required file missing');
  assert.equal(viewOf(f).items.find(i => i.id === 'B').history.length, 0);
  proof(f); passB(f, second);
  json(r(f.root, 'complete', ...binding(second), '--evidence', 'proof/answer.md', '--handoff'));
  assert.equal(recordB(f, second, { file: 'proof/source.md' }).status, 1, 'even a matching past receipt cannot add business evidence');
});

test('B batch: changed or lost evidence invalidates only the affected item', t => {
  for (const file of ['proof/answer.md', 'proof/source.md']) {
    const f = fixture(t, { delivery: true });
    prepareSecond(f);
    const second = claim(f, 'session/two'); takeover(f, second, 'native/two');
    proof(f); passB(f, second);
    if (file === 'proof/answer.md') put(f.root, `${f.record}/${file}`, '另一份记录');
    else fs.unlinkSync(path.join(f.root, f.record, file));
    const view = viewOf(f);
    assert.equal(view.summary.progress_percent, 50);
    assert.equal(view.items.find(i => i.id === 'A').status, 'completed');
    const b = view.items.find(i => i.id === 'B');
    assert.equal(b.status, 'review');
    assert.equal(b.business_verified, false);
    assert.equal(b.history.length, 2);
  }
});

test('A batch: delivery items cannot supply a denominator when the required execution plan is gone', t => {
  const f = fixture(t, { delivery: true });
  prepareSecond(f);
  assert.equal(viewOf(f).summary.progress_percent, 50);
  fs.unlinkSync(path.join(f.root, f.record, 'execution-plan.json'));
  const progress = json(r(f.root, 'progress', '--id', id));
  assert.equal(progress.progress.health.status, 'missing');
  assert.equal(progress.dispatch_allowed, false);
  assert.equal(progress.progress.delivery.progress_percent, null);
  assert.match(progress.progress.delivery.progress_text, /进度暂不可计算/);
  assert.equal(viewOf(f).summary.progress_percent, null);
  assert.equal(decide(f.root, 2).decisions[0].reason, 'execution_plan_missing');
});

test('C batch: pause prevents takeover and further work but permits safe failure handoff', t => {
  for (const taken of [false, true]) {
    const f = fixture(t); init(f);
    const first = claim(f);
    if (taken) takeover(f, first, 'native/one');
    json(r(f.root, 'blocker', '--id', id, '--item', 'unit-one', '--reason', '用户暂停', '--by', 'controller/test'));
    const original = fs.readFileSync(windowPath(f), 'utf8');
    if (!taken) assert.equal(r(f.root, 'takeover', ...binding(first), '--session-id', 'native/one', '--cwd', f.root).status, 1);
    else {
      put(f.root, `${f.record}/result.md`, '已核实本次执行结果');
      assert.equal(r(f.root, 'heartbeat', ...binding(first), '--steps', '1').status, 1);
      assert.equal(r(f.root, 'complete', ...binding(first), '--evidence', 'result.md', '--handoff').status, 1);
    }
    assert.equal(fs.readFileSync(windowPath(f), 'utf8'), original);
    put(f.root, `${f.record}/stop.md`, '用户要求暂停，已停止写入。');
    const stopped = json(r(f.root, 'fail', ...binding(first), '--evidence', 'stop.md', '--handoff'), 2);
    assert.equal(stopped.receipt.outcome, 'fail');
    assert.equal(fs.existsSync(windowPath(f)), false);
    assert.equal(viewOf(f).items.find(i => i.id === 'unit-one').status, 'paused');
  }
});

test('C batch: a configured model requires a matching session header before takeover', t => {
  const f = fixture(t);
  put(f.root, '_plan/autopilot.json', { version: 1, execution: { enabled: true, require_units: true, require_progress_manifest: true },
    tiers: { P2: 'build' }, models: { build: { provider: 'own', model: 'known' } } });
  init(f);
  const first = claim(f);
  assert.equal(first.route.model, 'known');
  const args = [...binding(first), '--session-id', 'native/one', '--cwd', f.root];
  const missing = r(f.root, 'takeover', ...args);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /请求头|route_unverified/);
  assert.equal(JSON.parse(fs.readFileSync(windowPath(f), 'utf8')).acknowledged_at, undefined);
  json(r(f.root, 'takeover', ...args, '--effective-route', JSON.stringify(first.route)));
  assert.equal(JSON.parse(fs.readFileSync(windowPath(f), 'utf8')).route_status, 'route_verified');
  assert.equal(json(r(f.root, 'heartbeat', ...binding(first), '--steps', '1')).work_permitted, true);
});

test('B/C batch: another session recovers by task id, honors pause and last success step without duplicate writes', t => {
  const f = fixture(t, { delivery: true });
  init(f);
  const first = claim(f, 'session/one'); takeover(f, first, 'native/one');
  json(r(f.root, 'evidence', '--id', id, '--owner', first.owner, '--dispatch', first.dispatch_id,
    '--item', 'A', '--assertion', '资源归属已核实', '--kind', 'process', '--result', 'passed',
    '--env', JSON.stringify({ version: 'v1' })));
  const yielded = yieldUnit(f, first);
  json(r(f.root, 'blocker', '--id', id, '--item', 'B', '--reason', '等待指定管理员登录', '--by', 'session/one'));
  const brief = json(r(f.root, 'brief', '--id', id));
  const view = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(brief.progress.progress_text, '1/2');
  assert.equal(brief.progress.next_action.action, 'wait');
  assert.equal(brief.last_success_step.evidence, 'first.md');
  assert.equal(brief.receipt.outcome, 'yield');
  assert.equal(view.items.find(i => i.id === 'A').status, 'completed');
  assert.equal(view.items.find(i => i.id === 'B').status, 'paused');
  assert.equal(view.items.find(i => i.id === 'B').next_step, '仅按明确恢复指令解除暂停');
  assert.match(view.blockers.find(b => b.code === 'delivery_item_paused').text, /等待指定管理员登录/);
  const blocked = r(f.root, 'claim', '--id', id, '--owner', 'session/two', '--provider', 'own', '--model', 'known');
  assert.ok([0, 2].includes(blocked.status), blocked.stderr);
  assert.notEqual(JSON.parse(blocked.stdout).action, 'claimed');
  assert.equal(fs.existsSync(windowPath(f)), false);
  const duplicate = json(r(f.root, 'yield', '--id', id, '--owner', first.owner, '--dispatch', first.dispatch_id,
    '--evidence', 'first.md', '--next-unit', 'unit2.json'));
  assert.equal(duplicate.duplicate, true);
  const viewAgain = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(viewAgain.summary.progress_text, '1/2');
  assert.equal(viewAgain.items.find(i => i.id === 'A').history.length, view.items.find(i => i.id === 'A').history.length);
  assert.equal(r(f.root, 'blockers-check', '--id', id).status, 1, 'unknown command is rejected');
  json(r(f.root, 'blocker', '--id', id, '--item', 'B', '--resume', '--by', 'controller/test'));
  assert.equal(json(r(f.root, 'view', '--id', id)).view.items.find(i => i.id === 'B').status, 'pending');
  assert.equal(yielded.receipt.unit_id, 'unit-one');
});

test('D batch: view cache is rebuildable, version-guarded, and never changes business snapshot', t => {
  const f = fixture(t, { git: true });
  init(f);
  const first = claim(f, 'session/one');
  const snapshot = git(f.root, 'status', '--porcelain', '--untracked-files=all');
  const one = json(r(f.root, 'view', '--id', id, '--format', 'markdown'));
  assert.ok(one.view.view_seq > 1, 'init and claim automatically refresh the cache');
  assert.match(one.markdown, /下一步/);
  fs.rmSync(path.join(f.root, '_plan/autopilot', id, 'progress-view.json'));
  fs.rmSync(path.join(f.root, '_plan/autopilot', id, 'progress-view.md'));
  const rebuilt = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(rebuilt.view_seq, 1);
  assert.equal(rebuilt.source_version, one.view.source_version);
  assert.equal(json(r(f.root, 'view', '--id', id, '--expected-revision', '1')).view.view_seq, 2);
  assert.equal(r(f.root, 'view', '--id', id, '--expected-revision', '1').status, 1, 'stale revision rejected');
  assert.equal(git(f.root, 'status', '--porcelain', '--untracked-files=all'), snapshot);
  assert.equal(first.task_id, id);
});

test('D batch: feedback docs yield path-specific controlled options while business changes keep the gate', t => {
  const f = fixture(t, { git: true });
  init(f);
  const first = claim(f, 'session/one'); takeover(f, first, 'native/one');
  yieldUnit(f, first);
  put(f.root, '_doc/skill进化树/note.md', 'feedback only\n');
  let decision = decideFull(f.root, 2).decisions[0];
  assert.equal(decision.reason, 'handoff_worktree_changed');
  assert.ok(decision.snapshot_guidance.non_business_paths.includes('_doc/skill进化树/note.md'));
  assert.match(decision.snapshot_guidance.options[0], /rebaseline --allow-paths _doc\/skill进化树\/note\.md/);
  assert.equal(decision.snapshot_guidance.dispatch_allowed, false);
  const view = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(view.snapshot_guidance.changed_paths.includes('_doc/skill进化树/note.md'), true);
  put(f.root, 'src/business.ts', 'export const changed = true;\n');
  decision = decideFull(f.root, 2).decisions[0];
  assert.equal(decision.reason, 'handoff_worktree_changed');
  assert.ok(decision.snapshot_guidance.business_paths.includes('src/business.ts'));
  assert.equal(json(r(f.root, 'claim', '--id', id, '--owner', 'session/two', '--provider', 'own', '--model', 'known'), 2).decisions[0].reason, 'handoff_worktree_changed');
  const refused = r(f.root, 'rebaseline', ...binding(first), '--evidence', 'first.md',
    '--reason', '仅接纳已列反馈文档', '--rebase-by', 'controller/test', '--allow-paths', '_doc/skill进化树/note.md');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /src\/business\.ts/);
  assert.equal(decide(f.root, 2).decisions[0].reason, 'handoff_worktree_changed');
});

test('A/B batch: explicit required registration creates a stable unit entry and records human decisions separately', t => {
  const f = fixture(t, { manifest: false, required: false });
  json(r(f.root, 'init', '--id', id, '--stage', 'P2', '--owner', 'controller/setup',
    '--unit', 'unit1.json', '--require-progress', '--reason', '跨会话持续交付清单'));
  const planFile = path.join(f.root, f.record, 'execution-plan.json');
  assert.equal(JSON.parse(fs.readFileSync(planFile, 'utf8')).units[0].id, 'unit-one');
  const progress = json(r(f.root, 'progress', '--id', id));
  assert.equal(progress.progress.health.status, 'available');
  assert.equal(progress.progress.delivery.progress_percent, 0);
  json(r(f.root, 'human-decision', '--id', id, '--result', 'rejected', '--by', 'reviewer/one',
    '--reason', '真实账号证据不足', '--item', 'unit-two'));
  const view = json(r(f.root, 'view', '--id', id)).view;
  assert.equal(view.human_decision.result, 'rejected');
  assert.equal(view.human_decision.item_id, 'unit-two');
  assert.equal(view.technical_acceptance, null);
  assert.equal(view.release_status, 'not_automated');
  json(r(f.root, 'human-decision', '--id', id, '--result', 'approved', '--by', 'reviewer/one',
    '--reason', '证据已补齐'));
  assert.equal(json(r(f.root, 'view', '--id', id)).view.human_decision.result, 'approved');
});

test('D batch: view rejects an older source version even without an explicit revision', t => {
  const f = fixture(t);
  init(f);
  const first = claim(f, 'session/one');
  json(r(f.root, 'view', '--id', id));
  const cachePath = path.join(f.root, '_plan/autopilot', id, 'progress-view.json');
  const newer = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  newer.source_at = '2099-01-01T00:00:00.000Z';
  newer.source_version = 'future-source-version';
  fs.writeFileSync(cachePath, JSON.stringify(newer, null, 2));
  assert.equal(r(f.root, 'view', '--id', id).status, 1);
  assert.equal(first.task_id, id);
});

test('P4 refuses incomplete delivery and blocked dependent work until matching evidence exists', t => {
  const f = fixture(t, { delivery: true });
  json(r(f.root, 'init', '--id', id, '--stage', 'P4', '--owner', 'controller/check', '--unit', 'unit1.json'));
  const first = claim(f); takeover(f, first, 'validation/first');
  put(f.root, `${f.record}/result.md`, '技术检查而非业务通过');
  const complete = r(f.root, 'complete', ...binding(first), '--evidence', 'result.md', '--handoff');
  assert.equal(complete.status, 1);
  assert.match(complete.stderr, /delivery_incomplete/);
  assert.ok(fs.existsSync(windowPath(f)));
  yieldUnit(f, first);
  const next = decideFull(f.root, 2).decisions[0];
  assert.equal(next.reason, 'delivery_dependency_pending');
  assert.equal(next.dispatch_id, undefined);
  assert.equal(next.dispatch_allowed, false);
  assert.equal(r(f.root, 'claim', '--id', id, '--owner', 'blocked').status, 2);
  assert.ok(!fs.existsSync(windowPath(f)));
});

test('the progress view cannot overwrite a task record, and the evidence path resolves', t => {
  const f = fixture(t, { delivery: true }); prepareSecond(f);
  const brief = json(r(f.root, 'brief', '--id', id));
  assert.equal(brief.last_success_step.evidence_path, path.join(f.root, f.record, 'first.md'));
  const target = `${f.record}/first.md`;
  const prior = fs.readFileSync(path.join(f.root, target));
  assert.equal(r(f.root, 'view', '--id', id, '--out', target).status, 1);
  assert.deepEqual(fs.readFileSync(path.join(f.root, target)), prior);
});

test('automatic progress snapshots follow durable events, including failed callbacks without duplicate replay', t => {
  const f = fixture(t, { delivery: true });
  const cache = path.join(f.root, '_plan/autopilot', id, 'progress-view.json');
  const cached = () => JSON.parse(fs.readFileSync(cache, 'utf8'));
  init(f);
  assert.equal(cached().summary.progress_text, '0/2');
  const first = claim(f);
  assert.equal(cached().window.owner, first.owner);
  takeover(f, first, 'native/refresh');
  json(r(f.root, 'heartbeat', ...binding(first), '--steps', '1'));
  assert.equal(cached().window.steps, 1);
  const args = ['evidence', ...binding(first), '--item', 'A', '--assertion', '资源归属已核实', '--kind', 'process',
    '--result', 'passed', '--env', JSON.stringify({version: 'v1'})];
  json(r(f.root, ...args));
  assert.equal(cached().summary.progress_text, '1/2');
  const seq = cached().view_seq;
  assert.equal(json(r(f.root, ...args)).duplicate, true);
  assert.equal(cached().view_seq, seq);
  yieldUnit(f, first);
  assert.equal(cached().window, null);
  json(r(f.root, 'blocker', '--id', id, '--item', 'B', '--reason', '等待授权'));
  assert.equal(cached().items[1].status, 'paused');
  json(r(f.root, 'blocker', '--id', id, '--item', 'B', '--resume'));
  assert.equal(cached().items[1].status, 'pending');
  const next = claim(f, 'session/two');
  put(f.root, `${f.record}/failure.md`, '缺少授权');
  json(r(f.root, 'fail', ...binding(next), '--handoff', '--evidence', 'failure.md'), 2);
  assert.equal(cached().window, null);
  assert.equal(cached().dispatch_allowed, false);
  assert.equal(cached().items[1].status, 'blocked');
  assert.ok(fs.readFileSync(cache.replace('.json', '.md'), 'utf8').includes('1/2'));
});

test('a failed derived cache write reports warning and leaves the original receipt intact', t => {
  const f = fixture(t); init(f); const first = claim(f);
  const dir = path.join(f.root, '_plan/autopilot', id);
  const cache = path.join(dir, 'progress-view.json');
  fs.renameSync(cache, cache + '.old'); fs.mkdirSync(cache);
  put(f.root, `${f.record}/fail.md`, 'stopped');
  const args = ['fail', ...binding(first), '--handoff', '--evidence', 'fail.md'];
  const outcome = json(r(f.root, ...args), 2);
  assert.equal(outcome.view_warning.reason, 'progress_refresh_failed');
  assert.equal(fs.existsSync(windowPath(f)), false);
  assert.equal(json(r(f.root, ...args), 2).duplicate, true);
  assert.equal(fs.readdirSync(path.join(dir, 'receipts')).length, 1);
});

test('execution-center API checks its token and reads computed data without writing a cache', async t => {
  const f = fixture(t, { delivery: true }); init(f);
  const file = path.join(f.root, '_plan/autopilot', id, 'progress-view.json');
  const prior = fs.readFileSync(file);
  // The HTTP server runs in this process, not in the isolated CLI subprocess.
  const previous = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = env.GIT_CEILING_DIRECTORIES;
  t.after(() => { if (previous === undefined) delete process.env.GIT_CEILING_DIRECTORIES; else process.env.GIT_CEILING_DIRECTORIES = previous; });
  const api = require('../skills/axns-devflow-ext-autopilot/scripts/model-page.cjs');
  const info = await api.start({projectRoot:f.root,port:0});
  t.after(() => { info.server.closeAllConnections(); info.server.close(); });
  const url = info.origin + '/api/execution-center';
  assert.equal((await fetch(url)).status, 403);
  const res = await fetch(url, { headers: { 'x-devflow-token': info.token } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.summary.progress_text, '0/2');
  assert.equal(data.tasks[0].task_id, id);
  assert.deepEqual(data, json(r(f.root, 'overview')));
  assert.deepEqual(fs.readFileSync(file), prior);
});

