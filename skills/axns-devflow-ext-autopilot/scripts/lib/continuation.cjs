"use strict";
const path = require('node:path');
const core = require('./core.cjs');
const r = require('./runtime.cjs');
const units = require('./units.cjs');
const plan = require('./plan.cjs');
const contract = require('./contract.cjs');
function finishYield(ctx, d, window, receipt) {
  r.atomic(r.file(ctx, d.task.task_id, 'stage.json'), { task_id: d.task.task_id, stage: window.stage, state: 'ready', owner: window.owner,
    updated_at: receipt.at, attempts: d.stage.attempts ?? 0, last_dispatch_id: window.dispatch_id, last_session_id: receipt.session_id,
    evidence: receipt.evidence, next_unit: receipt.next_unit, next_unit_stage: window.stage });
  require('node:fs').unlinkSync(r.file(ctx, d.task.task_id, 'window.json'));
}
function brief(project, opts) {
  core.id(opts.id);
  const ctx = core.context(project), assessment = core.evaluate(ctx), d = r.task(ctx, opts.id);
  const window = d.window;
  const receipt = window ? ctx.read.json(r.receiptFile(ctx, opts.id, window.dispatch_id))
    : (d.stage?.last_dispatch_id ? ctx.read.json(r.receiptFile(ctx, opts.id, d.stage.last_dispatch_id)) : null);
  // prepare 可以在让渡后另选可办项。回执保留让渡时的原建议，不得覆盖后来已就绪的短单。
  // 有活动窗口或处于半写恢复时仍沿用原协议，不由展示层猜测交权。
  const prepared = !window && d.stage?.state === 'ready' ? d.stage.next_unit : null;
  const unit = prepared ?? (receipt?.outcome === 'yield' ? receipt.next_unit : window?.request.work_unit ?? d.stage?.next_unit);
  const result = { action: 'resume_brief', task_id: opts.id, cwd: d.taskRoot, head: d.head,
    runner: path.resolve(__dirname, '../runner.cjs'),
    stage: d.stage?.stage ?? null, state: d.stage?.state ?? null,
    decision: assessment.result.decisions.find(value => value.task_id === opts.id),
    execution_plan: require('./progress.cjs').loadPlanSafe(ctx, d).ok ? plan.summary(ctx, d) : null,
    last_success_step: require('./progress.cjs').lastSuccess(ctx, d),
    progress: (() => {
      const decision = assessment.result.decisions.find(value => value.task_id === opts.id);
      const composed = require('./progress.cjs').compose(ctx, d, decision);
      return { health: composed.health.status, health_required: composed.health.required,
        progress_text: composed.delivery.progress_text, progress_percent: composed.delivery.progress_percent,
        status_counts: composed.delivery.counts, next_action: composed.next_action,
        blockers: composed.blockers.map(b => ({ code: b.code, text: b.text, recovery: b.recovery })),
        last_success_step: composed.last_success_step, dispatch_allowed: composed.dispatch_allowed,
        unverified_scope: composed.delivery.unverified_scope,
        snapshot_guidance: composed.snapshot_guidance,
        recovery_draft: composed.health.recovery_draft };
    })(),
    work_unit: unit ? { file: unit.file, sha256: unit.sha256, id: unit.spec.id, goal: unit.spec.goal, budget: unit.spec.budget } : null,
    effective_route: window?.effective_route ?? window?.request?.effective_route ?? receipt?.effective_route ?? null,
    route_status: window?.route_status ?? window?.request?.route_status ?? receipt?.route_status ?? (window?.request?.route ? 'route_declared' : 'route_unverified'),
    route_source: window?.request?.route_source ?? receipt?.route_source ?? 'config_declared',
    route_evidence: window?.route_evidence ?? window?.request?.route_evidence ?? receipt?.route_evidence ?? null,
    runner_contract: window?.request?.runner_contract ?? contract.identity(),
    rebaseline: d.stage?.rebase_at ? { from_snapshot: d.stage.rebase_from_snapshot, to_snapshot: d.stage.rebase_to_snapshot,
      evidence: d.stage.rebase_evidence, by: d.stage.rebase_by, reason: d.stage.rebase_reason, at: d.stage.rebase_at } : null,
    window: window ? { owner: window.owner, dispatch_id: window.dispatch_id, session_id: window.session_id ?? null,
      phase: window.phase, takeover_confirmed: !!window.acknowledged_at,
      result_recorded: !!receipt } : null,
    receipt: receipt ? { file: r.receiptFile(ctx, opts.id, window?.dispatch_id ?? d.stage?.last_dispatch_id), outcome: receipt.outcome,
      evidence: receipt.evidence ?? null, next_unit: receipt.next_unit?.file ?? null } : null,
    evidence: receipt?.evidence ?? d.stage?.evidence ?? null };
  result.prompt = [
    '接续原任务，沿用原授权、task-id、阶段和工作区；不加载旧对话全文，不重新登记。',
    '主目录：' + ctx.root, '任务目录：' + d.taskRoot, '任务记录：_plan/process/' + opts.id + '/',
    '先读取 AGENTS.md 和原唯一计划的当前状态，按需读取本摘要引用的工单及证据。',
    '活动窗口存在时保留原 owner/dispatch；先查询原执行者，不能因上下文溢出或心跳过期认定停止。',
    '若已核实原会话停止，保存非空恢复证据和下一短工单，用 runner resume-yield --confirmed-stopped 完成交接，再由全新会话领取。',
    '只有判定允许派发时才可领取；暂停、未知写入结果或缺少路由证据先核查，不得重发或越权恢复。',
    '若 yield 后工作区新增授权成果导致 handoff_worktree_changed，用 runner rebaseline 提供非空证据与原因重基线；旧回执保留，禁止手工改 stage。',
    '本轮只推进一个短目标，源码/日志按需分块；结果落盘并只回传摘要，结束本轮。',
    '先查看 progress 字段与 runner.cjs view --id 的只读进度页，认出已完成、受阻、可办与依赖；不重复向用户索要已记录的非敏感事实。',
  ].join('\n');
  // Keep the recovery entry usable even for many leaves or a long receipt history.
  const tooLarge = () => Buffer.byteLength(JSON.stringify(result, null, 2) + '\n') > 12288;
  if (tooLarge()) {
    const { progress, recovery_draft, progress_health, snapshot_guidance, ...decision } = result.decision;
    result.decision = decision;
    result.progress.detail_command = 'progress --id ' + opts.id;
    result.progress.unverified_scope = result.progress.unverified_scope.slice(0, 2);
    result.progress.blockers = result.progress.blockers.slice(0, 3);
    if (result.progress.recovery_draft) result.progress.recovery_draft = { command: 'recovery-draft --id ' + opts.id };
    if (tooLarge()) {
      delete result.progress.snapshot_guidance;
      delete result.progress.unverified_scope;
      result.progress.blockers = result.progress.blockers.map(({code}) => ({code}));
      result.progress.next_action.waiting_on = result.progress.next_action.waiting_on?.slice(0, 4);
      result.progress.next_action.text = result.progress.next_action.text.slice(0, 200);
    }
  }
  if (Buffer.byteLength(JSON.stringify(result, null, 2) + '\n') > 12288) core.fail('接续摘要超过 12 KiB；缩小工单目标或身份字段');
  core.verify(ctx);
  return { code: 0, result };
}
function prepare(project, opts) {
  core.id(opts.id); r.text(opts.owner, 'owner');
  if (!opts.unit) core.fail('prepare 必须指定 --unit');
  return r.locked(project, ctx => {
    const d = r.task(ctx, opts.id); r.readyTask(d);
    if (d.window) core.fail('活动窗口存在；先由旧执行者完成或 yield');
    const assessment = core.evaluate(ctx);
    const next = assessment.result.decisions.find(v => v.task_id === opts.id &&
      (v.action === 'advance' || v.reason === 'work_unit_required' || v.unit_gate && v.next_stage));
    if (!next) core.fail('当前阶段不可派发；prepare 不跳过失败、证据或验收门禁');
    const unit = units.load(ctx, d, opts.unit); plan.assertListed(ctx, d, unit); plan.assertReady(ctx, d, unit);
    const blocked = require('./progress.cjs').gate(ctx, d, unit.spec.id, 'advance');
    if (blocked) core.fail(blocked);
    core.verify(ctx);
    r.atomic(r.file(ctx, opts.id, 'stage.json'), { ...d.stage, next_unit: unit, next_unit_stage: next.next_stage });
    return { code: 0, result: { action: 'unit_prepared', task_id: opts.id, stage: next.next_stage, work_unit: unit } };
  });
}
function takeover(project, opts) {
  r.text(opts['session-id'], 'session-id'); r.text(opts.cwd, 'cwd');
  return r.locked(project, ctx => {
    const d = r.task(ctx, opts.id), w = r.matching(d, opts.owner, opts.dispatch);
    contract.assertCompatible(w.request.runner_contract, opts.contract, 'takeover');
    r.readyTask(d);
    if (path.resolve(opts.cwd) !== d.taskRoot || w.request.cwd !== d.taskRoot || w.request.head !== d.head) core.fail('接管 cwd 或 HEAD 与原工单不一致');
    if (r.read(r.receiptFile(ctx, opts.id, opts.dispatch))) core.fail('已有结果回执，不得再次接管');
    if (w.request.previous_session_id === opts['session-id']) core.fail('短工单接续必须使用新的平台会话');
    if (w.request.work_unit) {
      const receipts = r.file(ctx, opts.id, 'receipts');
      for (const name of require('node:fs').existsSync(receipts) ? require('node:fs').readdirSync(receipts) : []) {
        if (!/^[a-f0-9]{64}\.json$/.test(name)) core.fail('无效回执文件');
        const old = ctx.read.json(core.safe(receipts, name));
        if (old.session_id === opts['session-id']) core.fail('短工单不得复用本任务历史会话');
      }
    }
    if (w.request.work_unit && !w.acknowledged_at && w.request.worktree_snapshot !== d.worktreeSnapshot)
      core.fail('接管前工作区已变化；先核实旧执行者与实际改动');
    if (w.request.previous_dispatch_id) {
      const previous = r.read(r.receiptFile(ctx, opts.id, w.request.previous_dispatch_id));
      if (!previous || !['yield', 'complete'].includes(previous.outcome) || previous.owner !== w.request.previous_owner)
        core.fail('缺少匹配的旧会话交接回执，不能确认新会话接管');
    }
    if (w.session_id && w.session_id !== opts['session-id']) core.fail('session-id 与平台启动/接管回执不一致');
    let actual = w.effective_route;
    if (opts['effective-route']) {
      try { actual = JSON.parse(opts['effective-route']); } catch { core.fail('effective-route 需要 JSON 字符串'); }
    }
    r.assertWork(ctx, d, w, actual);
    if (w.acknowledged_at) {
      core.verify(ctx); return { code: 0, result: { action: 'takeover', duplicate: true, dispatch_id: opts.dispatch,
        ...(w.request.work_unit ? { budget: units.progress(w, Date.now()), work_permitted: !units.progress(w, Date.now()).rotation_required } : {}) } };
    }
    if (d.stage?.stage !== w.stage || w.phase === 'running' && d.stage.state !== 'running' ||
        w.phase === 'reserved' && JSON.stringify(d.stage) !== JSON.stringify(w.initial_stage)) core.fail('接管期间阶段发生变化');
    core.verify(ctx);
    const now = new Date().toISOString();
    const remaining = opts['remaining-tokens'] === undefined ? null : units.integer(Number(opts['remaining-tokens']), 'remaining-tokens');
    const updated = { ...w, phase: 'running', session_id: opts['session-id'], acknowledged_at: now,
      heartbeat_at: now, steps: 0, remaining_tokens: remaining };
    if (w.request.work_unit) updated.rotation_reasons = units.progress(updated, Date.now()).reasons;
    if (opts['effective-route']) {
      if (!require('./launch-policy.cjs').routeMatches(w.request.route, actual)) core.fail('平台实际请求头与派发路由不匹配');
      updated.effective_route = actual; updated.route_status = 'route_verified';
      updated.route_evidence = contract.routeEvidence(actual, 'platform_session_header');
    }
    r.atomic(r.file(ctx, opts.id, 'stage.json'), { task_id: opts.id, stage: w.stage, state: 'running', owner: opts.owner,
      updated_at: now, attempts: w.initial_stage.stage === w.stage ? w.initial_stage.attempts ?? 0 : 0, ...r.unitState(w.request), ...r.rebaseState(d.stage) });
    r.atomic(r.file(ctx, opts.id, 'window.json'), updated);
    return { code: 0, result: { action: 'takeover', dispatch_id: opts.dispatch, session_id: opts['session-id'],
      ...(w.request.work_unit ? { budget: units.progress(updated, Date.now()), work_permitted: !units.progress(updated, Date.now()).rotation_required } : {}) } };
  }, false);
}
function yieldUnit(project, opts) {
  return r.locked(project, ctx => {
    const d = r.task(ctx, opts.id);
    const prior = r.read(r.receiptFile(ctx, opts.id, opts.dispatch));
    if (prior) {
      if (prior.outcome !== 'yield' || prior.owner !== opts.owner || prior.evidence !== opts.evidence || prior.next_unit.file !== opts['next-unit']) core.fail('yield 与已有回执不一致');
      if (d.window?.dispatch_id === opts.dispatch) {
        if (!opts['confirmed-stopped']) core.fail('yield 中断，核实原会话停止后使用 resume-yield；不重复派发');
        const window = r.matching(d, opts.owner, opts.dispatch); r.readyTask(d); units.validate(prior.next_unit);
        if (prior.task_id !== opts.id || prior.dispatch_id !== opts.dispatch || prior.stage !== window.stage ||
            prior.session_id !== window.session_id || prior.head !== d.head || prior.worktree_snapshot !== d.worktreeSnapshot ||
            d.stage.stage !== window.stage || !['running', 'ready'].includes(d.stage.state) || d.stage.owner !== opts.owner ||
            d.stage.state === 'ready' && (d.stage.last_dispatch_id !== opts.dispatch || JSON.stringify(d.stage.next_unit) !== JSON.stringify(prior.next_unit)))
          core.fail('中断交接回执或当前成果不匹配，保留现场');
        const evidence = core.safe(d.taskRoot, '_plan/process/' + opts.id + '/' + core.relativePath(prior.evidence));
        if (!ctx.read.text(evidence)?.trim() || units.load(ctx, d, prior.next_unit.file).sha256 !== prior.next_unit.sha256)
          core.fail('中断交接证据或下一工单已变化，保留现场');
        core.verify(ctx); finishYield(ctx, d, window, prior);
        return { code: 0, result: { action: 'yield', recovered: true, receipt: prior, handoff: true } };
      }
      if (d.stage?.last_dispatch_id === opts.dispatch && d.stage.state !== 'ready') core.fail('yield 状态不一致，保留现场待核实');
      core.verify(ctx); return { code: 0, result: { action: 'yield', duplicate: true, receipt: prior } };
    }
    const w = r.matching(d, opts.owner, opts.dispatch); r.readyTask(d);
    if (w.phase !== 'running' || d.stage?.state !== 'running' || d.stage.stage !== w.stage) core.fail('仅运行中的窗口可 yield');
    if (w.request.work_unit && !w.acknowledged_at && !opts['confirmed-stopped']) core.fail('短工单尚未 takeover 确认接管');
    if (opts['confirmed-stopped'] && !w.request.work_unit) core.fail('resume-yield 只恢复有界短工单；旧式窗口使用 interrupt/retry');
    const evidence = core.safe(d.taskRoot, '_plan/process/' + opts.id + '/' + core.relativePath(opts.evidence));
    if (!ctx.read.text(evidence)?.trim()) core.fail('yield 需要非空的完成/接续证据；--evidence 相对任务记录目录，实际读取：' + evidence);
    const next = units.load(ctx, d, opts['next-unit']); plan.assertListed(ctx, d, next); plan.assertReady(ctx, d, next, [w.unit_id ?? w.request.work_unit?.spec?.id].filter(Boolean)); core.verify(ctx);
    r.event(d, 'yield', { owner: opts.owner, dispatch_id: opts.dispatch, stage: w.stage, evidence: opts.evidence, next_unit: next.file });
    const receipt = { task_id: opts.id, owner: opts.owner, dispatch_id: opts.dispatch, stage: w.stage, outcome: 'yield',
      unit_id: w.unit_id ?? w.request.work_unit?.spec?.id ?? null, window_index: w.window_index ?? null,
       evidence: opts.evidence, next_unit: next, session_id: w.session_id, head: d.head,
      ...(opts['confirmed-stopped'] ? { recovery: 'confirmed_stopped' } : {}),
      worktree_snapshot: core.projectState(d.taskRoot, ctx.root, !!ctx.common),
      effective_route: w.effective_route ?? w.request.effective_route ?? null,
      route_status: w.route_status ?? w.request.route_status ?? 'route_declared',
      ...r.launchSnapshot(w.request), route_source: w.request.route_source ?? 'config_declared', route_evidence: w.route_evidence ?? w.request.route_evidence ?? null,
      runner_contract_status: contract.assertCompatible(w.request.runner_contract, opts.contract, 'yield').status,
      ...(d.stage?.rebase_at ? { rebase_from_snapshot: d.stage.rebase_from_snapshot, rebase_to_snapshot: d.stage.rebase_to_snapshot } : {}),
      at: new Date().toISOString() };
    r.atomic(r.receiptFile(ctx, opts.id, opts.dispatch), receipt, true);
    finishYield(ctx, d, w, receipt);
    return { code: 0, result: { action: 'yield', receipt, handoff: true } };
  }, false);
}
function rebaseline(project, opts) {
  r.text(opts.owner, 'owner'); r.text(opts.reason, 'reason'); r.text(opts['rebase-by'], 'rebase-by');
  return r.locked(project, ctx => {
    const d = r.task(ctx, opts.id); r.readyTask(d);
    if (d.window) core.fail('活动窗口存在，禁止 rebaseline');
    const stage = d.stage;
    if (stage?.state !== 'ready' || !stage.last_dispatch_id || !stage.next_unit) core.fail('仅当前阶段 ready 且有下一短工单时可 rebaseline');
    if (stage.last_dispatch_id !== opts.dispatch) core.fail('dispatch 与当前交接回执不一致');
    const old = r.read(r.receiptFile(ctx, opts.id, opts.dispatch));
    if (!old || old.task_id !== opts.id || old.outcome !== 'yield' || old.owner !== opts.owner) core.fail('旧回执不是当前 owner 的 yield');
    if (old.head !== d.head) core.fail('HEAD 已变化，拒绝 rebaseline');
    const evidence = core.safe(d.taskRoot, '_plan/process/' + opts.id + '/' + core.relativePath(opts.evidence));
    if (!ctx.read.text(evidence)?.trim()) core.fail('rebaseline 需要非空证据文件');
    const allowed = new Set((opts['allow-paths'] ?? '').split(',').map(x => x.trim()).filter(Boolean));
    allowed.add(core.relativePath(opts.evidence));
    const status = core.git(d.taskRoot, ['status', '--porcelain', '--untracked-files=all'], true) || '';
    const changed = status.split('\n').map(line => line.slice(3).trim()).filter(Boolean);
    const foreign = changed.filter(p => !allowed.has(p) && !p.startsWith('_plan/process/' + opts.id + '/') &&
      !p.startsWith('_plan/autopilot/') && !p.startsWith('_plan/prompts/') && p !== '_plan/.active_plan');
    if (foreign.length) core.fail('存在无法归属的并发写入，拒绝 rebaseline（可用 --allow-paths 明确归属）：' + foreign.slice(0, 10).join(', '));
    core.verify(ctx);
    const now = new Date().toISOString();
    const rebase = { rebase_from_snapshot: old.worktree_snapshot, rebase_to_snapshot: d.worktreeSnapshot,
      rebase_evidence: opts.evidence, rebase_by: opts['rebase-by'], rebase_reason: opts.reason, rebase_at: now,
      rebase_dispatch_id: opts.dispatch, rebase_owner: opts.owner };
    r.atomic(r.file(ctx, opts.id, 'stage.json'), { ...stage, ...rebase });
    r.event(d, 'handoff_rebaseline', { dispatch_id: opts.dispatch, owner: opts.owner, previous_session_id: old.session_id, ...rebase }, ctx.root);
    return { code: 0, result: { action: 'rebaseline', task_id: opts.id, previous_dispatch_id: opts.dispatch,
      previous_owner: opts.owner, previous_session_id: old.session_id, rebase: { ...rebase, old_receipt_preserved: true } } };
  }, false);
}
module.exports = { prepare, takeover, yieldUnit, brief, rebaseline };
