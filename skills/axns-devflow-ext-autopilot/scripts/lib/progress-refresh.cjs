'use strict';
// Derived documents are never consulted for permission. Refresh only after the authoritative mutation.
const core = require('./core.cjs');
const progress = require('./progress.cjs');
const updates = new Set(['initialized', 'unit_prepared', 'reserved', 'claimed', 'running', 'takeover',
  'heartbeat', 'yield_required', 'yield', 'complete', 'fail', 'interrupted', 'retry_ready', 'handoff',
  'checkpoint', 'checkpoint_resume', 'start_failed', 'rebaseline', 'progress_policy', 'progress_paused', 'progress_resumed',
  'human_decision', 'evidence_recorded', 'finished', 'progress_recovered', 'progress_rolled_back']);

function refresh(runtime, ctx, token, result) {
  if (!result || result.resumed || !updates.has(result.action) || (result.duplicate && !result.handoff)) return;
  const id = result.task_id ?? result.request?.task_id ?? result.receipt?.task_id ?? result.task?.task_id ??
    ctx.detailed.find(d => d.window && d.window.dispatch_id === result.dispatch_id)?.task.task_id;
  if (!id) return;
  try {
    const fresh = core.context(ctx.root, token);
    const d = fresh.detailed.find(item => item.task.task_id === id);
    if (!d && result.action === 'finished') {
      const archived = require('./portable.cjs').offline(fresh, id);
      core.verify(fresh);
      if (!archived) throw Error('归档记录不可读');
      const view = { version: 1, task_id: id, generated_at: new Date().toISOString(),
        delivery_goal: archived.title || id, source: 'archive', items: archived.items, summary: archived.summary,
        dispatch_allowed: false, next_action: { action: 'wait', text: '已归档，仅供查阅' }, blockers: [], health: {} };
      progress.storeView(runtime, fresh, id, view);
    } else {
      if (!d) throw Error('任务状态已变化');
      const decision = core.evaluate(fresh).result.decisions.find(row => row.task_id === id);
      progress.writeView(runtime, fresh, d, decision);
    }
  } catch (error) {
    // A failed cache write must not cause a callback retry or undo a durable receipt.
    result.view_warning = { task_id: id, reason: 'progress_refresh_failed',
      message: '事实已保存，展示刷新失败；请查询 progress，再用 view 重建。', code: error.code || 'VIEW_UNAVAILABLE' };
  }
}
module.exports = { refresh };
