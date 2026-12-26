"use strict";
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const core = require('./core.cjs');
const units = require('./units.cjs');

const PLAN_FILE = 'execution-plan.json';
const MAX_ITEMS = 128;

function text(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000 || /[\r\n\0]/.test(value))
    core.fail(label + ' 必须为有界单行文本');
  return value;
}
function id(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(value)) core.fail(label + ' 无效');
  return value;
}
function load(ctx, d) {
  const relative = '_plan/process/' + d.task.task_id + '/' + PLAN_FILE;
  const file = core.safe(d.taskRoot, relative);
  const raw = ctx.read.json(file);
  if (raw === null) return null;
  core.keys(raw, ['version', 'task_id', 'title', 'units'], 'execution-plan');
  if (raw.version !== 1) core.fail('execution-plan.version 必须为 1');
  if (raw.task_id !== d.task.task_id) core.fail('execution-plan.task_id 与任务不一致');
  if (raw.title !== undefined) text(raw.title, 'execution-plan.title');
  if (!Array.isArray(raw.units) || !raw.units.length || raw.units.length > MAX_ITEMS)
    core.fail(`execution-plan.units 必须包含 1-${MAX_ITEMS} 项`);

  const seen = new Set();
  const items = raw.units.map((item, index) => {
    core.keys(item, ['id', 'file', 'title', 'depends_on', 'order'], 'execution-plan.units');
    const itemId = id(item.id, 'execution-plan.units.id');
    if (seen.has(itemId)) core.fail('execution-plan.units.id 重复：' + itemId);
    seen.add(itemId);
    core.relativePath(item.file);
    const depends = item.depends_on ?? [];
    if (!Array.isArray(depends) || depends.length > MAX_ITEMS) core.fail(itemId + '.depends_on 必须为有界数组');
    for (const dependency of depends) id(dependency, itemId + '.depends_on');
    if (item.title !== undefined) text(item.title, itemId + '.title');
    if (item.order !== undefined && (!Number.isSafeInteger(item.order) || item.order < 1))
      core.fail(itemId + '.order 必须为正整数');
    const unit = units.load(ctx, d, item.file);
    if (unit.spec.id !== itemId) core.fail(`${itemId} 与 ${item.file} 的 unit.id 不一致`);
    return { id: itemId, file: item.file, title: item.title ?? unit.spec.goal,
      depends_on: [...depends], order: item.order ?? index + 1, unit };
  });
  const ids = new Set(items.map(item => item.id));
  for (const item of items) for (const dependency of item.depends_on)
    if (!ids.has(dependency)) core.fail(`${item.id}.depends_on 引用不存在：${dependency}`);
  const graph = new Map(items.map(item => [item.id, item.depends_on]));
  const visiting = new Set(), visited = new Set();
  function visit(key) {
    if (visited.has(key)) return;
    if (visiting.has(key)) core.fail('execution-plan 循环依赖：' + key);
    visiting.add(key);
    graph.get(key).forEach(visit);
    visiting.delete(key); visited.add(key);
  }
  ids.forEach(visit);
  const normalized = { version: 1, task_id: raw.task_id, ...(raw.title !== undefined ? { title: raw.title } : {}),
    units: items.map(item => ({ id: item.id, file: item.file, title: item.title, depends_on: item.depends_on, order: item.order, sha256: item.unit.sha256 })) };
  const sha256 = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  return { file: relative, sha256, title: raw.title ?? null, units: items };
}
function unitId(windowOrRequest) {
  return windowOrRequest?.unit_id ?? windowOrRequest?.work_unit?.spec?.id ?? windowOrRequest?.request?.work_unit?.spec?.id ?? null;
}
function receipts(ctx, d) {
  const dir = core.safe(ctx.root, '_plan/autopilot/' + d.task.task_id + '/receipts');
  return ctx.read.names(dir).filter(name => /^[a-f0-9]{64}\.json$/.test(name)).map(name => ctx.read.json(core.safe(dir, name)))
    .filter(Boolean).sort((a, b) => Date.parse(a.at || '') - Date.parse(b.at || ''));
}
function inspect(ctx, d, { summaryOnly = false } = {}) {
  const plan = load(ctx, d);
  const current = unitId(d.window);
  const next = d.stage?.next_unit?.spec?.id ?? null;
  if (!plan) return { action: 'plan', task_id: d.task.task_id, plan: null,
    summary: null, current_unit_id: current, next_unit_id: next,
    reason: 'execution_plan_missing' };

  const state = new Map(plan.units.map(item => [item.id, {
    id: item.id, file: item.file, title: item.title, depends_on: item.depends_on, order: item.order,
    goal: item.unit.spec.goal, inputs: item.unit.spec.inputs, write_scope: item.unit.spec.write_scope,
    done_when: item.unit.spec.done_when, stop_when: item.unit.spec.stop_when, budget: item.unit.spec.budget,
    sha256: item.unit.sha256, status: 'pending', attempts: 0, window_count: 0,
    evidence: null, last_dispatch_id: null, last_session_id: null, last_at: null, blocked_by: []
  }]));
  for (const receipt of receipts(ctx, d)) {
    const itemId = receipt.unit_id ?? receipt.work_unit_id ?? null;
    if (!itemId || !state.has(itemId)) continue;
    const item = state.get(itemId);
    item.window_count += 1;
    item.last_dispatch_id = receipt.dispatch_id ?? item.last_dispatch_id;
    item.last_session_id = receipt.session_id ?? item.last_session_id;
    item.last_at = receipt.at ?? item.last_at;
    item.evidence = receipt.evidence ?? item.evidence;
    if (receipt.outcome === 'yield' || receipt.outcome === 'complete') item.status = 'completed';
    else if (receipt.outcome === 'fail' || receipt.outcome === 'interrupt') {
      item.status = 'failed'; item.attempts += 1;
    }
  }
  if (current && state.has(current)) {
    const item = state.get(current);
    item.status = 'running';
    item.window_count = Math.max(item.window_count, 1);
    item.last_dispatch_id = d.window.dispatch_id;
    item.last_session_id = d.window.session_id ?? item.last_session_id;
    item.window_index = d.window.window_index ?? item.window_count;
  }
  for (const item of state.values()) {
    item.blocked_by = item.depends_on.filter(dependency => ['failed', 'blocked'].includes(state.get(dependency)?.status));
    if (item.status === 'pending' && item.blocked_by.length) item.status = 'blocked';
    if (item.status === 'pending' && next === item.id) item.status = 'ready';
  }
  const list = [...state.values()].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const counts = Object.fromEntries(['pending', 'ready', 'running', 'completed', 'blocked', 'failed', 'skipped'].map(status => [status, 0]));
  for (const item of list) counts[item.status] = (counts[item.status] ?? 0) + 1;
  const summary = { total: list.length, ...counts, in_progress: counts.running,
    progress_percent: list.length ? Math.round(counts.completed * 100 / list.length) : 0,
    current_unit_id: current, next_unit_id: next };
  const result = { action: 'plan', task_id: d.task.task_id,
    plan: { file: plan.file, sha256: plan.sha256, title: plan.title }, summary,
    current_unit_id: current, next_unit_id: next,
    window: d.window ? { unit_id: current, window_index: d.window.window_index ?? null,
      owner: d.window.owner, dispatch_id: d.window.dispatch_id, session_id: d.window.session_id ?? null,
      phase: d.window.phase, opened_at: d.window.opened_at, heartbeat_at: d.window.heartbeat_at } : null };
  if (!summaryOnly) result.units = list;
  return result;
}
function summary(ctx, d) {
  const result = inspect(ctx, d, { summaryOnly: true });
  if (!result.plan) return null;
  return { plan: result.plan, summary: result.summary, current_unit_id: result.current_unit_id,
    next_unit_id: result.next_unit_id };
}
function assertListed(ctx, d, unit) {
  const plan = load(ctx, d);
  if (!plan) return;
  if (!plan.units.some(item => item.id === unit.spec.id && item.file === unit.file && item.unit.sha256 === unit.sha256))
    core.fail(`短工单未列入 execution-plan.json：${unit.spec.id}`);
}
// A confirmed portable process proof can satisfy a single-unit prerequisite, never a business assertion.
// No synthetic dispatch, owner, session or receipt is created.
function portablePrerequisites(ctx, d, dependencies, completed) {
  if (!dependencies.some(id => !completed.has(id))) return;
  const marker = core.safe(ctx.root, `_plan/autopilot/${d.task.task_id}/checkpoint-local.json`);
  if (!ctx.read.json(marker)?.adopted) return;
  const progress = require('./progress.cjs');
  const delivery = progress.delivery(ctx, d);
  if (delivery.scope_unknown || delivery.conflicts.length) return;
  for (const id of dependencies) {
    const related = delivery.items.filter(i => i.unit_ids.includes(id));
    if (related.length && related.every(i => i.kind === 'process' && i.unit_ids.length === 1 && i.status === 'completed' &&
        i.acceptance.every(a => i.evidence.some(e => e.assertion === a && e.portable)))) completed.add(id);
  }
}
function assertReady(ctx, d, unit, additionalCompleted = []) {
  const current = load(ctx, d);
  if (!current) return;
  const item = current.units.find(value => value.id === unit.spec.id && value.file === unit.file && value.unit.sha256 === unit.sha256);
  if (!item) core.fail(`短工单未列入 execution-plan.json：${unit.spec.id}`);
  const completed = new Set([...receipts(ctx, d)
    .filter(receipt => ['yield', 'complete'].includes(receipt.outcome))
    .map(receipt => receipt.unit_id ?? receipt.work_unit_id)
    .filter(Boolean), ...additionalCompleted]);
  portablePrerequisites(ctx, d, item.depends_on, completed);
  const blocked = item.depends_on.filter(dependency => !completed.has(dependency));
  if (blocked.length) core.fail(`${item.id} 依赖未完成：${blocked.join('、')}`);
}
function nextWindowIndex(ctx, d, itemId) {
  const plan = load(ctx, d);
  if (!plan || !plan.units.some(item => item.id === itemId)) return null;
  return receipts(ctx, d).filter(receipt => (receipt.unit_id ?? receipt.work_unit_id) === itemId).length + 1;
}
module.exports = { PLAN_FILE, load, inspect, summary, assertListed, assertReady, nextWindowIndex, unitId, receipts };
