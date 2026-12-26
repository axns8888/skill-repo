'use strict';
const fs = require('node:fs');
const core = require('./core.cjs');
const progress = require('./progress.cjs');

// This projection is public: never spread a receipt, runtime object or exception into it.
const sensitive = /(?:password|passwd|secret|cookie|authorization|api[_ -]?key|access[_ -]?key|token|账号|密码|密钥|凭据|令牌|身份证|手机号|员工姓名|account)\s*[：:=]|\bbearer\s+|\b(?:sk-|ghp_|AKIA)[\w-]{8,}|[\w.+-]+@[\w.-]+\.\w+|\b1[3-9]\d{9}\b|[a-z]:[\\/]|\\\\|(?:^|\s)\/[^/]/i;
function text(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (sensitive.test(value) || /姓名|员工号|隐私|完整对话|凭证|\b(?:token|secret|password|cookie)\b/i.test(value)) return '（已隐藏）';
  return value.trim().slice(0, 2000).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replaceAll('<', '＜').replaceAll('>', '＞');
}
const texts = values => (values ?? []).map(text).filter(Boolean);
const stamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.+Z-]+$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
const latest = values => values.map(stamp).reduce((a, b) => b && (!a || Date.parse(b) > Date.parse(a)) ? b : a, null);
const statuses = ['completed', 'in_progress', 'blocked', 'paused', 'review', 'pending'];
function summary(items, known) {
  const counts = Object.fromEntries(statuses.map(key => [key, 0]));
  for (const item of items) counts[item.status]++;
  const total = known && items.length ? items.length : null;
  return { total, ...counts, progress_text: total ? `${counts.completed}/${total}` : '进度暂不可计算' };
}
function publicItem(item) {
  if (!statuses.includes(item.status) || typeof item.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(item.id))
    core.fail('验收项标识或状态无效');
  return { id: item.id, title: text(item.title) || item.id, status: item.status, status_label: text(item.status_label),
    acceptance: texts(item.acceptance), depends_on: texts(item.depends_on), waiting_for: texts(item.waiting_for),
    blocker: text(item.blocker), updated_at: stamp(item.updated_at), owner: text(item.owner),
    evidence: (item.evidence ?? []).map(e => ({ assertion: text(e.assertion), evidence_file: text(e.evidence_file), at: stamp(e.at) })),
    history: (item.history ?? []).map(e => ({ at: stamp(e.at), result: text(e.result), assertion: text(e.assertion) })),
    unverified_scope: texts(item.unverified_scope) };
}
function projectTask(raw) {
  const items = raw.items.map(publicItem);
  if (new Set(items.map(item => item.id)).size !== items.length) core.fail('重复的验收项');
  return { task_id: raw.task_id, title: text(raw.title) || raw.task_id, source: raw.source, stage: text(raw.stage),
    owner: text(raw.owner), updated_at: latest([raw.updated_at, ...items.map(i => i.updated_at)]),
    summary: summary(items, raw.summary.total === items.length), next_action: text(raw.next_action),
    blockers: texts(raw.blockers), items };
}
function activeTask(ctx, d, decision) {
  const task_id = d.task.task_id;
  const view = progress.compose(ctx, d, decision);
  const { delivery } = view;
  return projectTask({ task_id, title: delivery.title, source: 'active', stage: d.stage?.stage ?? d.window?.stage,
    owner: d.window?.owner, updated_at: latest([view.source_at, delivery.updated_at, d.window?.heartbeat_at]),
    summary: { total: delivery.scope_unknown ? null : delivery.denominator }, next_action: view.next_action.text,
    blockers: view.blockers.map(b => b.text), items: delivery.items });
}
function offlineTask(ctx, taskId) {
  const raw = require('./portable.cjs').offline(ctx, taskId);
  if (!raw) return null;
  if (raw.task_id !== taskId || !['archive', 'portable', 'offline'].includes(raw.source)) core.fail('离线工单身份冲突');
  return projectTask(raw);
}
function collectTasks(ctx, warn) {
  const decisions = new Map(core.evaluate(ctx).result.decisions.map(d => [d.task_id, d]));
  const tasks = new Map(), ready = new Set();
  for (const d of ctx.detailed ?? []) {
    const id = d.task.task_id, decision = decisions.get(id);
    const portable = !d.window && (['portable_confirmation_required', 'portable_checkpoint_invalid'].includes(decision.reason) ||
      (!d.stage && fs.existsSync(core.safe(d.taskRoot, `_plan/process/${id}/progress-checkpoint.json`))));
    const task = (portable && offlineTask(ctx, id)) || activeTask(ctx, d, decision);
    if (task.source === 'active' && decision.dispatch_allowed && task.summary.total !== null) ready.add(id);
    tasks.set(id, task);
  }
  for (const name of ctx.read.names(core.safe(ctx.root, '_plan/process'))) {
    try { core.id(name); } catch { continue; }
    if (tasks.has(name)) continue;
    try {
      if (!fs.statSync(core.safe(ctx.root, `_plan/process/${name}`)).isDirectory()) continue;
      const task = offlineTask(ctx, name);
      if (task) tasks.set(name, task);
    } catch { warn(`工单 ${name} 路径或记录异常，未计入进度`); }
  }
  const rank = task => ready.has(task.task_id) ? 0 : task.source === 'active' ? 1 : task.blockers.length ? 2 : 3;
  return [...tasks.values()].sort((a, b) => rank(a) - rank(b) || a.task_id.localeCompare(b.task_id));
}

