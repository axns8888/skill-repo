'use strict';
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const core = require('./core.cjs');
const runtime = require('./runtime.cjs');
const plan = require('./plan.cjs');
const progress = require('./progress.cjs');

const BACKUP = 'progress-recovery.json';
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const record = (d, name) => core.safe(d.taskRoot, `_plan/process/${d.task.task_id}/${core.relativePath(name)}`);

function authorityConflict(d) {
  if (d.window || d.stage?.state === 'running') return 'window_active';
  if (d.cleanup_resume || d.task.status !== 'claimed' || !d.task.holds_claims || d.deps.length || d.wait_exceeded) return 'claims_unavailable';
  return null;
}

function inspectPlan(ctx, d) {
  const loaded = progress.loadPlanSafe(ctx, d);
  const { determinable, to_verify, conflicts } = progress.recoveryDraft(ctx, d, loaded);
  const health = progress.health(ctx, d);
  const detail = loaded.detail || health.detail || '';
  if (/循环/.test(detail)) conflicts.push({ issue: 'dependency_cycle', detail });
  if (/depends_on 引用不存在/.test(detail)) conflicts.push({ issue: 'missing_dependency', detail });
  if (/id 重复/.test(detail)) conflicts.push({ issue: 'duplicate_id', detail });
  const authority = authorityConflict(d);
  if (authority) conflicts.push({ issue: authority, owner: d.window?.owner ?? d.stage?.owner ?? null });
  const delivery = progress.delivery(ctx, d);
  conflicts.push(...delivery.conflicts);
  if (loaded.ok && health.status !== 'available') conflicts.push({ issue: health.reason, detail });
  const missing = [];
  function checkEvidence(id, name) {
    try { if (name && ctx.read.text(record(d, name))?.trim()) return; } catch { /* 不跟随不安全路径 */ }
    missing.push({ issue: 'missing_evidence', id, path: name ?? null });
  }
  let receipts = [];
  try { receipts = plan.receipts(ctx, d); }
  catch (error) { conflicts.push({ issue: 'invalid_receipts', detail: error.message }); }
  for (const r of receipts) {
    const id = r.unit_id ?? r.work_unit_id ?? null;
    if (r.task_id !== d.task.task_id || (id && loaded.ok && !loaded.plan.units.some(u => u.id === id)))
      conflicts.push({ issue: 'receipt_mismatch', id, dispatch_id: r.dispatch_id });
    if (['yield', 'complete'].includes(r.outcome)) checkEvidence(id, r.evidence);
  }
  if (d.stage?.next_unit && loaded.ok) {
    const next = d.stage.next_unit;
    if (!loaded.plan.units.some(u => u.id === next.spec.id && u.unit.sha256 === next.sha256 && u.file === next.file))
      conflicts.push({ issue: 'next_unit_mismatch', id: next.spec.id });
  }
  try {
    for (const item of progress.deliveryManifest(ctx, d, loaded).items)
      for (const file of item.required_evidence) checkEvidence(item.id, file);
  } catch { /* delivery 已报告清单错误 */ }
  for (const item of delivery.items) {
    if (item.stale_evidence_count) conflicts.push({ issue: 'stale_evidence', id: item.id, count: item.stale_evidence_count });
  }
  if (missing.length) to_verify.push('补充缺失或为空的证据；恢复清单不代表验收通过');
  return { health: health.status, determinable, to_verify, conflicts, missing_evidence: missing,
    unverified_scope: delivery.unverified_scope, dispatch_allowed: false };
}

function doctor(project, opts) {
  const ctx = core.context(project);
  if (!ctx.enabled) core.fail('autopilot 未启用');
  const result = { action: 'progress_doctor', task_id: opts.id, ...inspectPlan(ctx, runtime.task(ctx, opts.id)) };
  core.verify(ctx);
  return { code: 0, result };
}

// 使用与正常调度相同的读取和校验链，只在内存中替换目标清单。
function previewCandidate(ctx, d, candidate, target) {
  const source = record(d, candidate);
  if (source.toLowerCase() === target.toLowerCase()) core.fail('候选文件不能是执行清单本身');
  const text = ctx.read.text(source);
  if (!text || Buffer.byteLength(text) > 256 * 1024) core.fail('候选文件缺失、为空或过大');
  const overlay = { ...ctx, read: { ...ctx.read,
    text: file => file === target ? text : ctx.read.text(file),
    json: file => ctx.read.json(file === target ? source : file) } };
  const loaded = progress.loadPlanSafe(overlay, d);
  if (!loaded.ok) core.fail('候选清单无效：' + (loaded.detail || loaded.reason));
  const report = inspectPlan(overlay, d);
  const blockers = report.conflicts.filter(c => c.issue !== 'stale_evidence');
  if (blockers.length) core.fail('候选清单冲突：' + (blockers[0].detail || blockers[0].issue));
  return { text, sha256: loaded.plan.sha256, units: loaded.plan.units.map(u => ({ id: u.id, file: u.file, depends_on: u.depends_on })),
    missing_evidence: report.missing_evidence, unverified_scope: report.unverified_scope };
}

