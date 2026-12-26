'use strict';
// Single source of truth for execution / delivery / human-decision progress.
// All view and policy files live under _plan/autopilot/<task-id>/ (runtime, excluded from business snapshots).
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const core = require('./core.cjs');
const plan = require('./plan.cjs');

const POLICY_FILE = 'progress-policy.json';
const PAUSE_FILE = 'progress-pause.json';
const DELIVERY_FILE = 'delivery-items.json';
const EVENTS_FILE = 'evidence-events.jsonl';
const VIEW_FILE = 'progress-view.json';
const VIEW_MD_FILE = 'progress-view.md';
const HUMAN_DECISION_FILE = 'human-decision.json';
const MAX_FILE_BYTES = 256 * 1024;
const MAX_EVENT_LINES = 1000;
const NON_BUSINESS_PREFIXES = ['_doc/', 'docs/', '_plan/autopilot/'];

function boundedText(value, label, max = 1000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\r\n\0]/.test(value))
    core.fail(label + ' 必须为有界单行文本');
  return value.trim();
}
function pauseItemId(value) { return boundedText(value, '--item', 80); }
function boundedList(value, label, max = 64) {
  if (!Array.isArray(value) || value.length > max) core.fail(label + ' 必须为有界数组');
  return value.map((item, index) => boundedText(item, `${label}[${index}]`));
}
function readJsonSafe(ctx, file, root = ctx.root) {
  let text;
  try { text = ctx.read.text(core.safe(root, file)); } catch (error) { return { ok: false, reason: 'read_error', detail: error.message }; }
  if (text === null) return { ok: false, reason: 'missing', detail: null };
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) return { ok: false, reason: 'too_large', detail: file };
  try { return { ok: true, value: JSON.parse(text.replace(/^\uFEFF/, '')) }; }
  catch (error) { return { ok: false, reason: 'invalid_json', detail: `${file}: ${error.message}` }; }
}
function runtimeRead(ctx, taskId, name) {
  const result = readJsonSafe(ctx, '_plan/autopilot/' + taskId + '/' + name);
  if (!result.ok && result.reason !== 'missing') core.fail(name + ': ' + result.reason);
  return result;
}
function policy(ctx, taskId) {
  const result = runtimeRead(ctx, taskId, POLICY_FILE);
  if (!result.ok) return { required: !!ctx.cfg.execution.require_progress_manifest, source: 'config', reason: null };
  const value = result.value;
  core.keys(value, ['task_id', 'required', 'reason', 'required_at', 'required_by'], POLICY_FILE);
  if (value.task_id !== taskId || typeof value.required !== 'boolean') core.fail(POLICY_FILE + ' 身份或 required 无效');
  return { required: value.required || !!ctx.cfg.execution.require_progress_manifest, source: 'task_policy', reason: value.reason ?? null,
    required_at: value.required_at ?? null, required_by: value.required_by ?? null };
}
function pause(ctx, taskId) {
  const result = runtimeRead(ctx, taskId, PAUSE_FILE);
  if (!result.ok) return { items: [] };
  const value = result.value;
  core.keys(value, ['task_id', 'items'], PAUSE_FILE);
  if (value.task_id !== taskId || !Array.isArray(value.items)) core.fail(PAUSE_FILE + ' 身份或 items 无效');
  return { items: value.items.map(item => {
    core.keys(item, ['item_id', 'reason', 'by', 'at'], 'progress-pause.items');
    return { item_id: boundedText(item.item_id, 'item_id', 80), reason: boundedText(item.reason, 'reason'),
      by: boundedText(item.by, 'by', 80), at: boundedText(item.at, 'at', 60) };
  }) };
}
function humanDecision(ctx, taskId) {
  const result = runtimeRead(ctx, taskId, HUMAN_DECISION_FILE);
  if (!result.ok) return { result: 'pending', by: null, reason: null, at: null, item_id: null, source: 'default' };
  const value = result.value;
  core.keys(value, ['task_id', 'result', 'by', 'reason', 'at', 'item_id'], HUMAN_DECISION_FILE);
  if (value.task_id !== taskId || !['pending', 'approved', 'rejected', 'closed'].includes(value.result))
    core.fail(HUMAN_DECISION_FILE + ' 身份或 result 无效');
  return { result: value.result, by: boundedText(value.by, 'by', 80),
    reason: value.reason ? boundedText(value.reason, 'reason') : null, at: boundedText(value.at, 'at', 60),
    item_id: value.item_id ?? null, source: 'recorded' };
}
function loadPlanSafe(ctx, d) {
  const relative = '_plan/process/' + d.task.task_id + '/' + plan.PLAN_FILE;
  const result = readJsonSafe(ctx, relative, d.taskRoot);
  if (!result.ok) return { ok: false, status: result.reason === 'missing' ? 'missing' : 'corrupt', reason: result.reason, detail: result.detail };
  try {
    const loaded = plan.load(ctx, d);
    validateDependencies(loaded.units);
    return { ok: true, plan: loaded };
  }
  catch (error) { return { ok: false, status: 'corrupt', reason: 'invalid_schema', detail: error.message }; }
}
function safeReceipts(ctx, d) {
  try { return plan.receipts(ctx, d); } catch { return []; }
}
function recordFiles(ctx, d) {
  let names;
  try { names = fs.readdirSync(core.safe(d.taskRoot, '_plan/process/' + d.task.task_id)).sort(); } catch { return []; }
  return names.slice(0, 128);
}
// Deterministic, read-only mapping for old or damaged plans. Never writes or fixes files.
function recoveryDraft(ctx, d, loaded) {
  const files = recordFiles(ctx, d);
  const determinable = { task_id: d.task.task_id, stage: d.stage?.stage ?? null, state: d.stage?.state ?? null,
    owner: d.stage?.owner ?? null, head: d.head,
    unit_candidates: [], receipts: [], delivery_items: null };
  const to_verify = [];
  const conflicts = [];
  for (const name of files) {
    if (!name.endsWith('.json') || name === plan.PLAN_FILE || name === DELIVERY_FILE) continue;
    const res = readJsonSafe(ctx, '_plan/process/' + d.task.task_id + '/' + name, d.taskRoot);
    if (!res.ok) continue;
    if (typeof res.value?.id === 'string' && Array.isArray(res.value?.done_when))
      determinable.unit_candidates.push({ file: name, id: res.value.id, goal: res.value.goal ?? null });
  }
  const delivery = readJsonSafe(ctx, '_plan/process/' + d.task.task_id + '/' + DELIVERY_FILE, d.taskRoot);
  if (delivery.ok && Array.isArray(delivery.value?.items))
    determinable.delivery_items = delivery.value.items.map(item => item?.id);
  const receipts = safeReceipts(ctx, d).slice(-20);
  for (const item of receipts) determinable.receipts.push({ dispatch_id: item.dispatch_id, outcome: item.outcome,
    unit_id: item.unit_id ?? item.work_unit_id ?? null, evidence: item.evidence ?? null, at: item.at ?? null });
  if (!loaded.ok) {
    if (loaded.status === 'missing') conflicts.push({ path: plan.PLAN_FILE, issue: 'execution_plan_missing' });
    else conflicts.push({ path: plan.PLAN_FILE, issue: 'execution_plan_corrupt', detail: loaded.detail });
  } else {
    const seen = new Set();
    for (const item of loaded.plan.units) {
      if (seen.has(item.id)) conflicts.push({ path: item.file, issue: 'duplicate_unit_id', id: item.id });
      seen.add(item.id);
    }
    for (const item of loaded.plan.units)
      for (const dep of item.depends_on)
        if (!seen.has(dep)) conflicts.push({ path: item.file, issue: 'missing_dependency', id: item.id, dependency: dep });
  }
  to_verify.push('清单项顺序、依赖与完成条件是否与现行唯一计划一致');
  to_verify.push('每条证据是否与当前版本、角色、环境和实际结果匹配');
  to_verify.push('当前窗口持权、暂停决定与尚未确认的副作用');
  return { determinable, to_verify, conflicts: conflicts.slice(0, 20),
    estimated_changes: '只读草案，不写入清单、不改旧回执；确认后一次性受控恢复' };
}
function health(ctx, d) {
  let p, loaded;
  try {
    p = policy(ctx, d.task.task_id);
    loaded = loadPlanSafe(ctx, d);
    pause(ctx, d.task.task_id);
    humanDecision(ctx, d.task.task_id);
    const manifest = deliveryManifest(ctx, d, loaded);
    if (manifest.ok || loaded.status === 'corrupt') p.required = true;
  } catch (error) {
    p = { required: true, source: 'invalid_manifest', reason: error.message };
    loaded = { ok: false, status: 'corrupt', detail: error.message };
  }
  const status = loaded.ok ? 'available' : loaded.status;
  const recovery_draft = status === 'available' ? null : recoveryDraft(ctx, d, loaded);
  return { status, required: p.required, policy_source: p.source, required_reason: p.reason,
    file: '_plan/process/' + d.task.task_id + '/' + plan.PLAN_FILE,
    reason: status === 'available' ? 'execution_plan_available' : 'execution_plan_' + status,
    detail: loaded.ok ? null : loaded.detail,
    dispatch_allowed: !(p.required && status !== 'available'),
    recovery_draft };
}
function validateDependencies(items) {
  const byId = new Map(items.map(item => [item.id, item]));
  const visiting = new Set(), done = new Set();
  function visit(id) {
    if (done.has(id)) return;
    if (visiting.has(id)) core.fail('清单依赖循环：' + id);
    visiting.add(id);
    for (const dep of byId.get(id).depends_on) {
      if (!byId.has(dep)) core.fail(`${id}.depends_on 引用不存在：${dep}`);
      visit(dep);
    }
    visiting.delete(id); done.add(id);
  }
  for (const item of items) visit(item.id);
}
const identityKeys = ['version', 'role', 'account'];
function deliveryManifest(ctx, d, loaded = loadPlanSafe(ctx, d)) {
  const relative = '_plan/process/' + d.task.task_id + '/' + DELIVERY_FILE;
  const res = readJsonSafe(ctx, relative, d.taskRoot);
  if (!res.ok && res.reason !== 'missing') core.fail(DELIVERY_FILE + ': ' + res.reason);
  if (!res.ok) return { ok: false, status: res.reason, detail: res.detail, items: [] };
  const value = res.value;
  core.keys(value, ['version', 'task_id', 'title', 'items'], DELIVERY_FILE);
  if (value.version !== 1 || value.task_id !== d.task.task_id) core.fail(DELIVERY_FILE + ' 版本或 task_id 无效');
  if (value.title !== undefined) boundedText(value.title, DELIVERY_FILE + '.title', 200);
  if (!Array.isArray(value.items) || value.items.length > 128 || !value.items.length) core.fail(DELIVERY_FILE + '.items 必须包含 1-128 项');
  const seen = new Set();
  const items = value.items.map(item => {
    core.keys(item, ['id', 'title', 'acceptance', 'required_evidence', 'unit_ids', 'depends_on', 'environment', 'kind', 'blocker'], 'delivery.items');
    const itemId = boundedText(item.id, 'delivery.items.id', 80);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(itemId)) core.fail('delivery.items.id 无效：' + itemId);
    if (seen.has(itemId)) core.fail('delivery.items.id 重复：' + itemId);
    seen.add(itemId);
    const acceptance = boundedList(item.acceptance ?? [], 'delivery.acceptance');
    const requiredEvidence = boundedList(item.required_evidence ?? [], 'delivery.required_evidence');
    const unitIds = boundedList(item.unit_ids ?? [], 'delivery.unit_ids');
    const dependsOn = boundedList(item.depends_on ?? [], 'delivery.depends_on');
    if (!acceptance.length || !unitIds.length) core.fail(itemId + ' 缺少验收断言或对应短单');
    if (item.kind !== undefined && !['business', 'process'].includes(item.kind)) core.fail(itemId + ' 类型无效');
    for (const file of requiredEvidence) core.relativePath(file);
    if (loaded.ok) for (const id of unitIds)
      if (!loaded.plan.units.some(unit => unit.id === id)) core.fail(`${itemId} 引用未知短单：${id}`);
    const env = item.environment ?? {};
    core.keys(env, ['version', 'role', 'account'], 'delivery.environment');
    for (const key of Object.keys(env)) boundedText(env[key], 'delivery.environment.' + key, 200);
    if (item.kind === 'business') for (const key of identityKeys)
      boundedText(env[key], itemId + '.environment.' + key, 200);
    return { id: itemId, title: boundedText(item.title ?? itemId, 'delivery.title', 400),
      acceptance, required_evidence: requiredEvidence, unit_ids: unitIds, depends_on: dependsOn,
      environment: env, kind: item.kind === 'business' ? 'business' : 'process',
      blocker: item.blocker ? boundedText(item.blocker, 'delivery.blocker') : null };
  });
  validateDependencies(items);
  return { ok: true, title: value.title ?? null, items };
}
function evidenceEvents(ctx, taskId) {
  let text;
  try { text = ctx.read.text(core.safe(ctx.root, '_plan/autopilot/' + taskId + '/' + EVENTS_FILE)); } catch (error) { return { entries: [], conflicts: [{ path: EVENTS_FILE, issue: error.message }] }; }
  if (text === null) return { entries: [], conflicts: [] };
  if (Buffer.byteLength(text) > MAX_FILE_BYTES) return { entries: [], conflicts: [{ path: EVENTS_FILE, issue: 'too_large' }] };
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (lines.length > MAX_EVENT_LINES) return { entries: [], conflicts: [{ path: EVENTS_FILE, issue: 'too_many_lines' }] };
  const entries = [], conflicts = [];
  for (let index = 0; index < lines.length; index++) {
    let entry;
    try { entry = JSON.parse(lines[index]); } catch { conflicts.push({ path: EVENTS_FILE, issue: `第 ${index + 1} 行 JSON 无效` }); continue; }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { conflicts.push({ path: EVENTS_FILE, issue: `第 ${index + 1} 行不是对象` }); continue; }
    try {
      core.keys(entry, ['at', 'item_id', 'assertion', 'kind', 'result', 'env', 'evidence_file', 'source_dispatch', 'note', 'fingerprint', 'unit_id', 'session_id'], EVENTS_FILE);
      if (!['passed', 'failed'].includes(entry.result) || !['process', 'business'].includes(entry.kind)) core.fail('事件类型或结果无效');
      core.keys(entry.env ?? {}, ['head', ...identityKeys], 'env');
      entries.push({ fingerprint: entry.fingerprint, unit_id: entry.unit_id, session_id: entry.session_id, at: boundedText(entry.at, 'at', 60), item_id: boundedText(entry.item_id, 'item_id', 80),
        assertion: boundedText(entry.assertion, 'assertion', 2000),
        kind: entry.kind === 'business' ? 'business' : 'process',
        result: entry.result === 'passed' || entry.result === 'failed' ? entry.result : null,
        env: entry.env && typeof entry.env === 'object' ? entry.env : {},
        evidence_file: entry.evidence_file ? boundedText(entry.evidence_file, 'evidence_file', 300) : null,
        source_dispatch: entry.source_dispatch ? boundedText(entry.source_dispatch, 'source_dispatch', 80) : null,
        note: entry.note ? boundedText(entry.note, 'note', 500) : null, line: index + 1 });
    } catch (error) { conflicts.push({ path: EVENTS_FILE, issue: `第 ${index + 1} 行：${error.message}` }); }
  }
  return { entries, conflicts };
}
function envMatches(entryEnv, requiredEnv, head) {
  for (const [key, expected] of Object.entries(requiredEnv || {})) {
    if (entryEnv?.[key] !== expected) return false;
  }
  if (entryEnv?.head && entryEnv.head !== head) return false;
  return true;
}
function defaultItems(ctx, d, loaded) {
  if (!loaded.ok) return [];
  return loaded.plan.units.map(item => ({ id: item.id, title: item.title,
    acceptance: item.unit.spec.done_when.map(s => s.trim()), required_evidence: [], unit_ids: [item.id],
    depends_on: item.depends_on, environment: {}, kind: 'process', blocker: null }));
}
function fingerprint(ctx, d, item, file) {
  const hash = createHash('sha256');
  if (item.kind === 'business') {
    const units = loadPlanSafe(ctx, d).plan.units;
    hash.update(JSON.stringify(item.unit_ids.map(id => [id, units.find(u => u.id === id)?.unit.sha256])));
  }
  for (const name of [...new Set([file, ...item.required_evidence].filter(Boolean))].sort()) {
    const abs = core.safe(d.taskRoot, '_plan/process/' + d.task.task_id + '/' + core.relativePath(name));
    if (!fs.statSync(abs).isFile() || !ctx.read.text(abs)?.trim()) core.fail('证据文件不存在或为空：' + name);
    const digest = createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
    hash.update(JSON.stringify([name, digest]));
  }
  return hash.digest('hex');
}
function matches(ctx, d, item, entry, bound) {
  if (!item.acceptance.includes(entry.assertion) || !envMatches(entry.env, item.environment, d.head)) return false;
  if (!bound || bound.task_id !== d.task.task_id || !item.unit_ids.includes(plan.unitId(bound) ?? bound.work_unit_id)) return false;
  if (entry.kind === 'business') {
    if (!entry.evidence_file || entry.env.head !== d.head || !entry.session_id || entry.session_id !== bound.session_id ||
        entry.unit_id !== plan.unitId(bound) || bound.task_id !== d.task.task_id ||
        (bound.outcome ? !['yield', 'complete'].includes(bound.outcome) || bound.head !== d.head || Date.parse(entry.at) > Date.parse(bound.at)
          : !bound.acknowledged_at || bound.phase !== 'running')) return false;
  }
  // Historical process events may not have a digest. Never grandfather business results.
  if (!entry.fingerprint) return entry.kind === 'process' && !item.required_evidence.length &&
    (!entry.evidence_file || !!fingerprint(ctx, d, item, entry.evidence_file));
  return entry.fingerprint === fingerprint(ctx, d, item, entry.evidence_file);
}
function delivery(ctx, d) {
  try { return computeDelivery(ctx, d); } catch (error) {
    return { source: 'unavailable', title: null, scope_unknown: true, denominator: null, counts: {},
      progress_percent: null, progress_text: '进度暂不可计算', updated_at: null, items: [], unverified_scope: [],
      conflicts: [{ path: DELIVERY_FILE, issue: error.message }] };
  }
}
function computeDelivery(ctx, d) {
  const loaded = loadPlanSafe(ctx, d);
  const manifest = deliveryManifest(ctx, d, loaded);
  const events = evidenceEvents(ctx, d.task.task_id);
  const pausedMap = new Map(pause(ctx, d.task.task_id).items.map(item => [item.item_id, item]));
  const receipts = plan.receipts(ctx, d);
  const dispatches = new Map(receipts.map(r => [r.dispatch_id, r]));
  if (d.window && !dispatches.has(d.window.dispatch_id)) dispatches.set(d.window.dispatch_id, d.window);
  const base = manifest.ok ? manifest.items : defaultItems(ctx, d, loaded);
  for (const id of pausedMap.keys()) if (!base.some(item => item.id === id))
    events.conflicts.push({ path: PAUSE_FILE, issue: '无法匹配暂停项：' + id });
  if (!manifest.ok && events.entries.some(e => e.kind === 'business' || !base.some(item => item.id === e.item_id)))
    events.conflicts.push({ path: DELIVERY_FILE, issue: '已记录证据与当前执行清单不匹配，需核实交付清单' });
  const scopeUnknown = !loaded.ok || events.conflicts.length > 0;
  const items = base.map(item => {
    const related = events.entries.filter(e => e.item_id === item.id);
    const valid = new Set(related.filter(entry => {
      try { return matches(ctx, d, item, entry, dispatches.get(entry.source_dispatch)); } catch { return false; }
    }));
    const applicable = related.filter(e => e.kind === item.kind);
    const latest = new Map(applicable.map(e => [e.assertion, e]));
    const validEvidence = [...latest.values()].filter(e => valid.has(e));
    const staleEvidence = applicable.filter(e => !valid.has(e));
    const failed = validEvidence.some(e => e.result === 'failed');
    const covered = new Set(validEvidence.filter(e => e.result === 'passed').map(e => e.assertion));
    const unverified = item.acceptance.filter(a => !covered.has(a));
    const paused = pausedMap.get(item.id);
    const receipt = receipts.filter(r => item.unit_ids.includes(r.unit_id ?? r.work_unit_id)).at(-1);
    const activeUnit = item.unit_ids.includes(plan.unitId(d.window));
    const stopped = d.stage?.state === 'failed' && receipt?.dispatch_id === d.stage.last_dispatch_id &&
      ['fail', 'interrupt'].includes(receipt?.outcome);
    let status, statusLabel;
    if (paused) { status = 'paused'; statusLabel = '已暂停'; }
    else if (failed || stopped || item.blocker) { status = 'blocked'; statusLabel = '未完成 · 受阻'; }
    else if (scopeUnknown || unverified.some(a => latest.has(a))) { status = 'review'; statusLabel = '未完成 · 待复核'; }
    else if (!unverified.length) { status = 'completed'; statusLabel = '已完成'; }
    else if (activeUnit || receipt?.outcome === 'yield' || related.length) { status = 'in_progress'; statusLabel = activeUnit ? '未完成 · 进行中' : '未完成 · 待接续'; }
    else { status = 'pending'; statusLabel = '待完成'; }
    const updatedAt = [related.at(-1)?.at, receipt?.at, paused?.at].filter(Boolean).sort().at(-1) ?? null;
    const evidenceRefs = validEvidence.filter(e => e.result === 'passed').map(entry => ({ assertion: entry.assertion, kind: entry.kind,
      evidence_file: entry.evidence_file, evidence_path: evidencePath(d, entry.evidence_file), env: entry.env, at: entry.at, source_dispatch: entry.source_dispatch }));
    const history = related.map(entry => ({ at: entry.at, result: entry.result, kind: entry.kind, assertion: entry.assertion,
      evidence_file: entry.evidence_file, matched_env: envMatches(entry.env, item.environment, d.head), valid: valid.has(entry) }));
    return { id: item.id, title: item.title, status, status_label: statusLabel, kind: item.kind,
      acceptance: item.acceptance, unit_ids: item.unit_ids, depends_on: item.depends_on,
      evidence: evidenceRefs, stale_evidence_count: staleEvidence.length, history,
      unverified_scope: unverified, business_unverified_scope: item.kind === 'business' ? unverified : [],
      blocker: paused ? paused.reason : item.blocker ?? (stopped ? '执行失败或中断，核实原回执后再恢复' : failed ? '存在未解除的失败证据' : null),
      paused_by: paused?.by ?? null, owner: activeUnit ? d.window.owner : receipt?.owner ?? null,
      updated_at: updatedAt, receipt_outcome: receipt?.outcome ?? null,
      business_verified: item.kind !== 'business' ? null : status === 'completed' };
  });
  if (!scopeUnknown) require('./portable.cjs').mergeConfirmed(ctx, d, items);
  const byId = new Map(items.map(item => [item.id, item]));
  function resolve(item) {
    if (item.waiting_for) return;
    for (const dep of item.depends_on) resolve(byId.get(dep));
    item.waiting_for = item.depends_on.filter(dep => byId.get(dep).status !== 'completed');
    if (item.waiting_for.length && item.status === 'completed') {
      item.status = 'review'; item.status_label = '未完成 · 等待依赖';
      if (item.kind === 'business') item.business_verified = false;
    }
  }
  items.forEach(resolve);
  const counts = { completed: 0, in_progress: 0, blocked: 0, review: 0, paused: 0, pending: 0 };
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1;
  const total = items.length;
  const progressPercent = scopeUnknown || !total ? null : Math.round(counts.completed * 100 / total);
  const updatedAt = items.map(item => item.updated_at).filter(Boolean).sort().at(-1) ?? null;
  return { source: manifest.ok ? 'delivery_items' : loaded.ok ? 'execution_plan' : 'unavailable',
    title: manifest.ok ? manifest.title : loaded.ok ? loaded.plan.title : null,
    scope_unknown: scopeUnknown, denominator: scopeUnknown ? null : total, counts,
    progress_percent: progressPercent,
    progress_text: scopeUnknown ? '进度暂不可计算' : `${counts.completed}/${total}`,
    updated_at: updatedAt, items,
    unverified_scope: items.flatMap(item => item.unverified_scope.map(assertion => ({ item_id: item.id, assertion }))),
    conflicts: [...(manifest.ok ? [] : manifest.status === 'missing' ? [] : [{ path: DELIVERY_FILE, issue: manifest.status, detail: manifest.detail }]), ...events.conflicts] };
}
function snapshotGuidance(ctx, d, decision) {
  if (!ctx.common || !['handoff_worktree_changed', 'handoff_head_changed'].includes(decision?.reason)) return null;
  const status = core.git(d.taskRoot, ['status', '--porcelain', '--untracked-files=all'], true) || '';
  const changed = status.split('\n').map(line => line.slice(3).trim()).filter(Boolean);
  const nonBusiness = [], business = [];
  for (const entry of changed) {
    const p = entry.includes(' -> ') ? entry.split(' -> ')[1] : entry;
    if (NON_BUSINESS_PREFIXES.some(prefix => p.startsWith(prefix)) || /(?:^|\/)[^\/]*\.md$/.test(p)) nonBusiness.push(p);
    else business.push(p);
  }
  return { reason: decision.reason, changed_paths: changed, non_business_paths: nonBusiness, business_paths: business,
    dispatch_allowed: false,
    options: [
      ...(nonBusiness.length ? ['显式执行 runner rebaseline --allow-paths ' + nonBusiness.join(',') + ' 并附非空证据与原因，仅接纳已列路径'] : []),
      ...(nonBusiness.length ? ['回退或移出上述非业务文档后重新判定'] : []),
      '保持原门禁，等待控制者核实全部变更'],
    note: '反馈与非业务文档影响快照时只显示具体路径与受控选项，不放宽交接校验' };
}
const REASON_GUIDANCE = {
  portable_confirmation_required: { blocker: '检查点来自其他环境，未确认执行权', action: '确认旧窗口停止，重新登记并预览 checkpoint --resume；确认不会恢复旧持权' },
  portable_checkpoint_invalid: { blocker: '检查点无效或损坏', action: '从可信版本恢复原文件并复核，不要重派' },
  delivery_dependency_pending: { blocker: '前置验收项尚未通过', action: '核实验收依赖并先完成前置项' },
  delivery_unit_required: { blocker: '短单未对应交付清单', action: '按交付清单指定对应短单' },
  delivery_incomplete: { blocker: '交付验收尚未全部通过', action: '补齐缺失证据并复核未完成断言' },
  execution_plan_missing: { blocker: '缺少权威执行清单，无法计算可信进度', action: '先确认只读恢复草案，再一次性受控补齐清单；不得显示可正常自动接续' },
  execution_plan_corrupt: { blocker: '执行清单损坏或校验失败，进度暂不可计算', action: '查看冲突定位并确认只读恢复草案，不直接改写旧回执' },
  handoff_worktree_changed: { blocker: '交接后工作区快照发生变化，不能自动接续', action: '查看具体变更路径并选择受控重基线或回退非业务文档' },
  handoff_head_changed: { blocker: '交接后提交身份变化，不能自动接续', action: '核实新提交内容与交接回执后重新判定' },
  work_unit_required: { blocker: '当前阶段缺少有界短工单', action: '先 prepare 下一工单，再开启新窗口' },
  window_active: { blocker: '已有活动执行窗口', action: '沿用原 owner/dispatch，不重复领取' },
  window_stalled: { blocker: '活动窗口心跳超时，仍占用槽位', action: '先核实原会话是否停止，不凭超时接管' },
  route_unverified: { blocker: '缺少真实模型请求头证据', action: '由 adapter/takeover 回传有效 route 证据，不继承旧窗口标记' },
  awaiting_human_acceptance: { blocker: '等待当前候选的真实人工确认', action: '由验收人确认后回写独立 human_acceptance 回执' },
  stage_requires_review: { blocker: '阶段失败或中断，等待处理根因', action: '核实证据与失败次数后使用 retry 恢复同一阶段' },
  stage_evidence_missing: { blocker: '阶段证据缺失或失效', action: '重新核实成果并补齐与当前身份匹配的证据' },
  p0_confirmation_pending: { blocker: '尚未核实本任务适用的执行授权', action: '按原指令或本次确认补充 user_confirmed 依据' },
  slots_full: { blocker: '执行槽位已满', action: '等待现有窗口释放，不新增并发写入者' },
};
function evidencePath(d, name) {
  try { return core.safe(d.taskRoot, '_plan/process/' + d.task.task_id + '/' + core.relativePath(name)); }
  catch { return null; }
}
function lastSuccess(ctx, d) {
  const receipts = safeReceipts(ctx, d).filter(receipt => ['yield', 'complete'].includes(receipt.outcome) && receipt.evidence);
  const last = receipts.at(-1) ?? null;
  if (last) return { at: last.at, unit_id: last.unit_id ?? last.work_unit_id ?? null, evidence: last.evidence, evidence_path: evidencePath(d, last.evidence),
    outcome: last.outcome, dispatch_id: last.dispatch_id, head: last.head ?? null };
  if (d.stage?.state === 'completed' && d.stage.evidence)
    return { at: d.stage.updated_at, unit_id: null, evidence: d.stage.evidence, evidence_path: evidencePath(d, d.stage.evidence), outcome: 'complete',
      dispatch_id: d.stage.last_dispatch_id ?? null, head: d.stage.completed_head ?? null };
  return null;
}
function blockers(ctx, d, decision, h, del) {
  const list = [];
  const add = (code, text, recovery, extra = {}) => list.push({ code, text, recovery, ...extra });
  if (h.status !== 'available' && h.required) {
    const guide = REASON_GUIDANCE[h.reason] ?? REASON_GUIDANCE.execution_plan_missing;
    add(h.reason, guide.blocker, guide.action, { health: h });
  } else if (h.status !== 'available') {
    add('progress_health_warning', '清单缺失或损坏；本任务未启用必需模式，保持兼容但不显示可信进度', '按需补齐清单或显式启用必需模式');
  }
  if (del.scope_unknown && h.status === 'available')
    add('delivery_scope_unknown', '验收项范围未知，进度暂不可计算', '确认 delivery-items.json 与 execution-plan.json 后重新判定');
  if (decision?.action === 'hold' && !['delivery_item_paused', 'delivery_item_blocked'].includes(decision.reason) &&
      !list.some(b => b.code === decision.reason)) {
    const guide = REASON_GUIDANCE[decision.reason];
    add(decision.reason, guide?.blocker ?? ('调度暂停：' + decision.reason), guide?.action ?? '按任务记录与判定原因恢复');
  }
  if (h.required && d.window?.request?.route && d.window.route_status !== 'route_verified')
    add('route_unverified', '模型请求头未验证，不继承旧窗口已验证标记', '由真实会话证据回传 effective-route');
  for (const item of del.items) {
    if (item.status === 'blocked' || item.status === 'paused')
      add('delivery_item_' + item.status, `验收项 ${item.id}：${item.blocker ?? '已暂停'}`,
        item.status === 'paused' ? '仅按明确恢复指令解除暂停' : '解除阻断后重新判定，不直接通过');
  }
  const guidance = snapshotGuidance(ctx, d, decision);
  if (guidance) add('snapshot_changed', guidance.note, guidance.options.join('；'), { guidance });
  return list;
}
function gate(ctx, d, unitId, phase) {
  const h = health(ctx, d);
  const portableReason = require('./portable.cjs').portableHold(ctx, d, unitId, phase);
  if (portableReason) return portableReason;
  if (h.status !== 'available' && h.required) return h.reason;
  const del = delivery(ctx, d);
  if (del.conflicts.length || (del.scope_unknown && h.required)) return 'delivery_scope_unknown';
  const explicit = del.source === 'delivery_items';
  if (phase === 'finish' && humanDecision(ctx, d.task.task_id).result === 'rejected') return 'human_decision_rejected';
  const finishing = phase === 'finish';
  const related = finishing ? del.items : del.items.filter(item => item.unit_ids.includes(unitId));
  if (!finishing && !related.length && (explicit || del.items.some(i => i.status === 'paused' || i.status === 'blocked'))) return 'delivery_unit_required';
  if (related.some(item => item.status === 'paused')) return 'delivery_item_paused';
  if (related.some(item => item.status === 'blocked')) return 'delivery_item_blocked';
  if (explicit && finishing && related.some(item => item.status !== 'completed')) return 'delivery_incomplete';
  if (explicit && related.some(item => item.waiting_for.length)) return 'delivery_dependency_pending';
  return null;
}
function nextAction(ctx, d, decision, h, del, blockList) {
  if (decision?.action === 'advance' || decision?.action === 'finish') {
    const ready = del.items.find(item => ['in_progress', 'pending', 'review'].includes(item.status) &&
      !item.waiting_for.length && item.unit_ids.includes(d.stage?.next_unit?.spec?.id));
    return { action: decision.action, text: decision.action === 'finish' ? '按判定结案' :
      `按判定推进 ${decision.next_stage ?? d.stage?.stage ?? ''}${ready ? '，优先处理 ' + ready.id : ''}`,
      owner: d.window?.owner ?? null, requires_user_action: false, dispatch_allowed: true };
  }
  const userBlocker = blockList.find(b => ['awaiting_human_acceptance', 'execution_plan_missing', 'execution_plan_corrupt', 'snapshot_changed'].includes(b.code));
  return { action: 'wait', text: blockList[0]?.recovery ?? '等待状态变化，不启动新写入窗口',
    owner: d.window?.owner ?? null, requires_user_action: !!userBlocker, dispatch_allowed: false,
    waiting_on: blockList.map(b => b.code) };
}
function sourceVersion(ctx, d, h, del, decision) {
  const material = { task_id: d.task.task_id, head: d.head, worktree_snapshot: d.worktreeSnapshot,
    stage: d.stage, window: d.window ? { dispatch_id: d.window.dispatch_id, owner: d.window.owner, phase: d.window.phase } : null,
    health: { status: h.status, required: h.required }, delivery: del, decision: decision ? { action: decision.action, reason: decision.reason } : null,
    receipts: safeReceipts(ctx, d).map(r => [r.dispatch_id, r.outcome, r.evidence, r.at]) };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}
