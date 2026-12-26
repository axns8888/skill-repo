'use strict';
const { createHash } = require('node:crypto');
const runtime = require('./runtime.cjs');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Use facts, never the polling clock, elapsed budget or the bridge's checked_at.
// Keep only digests and machine codes: stderr, prompts and credentials stay out.
function snapshot(ctx, d, decision) {
  const id = d.task.task_id, dispatch = d.window?.dispatch_id ?? d.stage?.last_dispatch_id;
  const file = runtime.file(ctx, id, 'loop-guard.json');
  const facts = [];
  if (/^[a-f0-9]{64}$/.test(dispatch)) {
    for (const platform of ['dsh', 'orca']) {
      const journal = runtime.read(runtime.file(ctx, id, `${platform}/${dispatch}.json`));
      if (!journal) continue;
      const processInfo = runtime.read(runtime.file(ctx, id, `${platform}/${dispatch}.dsh/process.json`));
      facts.push([platform, journal.request_sha256, journal.session_id, processInfo]);
    }
  }
  const version = digest([id, decision.action, decision.reason, decision.progress?.source_version,
    decision.progress?.blockers, decision.dispatch_id, d.task, d.deps, d.window, ctx.cfg, facts]);
  const previous = runtime.read(file);
  if (previous && (previous.version !== 1 || previous.task_id !== id || typeof previous.exhausted !== 'boolean' ||
      !/^[a-f0-9]{64}$/.test(previous.facts))) throw Error('防循环记录损坏，请核实原派发与持权');
  return { file, id, version, action: d.window ? 'query' : decision.action,
    match: previous?.facts === version ? previous : null };
}
function suppressed(ctx, d, decision) {
  return snapshot(ctx, d, decision).match?.exhausted === true;
}
function block(state, reason, detail, code, allowProbe = false) {
  const key = digest([state.id, state.action, state.version, reason, detail]);
  const record = { version: 1, task_id: state.id, action: state.action, facts: state.version, key,
    reason: /^[a-z][a-z0-9_]{0,95}$/.test(reason) ? reason : 'controller_blocked',
    code, exhausted: !allowProbe };
  runtime.atomic(state.file, record);
}
// Spend the one remaining query before crossing the process boundary, even if it crashes.
function consume(state) {
  runtime.atomic(state.file, { ...state.match, exhausted: true });
}
module.exports = { snapshot, suppressed, block, consume };
