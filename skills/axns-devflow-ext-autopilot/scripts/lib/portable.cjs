'use strict';
// Portable records are read-only summaries, never receipts or execution rights.
// Export: checkpoint --id ID [--confirm]. On another checkout, first verify that
// the original writer has stopped and register the task afresh. Then use
// checkpoint --id ID --resume --confirm; blocker --item ... --resume is separate.
const fs = require('node:fs');
const os = require('node:os');
const { createHash } = require('node:crypto');
const core = require('./core.cjs');
const runtime = require('./runtime.cjs');
const progress = require('./progress.cjs');

const FILE = 'progress-checkpoint.json';
const LOCAL = 'checkpoint-local.json';
const labels = { completed: '已完成', in_progress: '进行中', blocked: '受阻', paused: '已暂停', review: '待复核', pending: '待完成' };
const decisions = ['pending', 'approved', 'rejected', 'closed'];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const time = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const record = id => `_plan/process/${id}/`;
const limit = 1024 * 1024;
function check(ok) { if (!ok) core.fail('portable_checkpoint_invalid'); }

function readCheckpoint(ctx, d) {
  const id = d.task.task_id, target = core.safe(d.taskRoot, record(id) + FILE);
  try { check(fs.statSync(target).size <= limit); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  const { checksum, ...data } = ctx.read.json(target);
  check(data.version === 1 && data.task_id === id && digest(data) === checksum && time(data.at));
  check(Array.isArray(data.items) && data.items.length && data.items.length <= 256 && decisions.includes(data.human?.result));
  check(new Set(data.items.map(i => i.id)).size === data.items.length);
  for (const i of data.items) {
    check(typeof i.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(i.id) && Object.hasOwn(labels, i.status));
    check(Array.isArray(i.history) && i.history.length <= 1000 && Array.isArray(i.evidence) && i.evidence.length <= 64 &&
      Array.isArray(i.depends_on) && i.depends_on.length <= 128);
    for (const e of i.evidence) check(Number.isInteger(e.assertion) && e.assertion >= 0 && /^[0-9a-f]{64}$/.test(e.fingerprint) &&
      (e.file === null || /^[0-9a-f]{64}$/.test(e.file)));
  }
  return { ...data, checksum };
}

// This marker stays outside the portable file. Copying the entire runtime tree
// to a new checkout does not acknowledge a change of writer there.
function binding(d, saved) { return digest([os.hostname(), d.taskRoot, saved.checksum]); }
function local(ctx, d, saved) {
  return ctx.read.json(runtime.file(ctx, d.task.task_id, LOCAL))?.binding === binding(d, saved);
}
function portableHold(ctx, d, unitId, phase) {
  try {
    const saved = readCheckpoint(ctx, d);
    if (!saved) return null;
    if (!local(ctx, d, saved)) return 'portable_confirmation_required';
    // A missing pause file is not an explicit unblock. An explicit unblock leaves an empty list.
    if (saved.items.some(i => i.status === 'paused')) {
      if (!ctx.read.json(runtime.file(ctx, saved.task_id, progress.PAUSE_FILE))) return 'portable_confirmation_required';
      const paused = progress.pause(ctx, saved.task_id).items;
      if (paused.length && phase !== 'export' && (phase === 'finish' || scope(ctx, d).items.some(i =>
        i.unit_ids.includes(unitId) && paused.some(p => p.item_id === i.id)))) return 'delivery_item_paused';
    }
    if (phase === 'finish' && saved.human.result === 'rejected') {
      const decision = progress.humanDecision(ctx, saved.task_id);
      if (decision.source !== 'recorded' || !(Date.parse(decision.at) > Date.parse(saved.human.at))) return 'human_decision_rejected';
    }
    return null;
  } catch { return 'portable_checkpoint_invalid'; }
}

function scope(ctx, d) {
  const loaded = progress.loadPlanSafe(ctx, d);
  const manifest = progress.deliveryManifest(ctx, d, loaded);
  const items = manifest.ok ? manifest.items : progress.defaultItems(ctx, d, loaded);
  return { items, key: loaded.ok ? digest([loaded.plan.sha256, items]) : null };
}
function capture(ctx, d, current, old = null) {
  const task_id = d.task.task_id, view = progress.delivery(ctx, d);
  if (!current.key || view.scope_unknown || view.conflicts.length || !view.items.length) core.fail('清单或证据异常，须先复核');
  const localDecision = progress.humanDecision(ctx, task_id);
  const decision = old && localDecision.source !== 'recorded' ? old.human : localDecision;
  // Exact allow-list: no free text, actors, environment, session IDs, paths or event payloads.
  const human = { result: decision.result, at: time(decision.at), item_id: view.items.find(i => i.id === decision.item_id)?.id ?? null };
  const items = view.items.map((i, index) => {
    const definition = current.items[index];
    check(i.id === definition.id);
    return { id: i.id, status: i.status, updated_at: time(i.updated_at), depends_on: i.depends_on,
      history: i.history.map(e => ({ at: time(e.at), result: e.result === 'passed' ? 'passed' : 'failed', assertion: i.acceptance.indexOf(e.assertion) })),
      evidence: i.evidence.map(e => ({ at: time(e.at), assertion: i.acceptance.indexOf(e.assertion),
        file: e.portable ? e.file : e.evidence_file ? digest(e.evidence_file) : null,
        fingerprint: e.portable ? e.fingerprint : progress.fingerprint(ctx, d, definition, e.evidence_file) })) };
  });
  const data = { version: 1, task_id, at: new Date().toISOString(), stage: d.stage?.stage ?? null, head: d.head, scope: current.key, human, items };
  const saved = { ...data, checksum: digest(data) };
  check(Buffer.byteLength(JSON.stringify(saved, null, 2)) + 1 <= limit);
  return saved;
}

function checkpoint(project, opts) {
  const id = core.id(opts.id), resume = opts.resume === true, confirmed = opts.confirm === true;
  function run(ctx) {
    const d = runtime.task(ctx, id);
    if (d.window || d.stage?.state === 'running' || d.cleanup_resume) core.fail('须先核实并释放原窗口，禁止接管或导出');
    const old = readCheckpoint(ctx, d), current = scope(ctx, d);
    if (resume) {
      if (!old || !current.key || old.scope !== current.key) core.fail('缺少匹配的检查点或清单已变化，请人工复核');
      runtime.readyTask(d);
    } else {
      if (!d.stage || (old && portableHold(ctx, d, null, 'export'))) core.fail('先核实本机阶段及原窗口释放，确认接续后再导出');
    }
    const saved = resume ? old : capture(ctx, d, current, old);
    const result = { action: resume ? 'checkpoint_resume' : 'checkpoint', task_id: id, confirmed, file: record(id) + FILE,
      updated_at: saved.at, paused: saved.items.filter(i => i.status === 'paused').map(i => i.id),
      next_action: resume ? '核实旧窗口已停止，在本机重新登记和领取；暂停项另行明确恢复，原持权与回执不迁移。'
        : '导出属于工作区变更；交接前按原门禁复核差异，不自动更新快照。' };
    const marker = runtime.file(ctx, id, LOCAL);
    const pauses = progress.pause(ctx, id);
    const alreadyLocal = old && local(ctx, d, old);
    const adopted = alreadyLocal ? ctx.read.json(marker).adopted === true : resume;
    const missing = result.paused.filter(key => !pauses.items.some(i => i.item_id === key));
    core.verify(ctx);
    if (confirmed) {
      if (!resume) runtime.atomic(core.safe(d.taskRoot, result.file), saved);
      else if (missing.length && (!alreadyLocal || !fs.existsSync(runtime.file(ctx, id, progress.PAUSE_FILE)))) {
        const items = pauses.items.concat(missing.map(item_id => ({ item_id, at: saved.at, by: 'checkpoint', reason: '原任务已暂停，须单独确认恢复' })));
        runtime.atomic(runtime.file(ctx, id, progress.PAUSE_FILE), { task_id: id, items });
      }
      runtime.atomic(marker, { binding: binding(d, saved), adopted });
    }
    return { code: 0, result };
  }
  return confirmed ? runtime.locked(project, run, false) : run(core.context(project));
}

// Resolve only local filenames by hash. Never interpret checkpoint text as a path.
function proofs(d) {
  const index = new Map();
  let budget = 4096;
  function walk(prefix, depth) {
    const dir = core.safe(d.taskRoot, record(d.task.task_id).slice(0, -1) + prefix);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (--budget < 0) return;
      const rel = prefix + '/' + e.name;
      if (e.isFile()) index.set(digest(rel.slice(1)), rel.slice(1));
      else if (e.isDirectory() && depth < 12) walk(rel, depth + 1);
    }
  }
  walk('', 0);
  return index;
}
function display(text, fallback) {
  return typeof text === 'string' && text.length <= 180 && !/[<>@:/\\=\u0000-\u001f]|\d{7}|token|secret|password|bearer|sk-|密码|凭证|令牌|姓名|员工号|隐私|对话/i.test(text) ? text : fallback;
}
function projectItems(ctx, d, saved, current, internal = false) {
  const same = !!current.key && saved.scope === current.key && d.head === saved.head;
  let files;
  const items = saved.items.map(i => {
    const definition = current.items.find(a => a.id === i.id);
    const acceptance = definition?.acceptance.map((a, n) => internal ? a : display(a, `验收条件 ${n + 1}`)) ?? [];
    const assertion = n => saved.scope === current.key && Number.isInteger(n) ? acceptance[n] ?? '历史断言' : '历史断言';
    const evidence = [];
    if (same && definition) for (const e of i.evidence) {
      try {
        const file = e.file === null ? null : (files ??= proofs(d)).get(e.file);
        if (file === undefined || (!file && !definition.required_evidence.length)) continue;
        if (e.fingerprint !== progress.fingerprint(ctx, d, definition, file)) continue;
        if (e.assertion >= acceptance.length) continue;
        evidence.push({ assertion: assertion(e.assertion), evidence_file: '指纹 ' + e.fingerprint.slice(0, 12), at: time(e.at),
          ...(internal ? { portable: true, kind: 'process', file: e.file, fingerprint: e.fingerprint } : {}) });
      } catch { /* Missing, empty or linked proofs never count. */ }
    }
    const unverified_scope = acceptance.filter(a => !evidence.some(e => e.assertion === a));
    let status = i.status;
    if (definition?.kind === 'business' && status === 'completed') status = 'review';
    if (status !== 'paused' && (!same || !definition || evidence.length !== i.evidence.length ||
        (status === 'completed' && (unverified_scope.length || !evidence.length)))) status = 'review';
    const history = i.history.map(e => ({ at: time(e.at), result: e.result === 'passed' ? 'passed' : 'failed', assertion: assertion(e.assertion) }));
    return { id: i.id, title: display(definition?.title, i.id), status, status_label: labels[status], acceptance,
      depends_on: i.depends_on.filter(dep => saved.items.some(x => x.id === dep)), waiting_for: [], owner: null,
      blocker: status === 'paused' ? '已暂停，需明确恢复' : status === 'blocked' ? '原任务受阻' : status === 'review' ? '清单、版本或证据待复核' : null,
      evidence, history, unverified_scope, updated_at: time(i.updated_at) };
  });
  const byId = new Map(items.map(i => [i.id, i]));
  for (let n = 0; n < items.length; n++) {
    let changed = false;
    for (const i of items) {
      i.waiting_for = i.depends_on.filter(dep => byId.get(dep)?.status !== 'completed');
      if (i.waiting_for.length && i.status === 'completed') {
        i.status = 'review'; i.status_label = labels.review; i.blocker = '等待依赖复核'; changed = true;
      }
    }
    if (!changed) break;
  }
  return items;
}

