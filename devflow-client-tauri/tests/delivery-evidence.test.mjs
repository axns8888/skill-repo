import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { deliveryEvidence } from '../scripts/lib/delivery-evidence.cjs';

// 仅模拟运行器落盘格式，不启动调度、项目命令或模型。
const taskId = '20261227-delivery-test';
const dir = `_plan/autopilot/${taskId}`, record = `_plan/process/${taskId}`;
const events = `${dir}/events.jsonl`, log = `${record}/autopilot-events.jsonl`;
const template = new URL('../../skills/axns-devflow/assets/model-routing.json', import.meta.url);
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const at = n => new Date(Date.UTC(2025, 0, 1, 0, n)).toISOString();
const receipt = r => `${dir}/receipts/${r.dispatch_id}.json`;
const lines = rows => rows.map(row => JSON.stringify(row)).join('\n') + '\n';
function fixture(t) {
  const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-facts-')));
  t.after(() => fs.rmSync(project, { recursive: true, force: true }));
  const file = name => path.join(project, name);
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const doc = JSON.parse(fs.readFileSync(template));
  write('AGENTS.md', 'extensions: [autopilot]\ntask_workspace: single\nautopilot_config: _plan/autopilot.json');
  write('_plan/autopilot.json', { version: 1 });
  write('_plan/prompts/project.md', '基线');
  write('_plan/flow.md', '流程');
  write('_plan/model-routing.json', doc);
  write('_plan/.active_plan', taskId);
  const spec = { id: 'second', goal: 'private-goal', inputs: [], write_scope: [], done_when: ['完成'],
    stop_when: ['停止'], budget: { max_minutes: 10, max_steps: 4 }, launch: { scenario: 'simple_execution' } };
  write(`${record}/second.json`, spec);
  fs.utimesSync(file(`${record}/second.json`), new Date(at(0)), new Date(at(0)));
  const next_unit = { file: 'second.json', sha256: digest(spec), spec };
  const { executor, provider, model } = doc.models.deepseek_main;
  const route = { executor, provider, model };
  const first = { task_id: taskId, stage: 'P2', owner: 'private-first', dispatch_id: digest(1), outcome: 'yield',
    at: at(5), evidence: 'first.md', session_id: 'private-session-a', unit_id: 'first', head: null,
    worktree_snapshot: digest('first'), next_unit };
  const last = { task_id: taskId, stage: 'P2', owner: 'private-second', dispatch_id: digest(2), outcome: 'complete',
    at: at(12), evidence: 'second.md', session_id: 'private-session-b', unit_id: spec.id, head: null,
    worktree_snapshot: digest('second'), effective_route: route, route_status: 'route_verified', route_source: 'unit',
    route_evidence: { ...route, reasoning: null, source: 'platform_session_header', verified: true } };
  const stage = { task_id: taskId, stage: last.stage, state: 'completed', owner: last.owner, updated_at: last.at,
    last_dispatch_id: last.dispatch_id, last_session_id: last.session_id, evidence: last.evidence,
    completed_head: null, completed_worktree: last.worktree_snapshot };
  const starts = [], ends = [];
  for (const r of [first, last]) {
    const { stage, owner, dispatch_id, evidence, outcome, at: end } = r;
    write(receipt(r), r);
    const proof = `${record}/${evidence}`;
    write(proof, 'private-proof sk-secret');
    fs.utimesSync(file(proof), new Date(at(0)), new Date(at(0)));
    starts.push({ action: 'reserved', at: at(r === first ? 0 : 6), stage, owner, dispatch_id, adapter: 'session' });
    ends.push({ action: outcome, at: end, stage, owner, dispatch_id, evidence, next_unit: r.next_unit?.file });
  }
  write(`${dir}/stage.json`, stage);
  write(events, lines(starts));
  write(log, lines(ends));
  const facts = () => {
    const result = deliveryEvidence({ project, taskId });
    assert.doesNotMatch(JSON.stringify(result), /private-|sk-secret|[a-f0-9]{64}|\.md/);
    return result;
  };
  return { project, file, write, first, last, stage, starts, ends, facts, model };
}

test('跨文件匹配让渡与完成；损坏展示缓存不影响原回执，不写项目', t => {
  const { file, project, write, facts, model } = fixture(t);
  write(`${dir}/progress-view.json`, '{private-broken');
  write(`${dir}/progress-view.md`, 'private-broken');
  write('git.cmd', '@echo invoked > sentinel');
  const tree = () => fs.readdirSync(project, { recursive: true }).sort().map(name =>
    [name, fs.lstatSync(file(name)).isFile() ? digest(fs.readFileSync(file(name))) : '']);
  const before = tree();
  const { notes, ...result } = facts();
  assert.deepEqual(result, { taskId, scene: 'simple_execution', elapsedMinutes: 12, recoveryMinutes: 7,
    model, routeVerified: true, status: '阶段已完成' });
  assert.match(notes.join(''), /不证明交付通过/);
  assert.deepEqual(tree(), before);
});

