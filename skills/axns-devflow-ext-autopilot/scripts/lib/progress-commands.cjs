'use strict';
const fs = require('node:fs');
const core = require('./core.cjs');
const runtime = require('./runtime.cjs');
const progress = require('./progress.cjs');
const plan = require('./plan.cjs');
const { isDeepStrictEqual } = require('node:util');

function setPolicy(project, opts) {
  core.id(opts.id);
  if (!opts.reason || !opts.reason.trim() || opts.reason.length > 400) core.fail('progress-policy 需要非空有界 --reason');
  const required = opts.required === undefined ? true : opts.required === 'true' ? true : opts.required === 'false' ? false : null;
  if (required === null) core.fail('--required 必须为 true 或 false');
  const by = opts.by ? runtime.text(opts.by, 'by') : 'controller';
  return runtime.locked(project, ctx => {
    runtime.task(ctx, opts.id);
    const payload = { task_id: opts.id, required, reason: opts.reason.trim(), required_by: by, required_at: new Date().toISOString() };
    runtime.atomic(runtime.file(ctx, opts.id, progress.POLICY_FILE), payload);
    core.verify(ctx);
    return { code: 0, result: { action: 'progress_policy', ...payload } };
  }, false);
}
function setPause(project, opts) {
  core.id(opts.id);
  const itemId = progress.pauseItemId(opts.item);
  const by = opts.by ? runtime.text(opts.by, 'by') : 'controller';
  return runtime.locked(project, ctx => {
    runtime.task(ctx, opts.id);
    // Read with a fresh observer: this command writes pause.json itself, so the lock's
    // observation verifier must not treat its own write as a concurrent change.
    const current = progress.pause({ ...ctx, read: core.observer() }, opts.id);
    const list = current.items.filter(item => item.item_id !== itemId);
    if (opts.resume) {
      if (list.length === current.items.length) core.fail('验收项未处于暂停状态：' + itemId);
      runtime.atomic(runtime.file(ctx, opts.id, progress.PAUSE_FILE), { task_id: opts.id, items: list });
      core.verify(ctx);
      return { code: 0, result: { action: 'progress_resumed', task_id: opts.id, item_id: itemId, by } };
    }
    if (!opts.reason || !opts.reason.trim() || opts.reason.length > 400) core.fail('暂停验收项需要非空有界 --reason');
    list.push({ item_id: itemId, reason: opts.reason.trim(), by, at: new Date().toISOString() });
    runtime.atomic(runtime.file(ctx, opts.id, progress.PAUSE_FILE), { task_id: opts.id, items: list });
    core.verify(ctx);
    return { code: 0, result: { action: 'progress_paused', task_id: opts.id, item_id: itemId, reason: opts.reason.trim(), by } };
  }, false);
}
function validDispatch(ctx, d, owner, dispatchId) {
  if (!/^[a-f0-9]{64}$/.test(dispatchId || '')) core.fail('dispatch 必须为完整 dispatch_id');
  const receipt = runtime.read(runtime.receiptFile(ctx, d.task.task_id, dispatchId));
  if (receipt) {
    if (receipt.dispatch_id !== dispatchId || receipt.owner !== owner || receipt.task_id !== d.task.task_id) core.fail('证据引用与回执 owner 或任务不一致');
    return receipt;
  }
  if (!d.window || d.window.owner !== owner || d.window.dispatch_id !== dispatchId)
    core.fail('证据必须绑定本任务当前窗口或已有回执的 owner/dispatch');
  return d.window;
}
function recordEvidence(project, opts) {
  core.id(opts.id);
  runtime.text(opts.owner, 'owner');
  const itemId = progress.pauseItemId(opts.item);
  const assertion = opts.assertion;
  if (typeof assertion !== 'string' || !assertion.trim() || assertion.length > 2000 || /[\r\n\0]/.test(assertion))
    core.fail('--assertion 必须为有界单行文本');
  if (!['business', 'process'].includes(opts.kind)) core.fail('--kind 必须为 business 或 process');
  if (!['passed', 'failed'].includes(opts.result)) core.fail('--result 必须为 passed 或 failed');
  let env = { head: null };
  if (opts.env) {
    try { env = JSON.parse(opts.env); } catch { core.fail('--env 需要 JSON 字符串'); }
    core.keys(env, ['head', 'version', 'role', 'account'], '--env');
    for (const key of Object.keys(env)) if (env[key] !== null && typeof env[key] !== 'string') core.fail('--env.' + key + ' 必须为字符串或 null');
    if (!env.head) env.head = null;
  }
  return runtime.locked(project, ctx => {
    const d = runtime.task(ctx, opts.id);
    const bound = validDispatch(ctx, d, opts.owner, opts.dispatch);
    const loaded = progress.loadPlanSafe(ctx, d);
    if (!loaded.ok) core.fail('执行清单缺失或损坏，无法确认短单身份');
    const manifest = progress.deliveryManifest(ctx, d, loaded);
    const items = manifest.ok ? manifest.items : progress.defaultItems(ctx, d, loaded);
    const item = items.find(value => value.id === itemId);
    const unitId = plan.unitId(bound) ?? bound.work_unit_id;
    if (!item?.unit_ids.includes(unitId)) core.fail('验收项与派发短单不符：' + itemId);
    if (!item.acceptance.includes(assertion.trim())) core.fail('断言不在该验收项内');
    const business = opts.kind === 'business';
    if (business && (item.kind !== 'business' || bound !== d.window || bound.phase !== 'running' ||
        d.stage?.state !== 'running' || !bound.acknowledged_at || !bound.session_id ||
        bound.request?.work_unit?.spec?.id !== unitId || bound.request.work_unit.sha256 !== loaded.plan.units.find(u => u.id === unitId)?.unit.sha256))
      core.fail('业务证据必须来自当前已接管的对应短单窗口');
    if (business) {
      runtime.readyTask(d);
      if (ctx.now - Date.parse(bound.heartbeat_at) >= ctx.cfg.stage_cap_minutes * 60000) core.fail('window_stalled');
      if (progress.policy(ctx, opts.id).required && bound.request.route &&
          !require('./launch-policy.cjs').routeMatches(bound.request.route, bound.effective_route)) core.fail('route_unverified');
    }
    if (business) runtime.assertWork(ctx, d, bound, bound.effective_route, true);
    if (business && !opts['evidence-file']) core.fail('业务证据必须指定 --evidence-file');
    if (env.head !== null && env.head !== d.head) core.fail('证据提交与当前版本不符');
    env.head = d.head;
    if (!progress.envMatches(env, item.environment, d.head)) core.fail('证据版本、角色或账号不符');
    if (bound.outcome && (bound.head !== d.head || !['yield', 'complete'].includes(bound.outcome)))
      core.fail('回执已失效或未成功交接');
    const reason = progress.gate(ctx, d, unitId, 'work');
    if (business && reason === 'delivery_item_blocked') {
      const current = progress.delivery(ctx, d).items.find(v => v.id === itemId);
      if (current?.status !== 'blocked' || current.waiting_for.length) core.fail(reason);
    }
    if (reason && reason !== 'delivery_item_blocked') core.fail(reason);
    if (item.blocker) core.fail('验收项存在未解除的阻断');
    const evidenceFile = opts['evidence-file'] ? core.relativePath(opts['evidence-file']) : null;
    const fingerprint = progress.fingerprint(ctx, d, business || item.kind === opts.kind ? item : { required_evidence: [] }, evidenceFile);
    const entry = { at: new Date().toISOString(), item_id: itemId, assertion: assertion.trim(), kind: opts.kind,
      result: opts.result, env, evidence_file: evidenceFile, source_dispatch: opts.dispatch,
      fingerprint, unit_id: unitId, session_id: bound.session_id ?? null,
      ...(opts.note ? { note: progress.boundedText(opts.note, 'note', 500) } : {}) };
    const file = runtime.file(ctx, opts.id, progress.EVENTS_FILE);
    const original = ctx.read.text(file) ?? '';
    const rows = original.split(/\r?\n/).filter(Boolean);
    const previous = rows.map(row => JSON.parse(row)).reverse().find(old =>
      old.item_id === itemId && old.assertion === entry.assertion && old.kind === entry.kind);
    const duplicate = !!previous && previous.result === entry.result && previous.evidence_file === evidenceFile &&
      previous.source_dispatch === opts.dispatch && previous.fingerprint === fingerprint && isDeepStrictEqual(previous.env, env);
    core.verify(ctx);
    if (!duplicate) {
      const addition = (original && !original.endsWith('\n') ? '\n' : '') + JSON.stringify(entry) + '\n';
      if (rows.length >= 1000 || Buffer.byteLength(original + addition) > 256 * 1024) core.fail('证据事件已达上限');
      fs.appendFileSync(file, addition);
    }
    return { code: 0, result: { action: 'evidence_recorded', task_id: opts.id, duplicate, entry,
      bound: { owner: bound.owner ?? null, dispatch_id: opts.dispatch, outcome: bound.outcome ?? null } } };
  }, false);
}
function generateView(project, opts) {
  if (opts.out !== undefined) core.fail('不支持 --out；视图仅写入固定缓存位置');
  core.id(opts.id);
  return runtime.locked(project, ctx => {
    const d = runtime.task(ctx, opts.id);
    const decision = core.evaluate(ctx).result.decisions.find(v => v.task_id === opts.id) ??
      { action: 'hold', reason: 'task_not_decidable' };
    const payload = progress.writeView(runtime, ctx, d, decision, {
      expected_revision: opts['expected-revision'], min_source_at: opts['min-source-at'] });
    const md = progress.markdown(payload);

    core.verify(ctx);
    return { code: 0, result: { action: 'progress_view', view: payload, ...(opts.format === 'markdown' ? { markdown: md } : {}) } };
  }, false);
}
function setHumanDecision(project, opts) {
  core.id(opts.id);
  if (!['pending', 'approved', 'rejected', 'closed'].includes(opts.result))
    core.fail('--result 必须为 pending、approved、rejected 或 closed');
  const by = runtime.text(opts.by, 'by');
  if (!opts.reason || !opts.reason.trim() || opts.reason.length > 400) core.fail('human-decision 需要非空有界 --reason');
  return runtime.locked(project, ctx => {
    runtime.task(ctx, opts.id);
    const payload = { task_id: opts.id, result: opts.result, by, reason: opts.reason.trim(),
      at: new Date().toISOString(), ...(opts.item ? { item_id: progress.pauseItemId(opts.item) } : {}) };
    runtime.atomic(runtime.file(ctx, opts.id, progress.HUMAN_DECISION_FILE), payload);
    core.verify(ctx);
    return { code: 0, result: { action: 'human_decision', ...payload } };
  }, false);
}
module.exports = { setPolicy, setPause, recordEvidence, generateView, setHumanDecision };