function offline(context, taskId) {
  const id = core.id(taskId);
  const ctx = { ...context, read: context.read ?? core.observer(), cfg: context.cfg ?? { models: {}, execution: {} } };
  const active = ctx.detailed?.find(x => x.task.task_id === id);
  const taskRoot = active?.taskRoot ?? ctx.root;
  const archived = fs.existsSync(core.safe(ctx.root, `_plan/archive/${id}.pointer`));
  let saved, current, invalid = false;
  const d = { task: { task_id: id }, taskRoot, head: active?.head ?? (ctx.common ? core.git(taskRoot, ['rev-parse', 'HEAD'], true) : null) };
  try { saved = readCheckpoint(ctx, d); } catch { invalid = true; }
  try { current = scope(ctx, d); } catch { current = { items: [], key: null }; invalid = true; }
  const source = archived ? 'archive' : saved ? 'portable' : 'offline';
  if (!saved && !invalid && !archived && !current.items.length && !fs.existsSync(core.safe(taskRoot, record(id) + 'execution-plan.json'))) return null;
  if (!saved && !invalid && current.key) {
    try { saved = capture(ctx, d, current); saved.at = null; } catch { invalid = true; }
  }
  const items = saved ? projectItems(ctx, d, saved, current) : [];
  const total = !invalid && current.key && current.key === saved?.scope && items.length ? items.length : null;
  const summary = { total, completed: 0, in_progress: 0, blocked: 0, paused: 0, review: 0, pending: 0 };
  for (const i of items) summary[i.status]++;
  summary.progress_text = total ? `${summary.completed}/${total}` : '进度暂不可计算';
  const blockers = [...new Set(items.map(i => i.blocker).filter(Boolean))];
  if (!total) blockers.unshift('清单或检查点缺失、损坏或已变化，请人工核实');
  const human = saved?.human;
  return { task_id: id, title: id, source, stage: core.STAGES.includes(saved?.stage) ? saved.stage : null, owner: null,
    updated_at: time(saved?.at) ?? items.map(i => i.updated_at).filter(Boolean).sort().at(-1) ?? null, summary, blockers, items,
    human_decision: human ? { result: human.result, at: time(human.at), item_id: items.find(i => i.id === human.item_id)?.id ?? null } : null,
    next_action: archived ? '已归档，仅供查阅' : !total ? '先复核清单、证据与历史记录' : source === 'portable'
      ? `核实原窗口已停止并在本机登记后，执行 checkpoint --id ${id} --resume --confirm；暂停项另行恢复，不继承持权。`
      : '当前仅供查阅，请先核实原执行权和证据。' };
}