function sourceAt(ctx, d) {
  const stamps = [d.window?.heartbeat_at, d.stage?.updated_at, ...safeReceipts(ctx, d).map(r => r.at),
    ...evidenceEvents(ctx, d.task.task_id).entries.map(e => e.at)].filter(v => typeof v === 'string');
  return stamps.sort().at(-1) ?? null;
}
function compose(ctx, d, decision) {
  const h = health(ctx, d);
  const del = delivery(ctx, d);
  if (h.status === 'corrupt') Object.assign(del, { scope_unknown: true, denominator: null, progress_percent: null, progress_text: '进度暂不可计算' });
  const blockList = blockers(ctx, d, decision, h, del);
  const next = nextAction(ctx, d, decision, h, del, blockList);
  const dispatchAllowed = next.dispatch_allowed;
  return { health: h, delivery: del, blockers: blockList, next_action: next,
    dispatch_allowed: dispatchAllowed, last_success_step: lastSuccess(ctx, d),
    snapshot_guidance: blockList.find(b => b.guidance)?.guidance ?? null,
    source_version: sourceVersion(ctx, d, h, del, decision),
    source_at: sourceAt(ctx, d) };
}
function buildView(ctx, d, decision) {
  const c = compose(ctx, d, decision);
  const items = c.delivery.items.map(item => ({
    id: item.id, title: item.title, status: item.status, status_label: item.status_label, kind: item.kind,
    acceptance: item.acceptance, evidence: item.evidence, unverified_scope: item.unverified_scope,
    business_unverified_scope: item.business_unverified_scope, business_verified: item.business_verified,
    blocker: item.blocker, next_step: item.status === 'paused' ? '仅按明确恢复指令解除暂停' :
      item.status === 'blocked' ? '解除阻断后重新判定' :
      item.waiting_for.length ? '等待依赖：' + item.waiting_for.join('、') :
      item.status === 'completed' ? '无' : item.status === 'review' ? '复核受影响断言' : '按依赖与清单顺序执行',
    waiting_for: item.waiting_for, owner: item.owner, updated_at: item.updated_at, depends_on: item.depends_on, history: item.history }));
  return { version: 1, task_id: d.task.task_id, generated_at: new Date().toISOString(),
    source_version: c.source_version, delivery_goal: c.delivery.title ?? c.health.file,
    summary: { denominator: c.delivery.denominator, progress_percent: c.delivery.progress_percent,
      progress_text: c.delivery.progress_text, status_counts: c.delivery.counts, updated_at: [c.delivery.updated_at, c.source_at].filter(Boolean).sort().at(-1) ?? null },
    health: c.health, next_action: c.next_action, user_actions: c.blockers.filter(b => c.next_action.requires_user_action),
    items, blockers: c.blockers, last_success_step: c.last_success_step,
    snapshot_guidance: c.snapshot_guidance, dispatch_allowed: c.dispatch_allowed,
    human_decision: c.health.status === 'corrupt' ? { result: 'pending', source: 'unavailable' } : humanDecision(ctx, d.task.task_id),
    technical_acceptance: d.stage?.acceptance ?? null,
    release_status: 'not_automated',
    source_at: c.source_at,
    window: d.window ? { owner: d.window.owner, heartbeat_at: d.window.heartbeat_at, steps: d.window.steps ?? 0, phase: d.window.phase } : null,
    entry_points: { brief: `runner.cjs brief --project <主目录> --id ${d.task.task_id}`,
      view: `runner.cjs view --project <主目录> --id ${d.task.task_id}`,
      progress: `runner.cjs progress --project <主目录> --id ${d.task.task_id}`,
      task_record: '_plan/process/' + d.task.task_id + '/' },
    evidence_availability: { local_runtime: !!(d.stage || d.window), timeline: '按 task-id 对齐；原树不可见时仍可查',
      cross_machine: '缺少本机运行态时无法查看本地缓存证据与活动窗口' } };
}
function markdown(view) {
  const lines = ['# 交付进度：' + view.delivery_goal, '',
    `已完成 ${view.summary.progress_text} · 更新于 ${view.summary.updated_at ?? '未知'}`, '',
    '**下一步：** ' + view.next_action.text + (view.next_action.requires_user_action ? '（需用户处理）' : '（用户当前无需操作）'), '',
    '| 交付项 | 状态 | 已有证据或阻断 | 下一步 / 负责人 |', '| --- | --- | --- | --- |'];
  for (const item of view.items) {
    const evidenceOrBlocker = item.blocker || item.evidence.map(e => e.assertion + (e.evidence_file ? '（' + e.evidence_file + '）' : '')).join('；') || '暂无匹配证据';
    lines.push(`| ${item.id} ${item.title} | ${item.status_label} | ${evidenceOrBlocker.replaceAll('|', '\\|')} | ${item.next_step ?? '仅供查阅'}${item.owner ? ' / ' + item.owner : ''} |`);
  }
  if (view.blockers.length) { lines.push('', '## 阻断与恢复'); for (const b of view.blockers) lines.push(`- ${b.text}：${b.recovery}`); }
  if (view.health.recovery_draft) {
    lines.push('', '## 只读恢复草案');
    lines.push('- 可确定：' + JSON.stringify(view.health.recovery_draft.determinable));
    lines.push('- 待核实：' + view.health.recovery_draft.to_verify.join('；'));
    lines.push('- 冲突：' + JSON.stringify(view.health.recovery_draft.conflicts));
  }
  lines.push('', `任务编号：${view.task_id} · 证据来源版本：${view.source_version?.slice(0, 16) ?? '归档'}`);
  return lines.join('\n').replaceAll('![', '!\\[').replace(/\]\s*\(/g, ']（') + '\n';
}
function writeView(runtime, ctx, d, decision, opts = {}) {
  return storeView(runtime, ctx, d.task.task_id, buildView(ctx, d, decision), opts);
}
function storeView(runtime, ctx, id, view, opts = {}) {
  const jsonPath = runtime.file(ctx, id, VIEW_FILE);
  const mdPath = runtime.file(ctx, id, VIEW_MD_FILE);
  let current = null;
  try { current = JSON.parse(fs.readFileSync(jsonPath, 'utf8')); } catch { current = null; }
  const seq = current?.view_seq ?? 0;
  if (opts.expected_revision !== undefined && Number(opts.expected_revision) !== seq)
    core.fail(`展示版本冲突：期望 revision=${opts.expected_revision}，当前=${seq}`);
  if (opts.min_source_at && view.source_at && opts.min_source_at > view.source_at)
    core.fail('拒绝用过期的证据版本覆盖较新展示');
  if (current?.source_at && view.source_at && view.source_at < current.source_at && view.source_version !== current.source_version)
    core.fail('拒绝用较早的事实源覆盖较新展示');
  // Cache only display fields, never raw identity/environment data or absolute evidence paths.
  const { publicText } = require('./project-progress.cjs');
  const payload = JSON.parse(JSON.stringify({ ...view, view_seq: seq + 1 }, (key, value) => {
    if (['env', 'evidence_path', 'note', 'detail'].includes(key)) return undefined;
    if (typeof value !== 'string') return value;
    return publicText(value) ?? '';
  }));
  core.verify(ctx);
  runtime.atomic(jsonPath, payload);
  const temp = mdPath + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, markdown(payload), { flag: 'wx' });
    fs.renameSync(temp, mdPath);
  } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
  return payload;
}
module.exports = { POLICY_FILE, PAUSE_FILE, DELIVERY_FILE, EVENTS_FILE, VIEW_FILE, VIEW_MD_FILE, HUMAN_DECISION_FILE,
  boundedText, pauseItemId, policy, pause, humanDecision, health, loadPlanSafe, recoveryDraft, deliveryManifest, evidenceEvents, delivery, blockers, nextAction, lastSuccess, snapshotGuidance,
  storeView, gate, fingerprint, envMatches, defaultItems, compose, buildView, markdown, writeView, REASON_GUIDANCE };