// The tree is a placement index, not a second source of completion state.
function buildTree(ctx, tasks, warn, note) {
  const records = new Map(tasks.map(t => [t.task_id, t]));
  const mapped = new Set(), ids = new Set(), placed = new Set();
  let configured = false, tree = [];
  function visit(node, depth = 1) {
    if (depth > 32 || ids.size >= 10000) core.fail('项目树超出限制');
    core.keys(node, ['id', 'title', 'task_id', 'item_id', 'children'], '项目树节点');
    const { id, task_id, item_id, children = [] } = node;
    const title = text(node.title);
    if (!title || !Array.isArray(children) || !id || id.length > 128 || text(id) !== id || ids.has(id))
      core.fail('节点标识冲突或格式错误');
    ids.add(id);
    const result = { id, title, children: [] };
    if (task_id !== undefined) {
      result.task_id = core.id(task_id);
      if (!records.has(task_id)) warn('项目树引用不存在的工单');
      placed.add(task_id);
    }
    if (item_id !== undefined) {
      if (!task_id || children.length || typeof item_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(item_id))
        core.fail('验收项只能作为工单叶节点');
      const key = `${task_id}:${item_id}`;
      if (mapped.has(key)) { note('项目树重复引用的验收项已去重'); return null; }
      mapped.add(key);
      if (!records.get(task_id)?.items.some(i => i.id === item_id)) warn('项目树引用不存在的验收项');
      result.item_id = item_id;
    } else if (!children.length && !task_id) warn('项目树含未绑定的叶节点，范围待核实');
    result.children = children.map(child => visit(child, depth + 1)).filter(Boolean);
    if (children.length && !result.children.length && !task_id) return null;
    return result;
  }
  try {
    const file = core.safe(ctx.root, '_plan/project-tree.json');
    if (fs.existsSync(file) && fs.statSync(file).size > 1024 * 1024) core.fail('项目树过大');
    const raw = ctx.read.json(file);
    if (raw) {
      core.keys(raw, ['version', 'tree'], '项目树');
      if (raw.version !== 1 || !Array.isArray(raw.tree)) core.fail('项目树版本或格式无效');
      tree = raw.tree.map(node => visit(node)).filter(Boolean);
      configured = true;
    }
  } catch {
    mapped.clear(); ids.clear(); placed.clear();
    warn('项目树格式、循环或标识冲突，已回退为按工单展示');
  }
  function unique(id) {
    while (ids.has(id)) id = '_' + id;
    ids.add(id); return id;
  }
  const rest = [];
  for (const { task_id, title, items } of tasks) {
    const children = items.filter(item => !mapped.has(`${task_id}:${item.id}`)).map(item => ({
      id: unique(`${task_id}:${item.id}`), title: item.title, task_id, item_id: item.id, children: [] }));
    if (children.length || (!items.length && !placed.has(task_id)))
      rest.push({ id: unique(task_id), title, task_id, children });
  }
  if (configured && rest.length) tree.push({ id: unique('unmapped'), title: '未映射工单与验收项', children: rest });
  else tree.push(...rest);
  return tree;
}

function collect(project) {
  const warnings = new Set();
  let known = true;
  const note = message => warnings.add(message);
  const warn = message => { known = false; note(message); };
  let tasks = [], tree = [];
  if (project) {
    try {
      const ctx = core.context(project);
      const snapshot = collectTasks(ctx, warn);
      const hierarchy = buildTree(ctx, snapshot, warn, note);
      core.verify(ctx);
      tasks = snapshot; tree = hierarchy;
    } catch { warn('项目记录不可用或读取期间已变化，请核对配置与协调锁后刷新'); }
  }
  if (tasks.some(t => t.summary.total === null)) warn('存在范围未知的工单，项目进度暂不可计算');
  const next = tasks.find(task => task.source !== 'archive' && task.next_action);
  return { version: 1, updated_at: latest(tasks.map(t => t.updated_at)),
    summary: summary(tasks.flatMap(t => t.items), known),
    next_action: next ? `${next.task_id}：${next.next_action}` : null, warnings: [...warnings], tasks, tree };
}

module.exports = { collect, publicText: text };