// Called after native evidence classification and before dependency propagation.
// Never insert events, receipts or business approvals. A newer local assertion wins.
function mergeConfirmed(ctx, d, items) {
  const marker = ctx.read.json(runtime.file(ctx, d.task.task_id, LOCAL));
  if (!marker?.adopted) return;
  const saved = readCheckpoint(ctx, d);
  if (!saved || marker.binding !== binding(d, saved)) return;
  const current = scope(ctx, d);
  if (saved.scope !== current.key) return;
  const previous = projectItems(ctx, d, saved, current, true);
  for (const item of items) {
    const prior = previous.find(i => i.id === item.id);
    if (!prior?.history.length) continue;
    const localAssertions = new Set(item.history.filter(e => e.kind === item.kind).map(e => e.assertion));
    const history = prior.history.filter(e => !item.history.some(h => h.at === e.at && h.assertion === e.assertion && h.result === e.result));
    item.history.unshift(...history.map(e => ({ ...e, portable: true, valid: false })));
    item.updated_at = [item.updated_at, prior.updated_at].filter(Boolean).sort().at(-1) ?? null;
    if (item.kind === 'process') {
      const verified = prior.evidence.filter(e => !localAssertions.has(e.assertion));
      item.evidence.push(...verified);
      item.unverified_scope = item.unverified_scope.filter(a => !verified.some(e => e.assertion === a));
    }
    if (['paused', 'blocked', 'completed'].includes(item.status)) continue;
    if (!item.unverified_scope.length && item.kind === 'process') item.status = 'completed';
    else if (prior.status === 'review' || item.kind === 'business' || prior.status === 'blocked') item.status = 'review';
    else if (item.evidence.length && item.status === 'pending') item.status = 'in_progress';
    item.status_label = labels[item.status];
  }
}

module.exports = { offline, checkpoint, portableHold, mergeConfirmed };