test('单次派发或仅有心跳不构成接续，声明不得冒充实际模型', t => {
  const { first, last, starts, ends, facts, write, file } = fixture(t);
  write(events, lines([starts[1], { ...starts[1], action: 'heartbeat', steps: 9 }]));
  write(log, lines([ends[1]]));
  assert.equal(facts().elapsedMinutes, null); // 遗漏此前派发，不能缩短分母。
  fs.unlinkSync(file(receipt(first)));
  write(receipt(last), { ...last, route_evidence: { ...last.route_evidence, source: 'config_declared' } });
  const result = facts();
  assert.equal(result.elapsedMinutes, 6);
  assert.equal(result.recoveryMinutes, null);
  assert.equal(result.routeVerified, false);
  assert.equal(result.model, '');
  assert.equal(result.scene, '');
});

test('重复会话、短单不一致或旧持权人不算有效接续，未登记模型不透传', t => {
  const { first, last, starts, ends, facts, write } = fixture(t);
  for (const patch of [{ session_id: last.session_id }, { session_id: null }]) {
    write(receipt(first), { ...first, ...patch });
    assert.equal(facts().recoveryMinutes, null);
  }
  write(receipt(first), first);
  write(receipt(last), { ...last, unit_id: 'other' });
  assert.equal(facts().recoveryMinutes, null);
  const model = 'private-unlisted';
  write(receipt(last), { ...last, effective_route: { ...last.effective_route, model }, route_evidence: { ...last.route_evidence, model } });
  assert.equal(facts().model, '');
  write(receipt(first), { ...first, owner: last.owner });
  write(events, lines([{ ...starts[0], owner: last.owner }, starts[1]]));
  write(log, lines([{ ...ends[0], owner: last.owner }, ends[1]]));
  assert.equal(facts().recoveryMinutes, null);
});

test('旧窗口未交接、写锁存在、结果缺失均须停手，不把过期心跳当终止证明', t => {
  const { last, file, write, facts } = fixture(t);
  const binding = { task_id: taskId, owner: last.owner, stage: last.stage, dispatch_id: last.dispatch_id };
  write(`${dir}/window.json`, { ...binding, request: binding, heartbeat_at: at(0), phase: 'running' });
  assert.match(facts().notes.join(''), /停手/);
  fs.unlinkSync(file(`${dir}/window.json`));
  write('_plan/autopilot/.lock', 'private-lock');
  assert.match(facts().notes.join(''), /停手/);
  fs.unlinkSync(file('_plan/autopilot/.lock'));
  fs.unlinkSync(file(receipt(last)));
  assert.match(facts().notes.join(''), /停手/);
});

test('拒绝伪造、跨任务、过期、未来或乱序证据，不外泄原始字段', t => {
  const { first, last, stage, starts, ends, write, facts } = fixture(t);
  const invalid = () => {
    const result = facts();
    assert.equal(result.elapsedMinutes, null);
    assert.equal(result.recoveryMinutes, null);
    assert.equal(result.routeVerified, false);
    assert.match(result.notes.join(''), /停手/);
  };
  for (const patch of [{ task_id: 'private-other' }, { dispatch_id: digest(3) }, { session_id: 'private-other' },
      { worktree_snapshot: digest(9) }, { at: at(9) }]) {
    write(receipt(last), { ...last, ...patch }); invalid();
  }
  write(receipt(last), last);
  write(receipt(first), { ...first, next_unit: { ...first.next_unit, sha256: digest(1) } }); invalid();
  write(receipt(first), first);
  for (const patch of [{ at: '2099-01-01T00:00:00.000Z' }, { at: at(4) }, { owner: 'private-other' }]) {
    write(events, lines([starts[0], { ...starts[1], ...patch }])); invalid();
  }
  write(events, lines(starts));
  write(log, lines([...ends, ends[1]])); invalid();
  write(log, lines(ends));
  write(`${dir}/stage.json`, { ...stage, evidence: '../private-other' }); invalid();
  write(`${dir}/stage.json`, stage);
  write(`${record}/second.md`, 'private-changed'); invalid();
});

test('拒绝不安全编号、路径、登记错位、硬链接与目录链接', t => {
  const { project, file, write, facts, last } = fixture(t);
  for (const value of ['../private-data', '20261227-sk-secret', '__proto__']) {
    assert.equal(deliveryEvidence({ project, taskId: value }).taskId, '');
  }
  write('_plan/.active_plan', '20261227-other');
  assert.equal(facts().elapsedMinutes, null);
  write('_plan/.active_plan', taskId);
  for (const name of [events, receipt(last), `${record}/second.md`]) {
    fs.linkSync(file(name), file('copy'));
    assert.equal(facts().elapsedMinutes, null);
    fs.unlinkSync(file('copy'));
  }
  fs.renameSync(file(record), file('elsewhere'));
  fs.symlinkSync(file('elsewhere'), file(record), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(facts().elapsedMinutes, null);
});