function runtimeRevision(ctx, d) {
  const files = [progress.EVENTS_FILE, progress.PAUSE_FILE, progress.HUMAN_DECISION_FILE, progress.POLICY_FILE];
  return digest([d.task, d.head, d.stage, d.window, plan.receipts(ctx, d),
    ...files.map(name => ctx.read.text(runtime.file(ctx, d.task.task_id, name)))]);
}

function replace(target, bytes) {
  if (bytes === null) { fs.unlinkSync(target); return; }
  const temp = `${target}.${randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes, { flag: 'wx' });
  try { fs.renameSync(temp, target); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}

function run(ctx, opts, mode) {
  if (!ctx.enabled) core.fail('autopilot 未启用');
  const d = runtime.task(ctx, opts.id);
  const target = record(d, plan.PLAN_FILE);
  const backupFile = runtime.file(ctx, opts.id, BACKUP);
  const previous = ctx.read.json(backupFile);
  if (previous) {
    const { checksum, ...payload } = previous;
    if (previous.task_id !== opts.id || checksum !== digest(payload)) core.fail('恢复备份校验失败，保留现场');
  }
  const original = ctx.read.text(target) === null ? null : fs.readFileSync(target).toString('base64');
  const state = runtimeRevision(ctx, d);
  const result = { action: 'progress_recover', mode, task_id: opts.id, dispatch_allowed: false,
    guidance: '仅恢复执行清单，不改回执、阶段或快照。请重新判定交接与证据。' };
  if (mode !== 'preview') {
    if (authorityConflict(d)) core.fail('窗口仍持权或任务不可写：' + authorityConflict(d));
    runtime.preflight(ctx, d);
  }
  if (mode === 'rollback') {
    if (!previous || previous.consumed || previous.task_id !== opts.id) core.fail('无可用备份或已回滚');
    if (opts.revision !== digest(previous) || previous.after !== digest(original) || previous.state !== state)
      core.fail('恢复版本或现场已改变，拒绝回滚');
    core.verify(ctx);
    replace(target, previous.before === null ? null : Buffer.from(previous.before, 'base64'));
    const { checksum, ...payload } = previous;
    payload.consumed = true;
    runtime.atomic(backupFile, { ...payload, checksum: digest(payload) });
    return { code: 0, result: { ...result, action: 'progress_rolled_back', rolled_back: true } };
  }
  const report = inspectPlan(ctx, d);
  const candidate = opts.candidate === undefined ? null : previewCandidate(ctx, d, opts.candidate, target);
  const revision = digest([state, d.worktreeSnapshot, original, previous, opts.candidate, candidate]);
  core.verify(ctx);
  if (mode === 'preview') {
    const applicable = candidate !== null && report.health !== 'available';
    return { code: 0, result: { ...result, ...report, revision, applicable, candidate: opts.candidate ?? null,
      proposed_units: candidate?.units ?? [], candidate_missing_evidence: candidate?.missing_evidence ?? [],
      rollback_revision: previous && !previous.consumed && previous.after === digest(original) && previous.state === state ? digest(previous) : null } };
  }
  if (revision !== opts.revision) core.fail('预览版本已改变，请重新预览');
  if (!candidate || report.health === 'available') core.fail('需要候选文件且仅允许恢复缺失或损坏的清单');
  const bytes = Buffer.from(candidate.text);
  const backup = { task_id: opts.id, transaction: randomUUID(), state, before: original, after: digest(bytes.toString('base64')) };
  backup.checksum = digest(backup);
  runtime.atomic(backupFile, backup);
  replace(target, bytes);
  return { code: 0, result: { ...result, action: 'progress_recovered', applied: true, revision: digest(backup), backup: BACKUP } };
}

function recover(project, opts) {
  const modes = ['preview', 'apply', 'rollback'].filter(key => opts[key] === true);
  if (modes.length > 1) core.fail('预览、应用和回滚互斥');
  const mode = modes[0] ?? 'preview';
  if (mode === 'preview') return run(core.context(project), opts, mode);
  if (opts.confirm !== true || !/^[a-f0-9]{64}$/.test(opts.revision ?? '')) core.fail('需要 --confirm 和有效的 --revision');
  if (mode === 'rollback' && opts.candidate !== undefined) core.fail('回滚不能指定候选文件');
  return runtime.locked(project, ctx => run(ctx, opts, mode), false);
}

module.exports = { doctor, recover };
