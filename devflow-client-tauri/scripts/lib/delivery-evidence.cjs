'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { absolute, relative, read, checkPublic } = require('./deployment.cjs');
const { verifyProject } = require('./verify-project.cjs');
const { safeId } = require('../../src/lib/delivery-pilot.mjs');
const skills = ['../../skills', '../../../skills'].map(dir => path.resolve(__dirname, dir))
  .find(dir => fs.existsSync(path.join(dir, 'axns-devflow/scripts/init-workflow.cjs')));
const { id, STAGES } = require(path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib/core.cjs'));
const units = require(path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib/units.cjs'));
const { safeParents } = require(path.join(skills, 'axns-devflow/scripts/lib/portable-environment.cjs'));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = value => typeof value === 'string' && !!value.trim();
function requireFact(ok) { if (!ok) throw Error('工单记录不一致'); }
function time(value) {
  const ms = text(value) ? Date.parse(value) : NaN;
  requireFact(ms <= Date.now() && new Date(ms).toISOString() === value);
  return ms;
}
function minutes(start, end) {
  const value = (end - start) / 60000;
  return value >= 0 && value <= 1e7 ? value : null;
}

// 限于一个登记工单；读取原始事件，不读展示缓存。证据正文可能含敏感数据，
// 仅检查登记目录内普通文件的身份、非空及修改时间，不校验业务内容。
function snapshot(root) {
  const checks = [];
  function observe(get) {
    const value = get();
    checks.push(() => requireFact(isDeepStrictEqual(value, get())));
    return value;
  }
  const get = (name, limit = 256 * 1024) => observe(() => read(path.join(root, relative(name)), limit));
  const json = name => JSON.parse(get(name)?.replace(/^\uFEFF/, '') ?? 'null');
  function proof(name, at) {
    const file = path.join(root, relative(name));
    observe(() => {
      safeParents(file);
      const stat = fs.lstatSync(file);
      requireFact(stat.isFile() && stat.nlink === 1 && stat.size > 0 && Math.floor(stat.mtimeMs) <= at);
      return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs];
    });
  }
  // 任一回执未被事件覆盖时不能把残缺历史当作完整计时区间。仅列本工单回执名。
  function receipts(name) {
    const dir = path.join(root, relative(name));
    return observe(() => {
      safeParents(path.join(dir, 'entry'));
      const handle = fs.opendirSync(dir);
      const names = [];
      try {
        for (let entry; (entry = handle.readSync());) {
          requireFact(names.length < 128 && /^[a-f0-9]{64}\.json$/.test(entry.name));
          names.push(entry.name.slice(0, 64));
        }
      } finally { handle.closeSync(); }
      return names.sort();
    });
  }
  return { get, json, proof, receipts, verify: () => checks.forEach(check => check()) };
}

// runtime.event 在普通任务记录和短工单运行目录分流。按派发标识配对，
// 即使同毫秒写入两个文件也不能用行顺序、心跳或单独一条日志推断成功。
function history(files, taskId, dir, records, stage) {
  const pairs = new Map();
  for (const name of [`${dir}/events.jsonl`, `${records}/autopilot-events.jsonl`]) {
    const rows = (files.get(name) ?? '').split(/\r?\n/).filter(Boolean);
    requireFact(rows.length <= 1000);
    for (const row of rows) {
      const e = JSON.parse(row);
      if (!['reserved', 'complete', 'yield', 'fail', 'interrupted'].includes(e.action)) continue;
      requireFact(hash(e.dispatch_id) && (!Object.hasOwn(e, 'task_id') || e.task_id === taskId));
      const pair = pairs.get(e.dispatch_id) ?? {};
      const key = e.action === 'reserved' ? 'start' : 'end';
      requireFact(!pair[key] && text(e.owner));
      pair[key] = e;
      pairs.set(e.dispatch_id, pair);
    }
  }
  requireFact(pairs.size > 0 && pairs.size <= 128);
  requireFact(isDeepStrictEqual(files.receipts(`${dir}/receipts`), [...pairs.keys()].sort()));
  const result = [];
  for (const [dispatch, { start, end }] of pairs) {
    const r = files.json(`${dir}/receipts/${dispatch}.json`);
    requireFact(start && end && r?.task_id === taskId && r.dispatch_id === dispatch &&
      STAGES.includes(r.stage) && start.stage === r.stage && start.owner === r.owner && end.owner === r.owner &&
      ['session', 'command'].includes(start.adapter) && (end.action === 'interrupted' || end.stage === r.stage) &&
      r.outcome === (end.action === 'interrupted' ? 'interrupt' : end.action) && end.evidence === r.evidence &&
      hash(r.worktree_snapshot) && (r.head === null || (text(r.head) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(r.head))));
    const from = time(start.at), to = time(r.at), eventAt = time(end.at);
    requireFact(from <= eventAt && eventAt <= to);
    files.proof(`${records}/${relative(r.evidence)}`, to);
    if (r.outcome === 'yield') {
      units.validate(r.next_unit);
      requireFact(relative(r.next_unit.file) === end.next_unit);
      files.proof(`${records}/${r.next_unit.file}`, to);
    }
    result.push({ from, to, r });
  }
  result.sort((a, b) => a.from - b.from || a.to - b.to);
  for (let i = 1; i < result.length; i++) requireFact(result[i - 1].to <= result[i].from);
  const last = result.at(-1).r;
  requireFact(last.dispatch_id === stage.last_dispatch_id && last.stage === stage.stage && last.owner === stage.owner &&
    last.at === stage.updated_at && last.session_id === stage.last_session_id && last.evidence === stage.evidence);
  return result;
}

function deliveryEvidence(input) {
  const empty = { taskId: '', scene: '', elapsedMinutes: null, recoveryMinutes: null, model: '', routeVerified: false,
    status: '待核实', notes: ['登记、执行权或结果不明，先停手核对原始记录，不可重复派发或写入。'] };
  try {
    const taskId = id(input.taskId);
    requireFact(safeId(taskId));
    checkPublic(taskId);
    empty.taskId = taskId;
    requireFact(typeof input.project === 'string' && !input.project.split(/[\\/]/).includes('..'));
    const project = fs.realpathSync(absolute(input.project, true));
    const files = snapshot(project), dir = `_plan/autopilot/${taskId}`;
    // 只采用核验入口已绑定登记、阶段与平台请求头的事实；不透传诊断、路径、会话或模型描述。
    const report = verifyProject({ project, taskId });
    requireFact(report.state === 'loaded' && report.task?.id === taskId);
    const stage = files.json(`${dir}/stage.json`);
    requireFact(stage?.task_id === taskId && stage.state === report.task.status && stage.stage === report.task.stage);
    if (files.get(`${dir}/window.json`) !== null || stage.state === 'running') {
      return { ...empty, status: '持权待核实', notes: ['窗口仍登记或结果未交接，先停手核实。心跳超时不证明已停写，不重复派发。'] };
    }
    const pointer = files.json(`_plan/active/${taskId}.pointer`);
    const records = `${pointer ? `.worktrees/${taskId}/` : ''}_plan/process/${taskId}`;
    if (pointer) requireFact(pointer.task_id === taskId && pointer.worktree === path.join(project, '.worktrees', taskId) &&
      isDeepStrictEqual(pointer, files.json(`${records}/parallel.json`)) && files.get('_plan/.active_plan')?.trim() !== taskId);
    else requireFact(files.get('_plan/.active_plan')?.trim() === taskId);
    const chain = history(files, taskId, dir, records, stage);
    const { r, to } = chain.at(-1);
    const done = stage.state === 'completed';
    if (done) requireFact(r.outcome === 'complete' && r.head === stage.completed_head && r.worktree_snapshot === stage.completed_worktree);
    else requireFact(stage.state === 'failed' && ['fail', 'interrupt'].includes(r.outcome));
    const result = { ...empty, status: done ? '阶段已完成' : '失败或中断，请停手核实',
      notes: ['仅核对登记、原始事件、回执及证据文件元数据。未重算工作区、核对当前提交或验收正文，不证明交付通过。'] };
    if (done) {
      result.elapsedMinutes = minutes(chain[0].from, to);
      result.notes.push('耗时从最早留存的派发预留至当前阶段完成回执，含等待，不代表完整交付周期、验收用时或人工用时。');
    }
    const raw = files.get(report.modelFile, 2 * 1024 * 1024);
    requireFact(createHash('sha256').update(raw).digest('hex') === report.configHash);
    const doc = JSON.parse(raw.replace(/^\uFEFF/, ''));
    const route = r.effective_route;
    if (report.task.effective && safeId(route?.model) && Object.values(doc.models).some(m =>
      ['executor', 'provider', 'model'].every(key => m[key] === route[key]))) {
      result.model = route.model;
      result.routeVerified = true;
      result.notes.push('模型仅来自本次回执记录的平台请求头，不代表实际调用成功或用量。');
    }
    // 接管时间只保存在活动窗口，交权后不反推。仅计相邻、同阶段、新会话且短单一致的让渡→完成。
    const prev = chain.at(-2)?.r;
    if (done && prev?.outcome === 'yield' && prev.stage === r.stage && prev.next_unit.spec.id === r.unit_id &&
        text(prev.session_id) && text(r.session_id) && prev.owner !== r.owner &&
        chain.slice(0, -1).every(item => item.r.session_id !== r.session_id)) {
      result.recoveryMinutes = minutes(time(prev.at), to);
      result.notes.push('恢复从上次让渡至新会话首个完成回执，含等待；非精确接管时间，不计心跳。');
      const scene = prev.next_unit.spec.launch?.scenario;
      if (r.route_source === 'unit' && safeId(scene) && Object.hasOwn(doc.scenarios, scene)) result.scene = scene;
    }
    if (result.recoveryMinutes === null) result.notes.push('没有可绑定的新会话成功接续记录，恢复耗时未知。');
    if (!result.scene) result.notes.push('缺少历史场景声明，不按当前方案反推。');
    const final = verifyProject({ project, taskId });
    requireFact(final.state === 'loaded' && final.configHash === report.configHash && isDeepStrictEqual(final.task, report.task));
    files.verify();
    return result;
  } catch { return empty; }
}
module.exports = { deliveryEvidence };
