'use strict';
import { compile, scenarioSelection } from './config-engine.js';
import { childPresetAudit } from './model-health.js';

const MARKER_RE = /MARKER=(DF_PROBE_[A-Z0-9_]+)/;
const HEX = /^[a-z0-9_-]+$/i;

function effectiveRoute(doc, selection) {
  const model = doc.models?.[selection.tier];
  if (!model?.enabled) return null;
  return { tier: selection.tier, provider: model.provider, model: model.model,
    reasoning: selection.reasoning ?? model.reasoning ?? null };
}

function authorized(entry, allowedModels) {
  if (!Array.isArray(allowedModels)) return { ok: false, reason: '缺少子智能体允许模型列表' };
  const hit = allowedModels.some(item => item?.provider === entry.provider && item?.model === entry.model);
  return hit ? { ok: true, reason: '' } : { ok: false, reason: '模型不在 DSH 子智能体允许列表：' + entry.provider + '/' + entry.model };
}

export function buildProbePlan(doc, allowedModels) {
  const compiled = compile(doc);
  const preset = doc.presets[compiled.preset];
  const seen = new Map(), probes = [];
  for (const id of Object.keys(doc.scenarios)) {
    const selection = scenarioSelection(doc, preset, id);
    const route = effectiveRoute(doc, selection);
    if (!route) throw Error('场景 ' + id + ' 选中未启用模型，无法生成探针');
    const key = [route.provider, route.model, route.reasoning ?? ''].join('|');
    if (seen.has(key)) { seen.get(key).scenarios.push(id); continue; }
    const tier = String(route.tier || 'tier').replace(/[^A-Z0-9_]/gi, '_').toUpperCase();
    const effort = String(route.reasoning || 'default').replace(/[^A-Z0-9_]/gi, '_').toUpperCase();
    let marker = 'DF_PROBE_' + tier + '_' + effort;
    for (let n = 2; probes.some(p => p.marker === marker); n++) marker = 'DF_PROBE_' + tier + '_' + effort + '_' + n;
    const auth = authorized(route, allowedModels);
    const probe = { marker, mode: 'explicit', scenarios: [id], expected: route, authorized: auth.ok, reason: auth.reason };
    seen.set(key, probe); probes.push(probe);
  }
  probes.push({ marker: 'DF_PROBE_DEFAULT', mode: 'no_route', scenarios: [], expected: null, authorized: true, reason: '默认对照：不传路由参数' });
  const explicit = probes.filter(p => p.mode === 'explicit');
  return { preset: compiled.preset, child_preset: doc.dsh?.child_preset ?? null,
    childIssues: childPresetAudit(doc), probes,
    summary: { total: probes.length, explicit: explicit.length,
      authorized: explicit.filter(p => p.authorized).length,
      unauthorized: explicit.filter(p => !p.authorized).length } };
}

export function decodeReceipt(raw) {
  const text = typeof raw === 'string' ? raw : '';
  if (text.length > 512 * 1024) return null;
  const marker = MARKER_RE.exec(text)?.[1] ?? null;
  let data;
  if (!marker || !HEX.test(marker)) return null;
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { data = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  const last = data?.record?.rows?.modelSelection?.val?.lastUsed
    ?? data?.modelSelection?.lastUsed ?? null;
  if (!last || typeof last.provider !== 'string' || typeof last.model !== 'string') return null;
  return { marker, actual: { provider: last.provider, model: last.model,
    reasoningEffort: typeof last.reasoningEffort === 'string' ? last.reasoningEffort : null } };
}

export function matchReceipts(plan, receipts) {
  const byMarker = new Map();
  for (const r of receipts ?? []) if (r?.marker && !byMarker.has(r.marker)) byMarker.set(r.marker, r);
  const rows = plan.probes.map(probe => {
    const receipt = byMarker.get(probe.marker) ?? null;
    if (!receipt) return { marker: probe.marker, status: 'missing', expected: probe.expected, actual: null };
    if (probe.mode === 'no_route')
      return { marker: probe.marker, status: 'observed', expected: null, actual: receipt.actual };
    const exp = probe.expected, act = receipt.actual;
    const ok = exp.provider === act.provider && exp.model === act.model &&
      (!exp.reasoning || exp.reasoning === act.reasoningEffort);
    return { marker: probe.marker, status: ok ? 'pass' : 'fail', expected: exp, actual: act };
  });
  const count = status => rows.filter(r => r.status === status).length;
  const explicit = rows.filter(r => r.expected);
  return { preset: plan.preset, child_preset: plan.child_preset, rows,
    summary: { total: rows.length, pass: count('pass'), fail: count('fail'),
      missing: count('missing'), observed: count('observed'),
      passRate: explicit.length ? count('pass') / explicit.length : 0,
      defaultModel: rows.find(r => r.marker === 'DF_PROBE_DEFAULT')?.actual ?? null } };
}
