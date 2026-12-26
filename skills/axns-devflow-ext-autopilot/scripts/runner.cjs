#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const core = require('./lib/core.cjs');
const runtime = require('./lib/runtime.cjs');
const dispatch = require('./lib/dispatch.cjs');
const continuation = require('./lib/continuation.cjs');
const plan = require('./lib/plan.cjs');
const contract = require('./lib/contract.cjs');
const progress = require('./lib/progress.cjs');
const progressCommands = require('./lib/progress-commands.cjs');
const commands = {
  init: ['id', 'stage', 'owner', 'unit', 'require-progress', 'reason'], prepare: ['id', 'owner', 'unit'], claim: ['id', 'owner', 'executor', 'provider', 'model', 'reasoning', 'team-enabled', 'team-max-members', 'team-mode'], tick: ['id', 'owner'],
  takeover: ['id', 'owner', 'dispatch', 'session-id', 'cwd', 'remaining-tokens', 'effective-route'],
  yield: ['id', 'owner', 'dispatch', 'evidence', 'next-unit'],
  'resume-yield': ['id', 'owner', 'dispatch', 'evidence', 'next-unit', 'confirmed-stopped'], brief: ['id'], plan: ['id'], progress: ['id'],
  heartbeat: ['id', 'owner', 'dispatch', 'steps', 'remaining-tokens'], complete: ['id', 'owner', 'dispatch', 'evidence', 'handoff', 'user-confirmed', 'accepted-head', 'human-accepted-by'],
  fail: ['id', 'owner', 'dispatch', 'evidence', 'handoff'], handoff: ['id', 'owner', 'dispatch'],
  retry: ['id', 'owner', 'dispatch', 'evidence'],
  recover: ['id', 'owner', 'dispatch'], interrupt: ['id', 'owner', 'dispatch', 'evidence', 'confirmed-stopped'],
  finish: ['id'], precheck: [], automation: ['adapter', 'workspace', 'provider', 'trigger', 'name', 'allow-orca'],
  rebaseline: ['id', 'owner', 'dispatch', 'evidence', 'reason', 'rebase-by', 'allow-paths'],
  route: ['id'],
  'progress-policy': ['id', 'reason', 'required', 'by'],
  blocker: ['id', 'item', 'reason', 'by', 'resume'],
  evidence: ['id', 'owner', 'dispatch', 'item', 'assertion', 'kind', 'result', 'env', 'evidence-file', 'note'],
  view: ['id', 'format', 'out', 'expected-revision', 'min-source-at'],
  'recovery-draft': ['id'],
  overview: [], checkpoint: ['id', 'confirm', 'resume'],
  'progress-doctor': ['id'], 'progress-recover': ['id', 'preview', 'apply', 'rollback', 'confirm', 'revision', 'candidate'],
  'human-decision': ['id', 'result', 'by', 'reason', 'item'],
};
const flags = new Set(['handoff', 'user-confirmed', 'confirmed-stopped', 'allow-orca', 'require-progress', 'resume', 'confirm', 'preview', 'apply', 'rollback']);
function offlineQuery(project, command, opts) {
  const ctx = core.context(project);
  if (!ctx.enabled) return null;
  const d = ctx.detailed.find(v => v.task.task_id === opts.id);
  if (d?.window || (d?.stage && !require('./lib/portable.cjs').portableHold(ctx, d, null, 'advance'))) return null;
  const data = require('./lib/portable.cjs').offline(ctx, opts.id);
  if (!data || (d && data.source === 'offline')) return null;
  core.verify(ctx);
  const summary = { health: data.source, progress_text: data.summary?.progress_text, dispatch_allowed: false,
    next_action: { action: 'wait', text: data.next_action || '历史只读，核实本地登记与证据后再继续', dispatch_allowed: false },
    delivery: { ...data.summary, items: data.items }, blockers: data.blockers };
  return { code: 0, result: { action: command === 'brief' ? 'resume_brief' : command, task_id: opts.id,
    query_ok: true, dispatch_allowed: false, window: null, source: data.source, progress: summary,
    ...(command === 'view' ? { view: data } : {}) } };
}
function main(argv) {
  let command = argv.shift();
  if (command === 'progress' && ['doctor', 'recover'].includes(argv[0])) command += '-' + argv.shift();
  if (!Object.hasOwn(commands, command)) core.fail('未知命令：' + command);
  const opts = {};
  while (argv.length) {
    const arg = argv.shift(); const key = arg.slice(2);
    if (!arg.startsWith('--') || !['project', 'runner-contract', 'runner-path', 'runner-sha256', ...commands[command]].includes(key) || Object.hasOwn(opts, key)) core.fail('无效或重复参数：' + arg);
    if (flags.has(key)) opts[key] = true;
    else {
      if (!argv[0] || argv[0].startsWith('--')) core.fail(arg + ' 需要值');
      opts[key] = argv.shift();
    }
  }
  if (!opts.project) core.fail('必须指定 --project');
  const project = opts.project;
  if (opts.owner !== undefined) runtime.text(opts.owner, 'owner');
  if (opts.id !== undefined) core.id(opts.id);
  opts.user_confirmed = opts['user-confirmed'];
  opts.require_progress = opts['require-progress'];
  opts.contract = contract.parseContract(opts);
  let value;
  if (command === 'overview') value = { code: 0, result: require('./lib/project-progress.cjs').collect(project) };
  else if (command === 'checkpoint') value = require('./lib/portable.cjs').checkpoint(project, opts);
  else if (command === 'progress-doctor') value = require('./lib/progress-recovery.cjs').doctor(project, opts);
  else if (command === 'progress-recover') value = require('./lib/progress-recovery.cjs').recover(project, opts);
  else if (command === 'automation') {
    if (opts.adapter !== 'orca' || !opts['allow-orca'] || process.env.AXNS_ORCA_BRIDGE_OPT_IN !== '1') core.fail('核心技能禁止 Orca 路线；如需生成安装计划请单独启用 axns-devflow-ext-orca-bridge 附加项并传 --allow-orca 与 AXNS_ORCA_BRIDGE_OPT_IN=1');
    const addon = path.resolve(__dirname, '../../axns-devflow-ext-orca-bridge/scripts/adapters/orca.cjs');
    if (!fs.existsSync(addon)) core.fail('未找到 axns-devflow-ext-orca-bridge 附加项');
    value = { code: 0, result: require(addon).plan(core.locate(project).root, opts) };
  } else if (command === 'precheck') {
    const ctx = core.context(project), assessment = core.evaluate(ctx);
    const actionable = ctx.enabled && ctx.cfg.execution.enabled && assessment.result.decisions.some(v => (v.dispatch_allowed || (v.recovery_required && !v.unit_gate)) &&
      !require('./lib/loop-guard.cjs').suppressed(ctx, runtime.task(ctx, v.task_id), v));
    core.verify(ctx);
    value = { code: actionable ? 0 : assessment.code || 3, result: { actionable: !!actionable, assessment: assessment.result } };
  } else if (command === 'finish') value = runtime.finalize(project, opts);
  else if (command === 'init') value = runtime.initialize(project, opts);
  else if (command === 'route') value = runtime.routeReport(project, opts);
  else if (command === 'progress-policy') value = progressCommands.setPolicy(project, opts);
  else if (command === 'human-decision') value = progressCommands.setHumanDecision(project, opts);
  else if (command === 'blocker') value = progressCommands.setPause(project, opts);
  else if (command === 'evidence') value = progressCommands.recordEvidence(project, opts);
  else if (command === 'recovery-draft') {
    const ctx = core.context(project), d = runtime.task(ctx, opts.id);
    const health = progress.health(ctx, d);
    value = { code: 0, result: { action: 'recovery_draft', task_id: opts.id, ...(health.recovery_draft ??
      { determinable: { task_id: opts.id, stage: d.stage?.stage ?? null }, to_verify: [], conflicts: [],
        estimated_changes: '清单可用，无需恢复草案' }) } };
    core.verify(ctx);
  }
  else if (command === 'rebaseline') value = continuation.rebaseline(project, opts);
  else if (command === 'prepare') value = continuation.prepare(project, opts);
  else if (['brief', 'progress', 'view'].includes(command) && opts.id && !opts.out && !opts['expected-revision'] && !opts['min-source-at'] &&
      (value = offlineQuery(project, command, opts))) { /* Never register or claim archived work. */ }
  else if (command === 'view') value = progressCommands.generateView(project, opts);
  else if (command === 'brief') value = continuation.brief(project, opts);
  else if (command === 'claim') {
    if (!!opts.provider !== !!opts.model || (opts.reasoning || opts.executor) && !opts.model) core.fail('provider/model 必须同时提供，reasoning/executor 需要 model');
    require('./lib/launch-policy.cjs').executor(opts.executor);
    opts.owner ||= 'session/' + randomUUID();
    opts.route = opts.model ? { provider: opts.provider, model: opts.model, ...(opts.reasoning ? { reasoning: opts.reasoning } : {}),
      ...(opts.executor ? { executor: opts.executor } : {}) } : null;
    if (opts['team-enabled'] !== undefined) {
      if (!['true', 'false'].includes(opts['team-enabled'])) core.fail('--team-enabled 需要 true 或 false');
      opts.team = { enabled: opts['team-enabled'] === 'true', ...(opts['team-max-members'] !== undefined ? { max_members: Number(opts['team-max-members']) } : {}) };
      if (opts['team-mode'] !== undefined) opts.team.mode = opts['team-mode'];
      require('./lib/launch-policy.cjs').selection({ team: opts.team }, {});
    } else if (opts['team-max-members'] !== undefined || opts['team-mode'] !== undefined) core.fail('团队参数需要 --team-enabled true');
    value = runtime.reserve(project, opts, 'session');
  } else if (command === 'tick') value = dispatch.tick(project, opts);
  else if (command === 'plan') {
    const ctx = core.context(project), d = runtime.task(ctx, opts.id);
    const view = plan.inspect(ctx, d);
    const decision = core.evaluate(ctx).result.decisions.find(v => v.task_id === opts.id) ??
      { action: 'hold', reason: 'task_not_decidable' };
    const composed = progress.compose(ctx, d, decision);
    view.query_ok = true; view.dispatch_allowed = composed.dispatch_allowed;
    view.progress = { health: composed.health, delivery: composed.delivery, blockers: composed.blockers,
      next_action: composed.next_action, last_success_step: composed.last_success_step,
      snapshot_guidance: composed.snapshot_guidance, source_version: composed.source_version };
    value = { code: 0, result: view };
    core.verify(ctx);
  } else if (command === 'progress') {
    const ctx = core.context(project), d = runtime.task(ctx, opts.id);
    const decision = core.evaluate(ctx).result.decisions.find(v => v.task_id === opts.id) ??
      { action: 'hold', reason: 'task_not_decidable' };
    const composed = progress.compose(ctx, d, decision);
    const loaded = progress.loadPlanSafe(ctx, d);
    const view = loaded.ok ? plan.inspect(ctx, d, { summaryOnly: true }) : {
      action: 'progress', task_id: opts.id, plan: null, summary: null, current_unit_id: null, next_unit_id: null, window: null };
    view.action = 'progress';
    view.reason = loaded.ok ? (view.reason ?? decision.reason ?? null) : composed.health.reason;
    view.query_ok = true;
    view.dispatch_allowed = composed.dispatch_allowed;
    view.progress = { health: composed.health, delivery: composed.delivery, blockers: composed.blockers,
      next_action: composed.next_action, last_success_step: composed.last_success_step,
      snapshot_guidance: composed.snapshot_guidance, source_version: composed.source_version };
    view.recovery_draft = composed.health.recovery_draft;
    value = { code: 0, result: view };
    core.verify(ctx);
  } else {
    for (const key of ['id', 'owner', 'dispatch']) if (!opts[key]) core.fail('必须指定 --' + key);
    if (['complete', 'fail', 'interrupt', 'retry', 'yield', 'resume-yield'].includes(command) && !opts.evidence) core.fail('必须指定 --evidence');
    if (command === 'takeover') value = continuation.takeover(project, opts);
    else if (['yield', 'resume-yield'].includes(command)) {
      if (command === 'resume-yield' && !opts['confirmed-stopped']) core.fail('先核实原会话停止，再传 --confirmed-stopped；上下文溢出不构成停止证明');
      if (!opts['next-unit']) core.fail('yield 必须指定 --next-unit');
      value = continuation.yieldUnit(project, opts);
    } else if (command === 'retry') value = runtime.retry(project, opts);
    else if (command === 'recover') value = dispatch.recover(project, opts);
    else if (command === 'handoff') value = runtime.handoff(project, opts);
    else if (command === 'interrupt') {
      if (!opts['confirmed-stopped']) core.fail('先核实原会话已停止，再传 --confirmed-stopped；心跳过期不构成依据');
      value = runtime.interrupt(project, opts);
    } else value = runtime.callback(project, command, opts);
  }
  console.log(JSON.stringify(value.result, null, 2)); return value.code;
}
async function entry(argv) {
  if (!argv.length || argv.includes('--help')) { console.log('node runner.cjs <' + Object.keys(commands).join('|') + '> --project <项目> [参数]'); return 0; }
  if (argv[0] === '--contract') { console.log(JSON.stringify(contract.identity(), null, 2)); return 0; }
  const callback = ['takeover', 'yield', 'resume-yield', 'heartbeat', 'complete', 'fail', 'handoff'].includes(argv[0]);
  for (let attempt = 0; ; attempt++) {
    try { return main([...argv]); }
    catch (error) {
      if (!callback || attempt >= 199 || !['AXNS_COORDINATION_BUSY', 'AXNS_OBSERVATION_CHANGED'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}
entry(process.argv.slice(2)).then(code => { process.exitCode = code; })
  .catch(error => { console.error(error.message); process.exitCode = 1; });
