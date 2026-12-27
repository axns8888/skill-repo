// Core configuration engine shared by the Vue UI and Node tests.
// Mirrors the live configuration contract of model-page.cjs / model-config.cjs / launch-policy.cjs.

export const STAGES = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'conductor'];
export const MAX_BYTES = 128 * 1024;
export const EXECUTORS = ['codex', 'claude', 'dsh'];
export const MODEL_CAPABILITIES = ['coding', 'reasoning', 'search', 'writing', 'review'];
export const SCENARIO_CAPABILITIES = ['coding', 'reasoning', 'vision', 'search', 'writing', 'review'];
export const REQUIRED_SCENARIOS = ['planning', 'implementation', 'simple_execution'];
export const TOP_KEYS = ['version', 'description', 'notes', 'active_preset', 'models', 'scenarios', 'stage_scenarios', 'presets', 'dsh'];
export const MODEL_KEYS = ['label', 'description', 'enabled', 'executor', 'provider', 'model', 'reasoning', 'supported_reasoning', 'supports_vision', 'strengths', 'strengths_description'];
export const SCENARIO_KEYS = ['label', 'description', 'required_capabilities'];
export const PRESET_KEYS = ['label', 'description', 'use_case', 'default', 'scenarios'];
export const TEAM_KEYS = ['enabled', 'max_members', 'mode', 'worktree'];
export const SELECTION_KEYS = ['tier', 'team', 'reasoning'];
export const DSH_KEYS = ['child_preset', 'scenarios', 'native_reasoning_models'];
export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

export const clone = value => JSON.parse(JSON.stringify(value));
export const keysOf = value => Object.keys(value ?? {});
export const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj ?? {}, key);

function assertKeys(value, allowed, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(label + ' 需要对象');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw Error(label + '.' + key + ' 未知字段');
}
function assertText(value, label, limit = 2000) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\r\n\0]/.test(value)) throw Error(label + ' 需要有界单行文本');
}
function assertCapabilities(value, allowed, label) {
  if (!Array.isArray(value) || value.length > allowed.length || new Set(value).size !== value.length || value.some(item => !allowed.includes(item))) throw Error(label + ' 能力列表无效');
}
function assertDictionary(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(label + ' 需要对象');
  const names = Object.keys(value);
  if (!names.length || names.length > 64) throw Error(label + ' 需要 1–64 项');
  for (const name of names) if (!ID_PATTERN.test(name)) throw Error(label + ' 名称无效：' + name);
}
function assertExecutor(value) {
  if (value !== undefined && !EXECUTORS.includes(value)) throw Error('executor 需要 codex、claude 或 dsh');
}
function routeOf(entry) {
  return Object.fromEntries(['executor', 'provider', 'model', 'reasoning'].filter(key => entry[key] !== undefined).map(key => [key, entry[key]]));
}
function assertRoute(value, label) {
  assertKeys(value, ['executor', 'provider', 'model', 'reasoning'], label);
  assertExecutor(value.executor);
  for (const key of ['provider', 'model']) if (typeof value[key] !== 'string' || !value[key].trim() || /[<>]/.test(value[key])) throw Error(label + '.' + key + ' 必须为实际路由');
  for (const key of ['provider', 'model', 'reasoning']) if (value[key] !== undefined && (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 256 || /[\r\n\0]/.test(value[key]))) throw Error(label + '.' + key + ' 无效');
  return value;
}
function assertTeam(value, label) {
  assertKeys(value, TEAM_KEYS, label);
  if (value.worktree !== undefined && typeof value.worktree !== 'boolean') throw Error(label + '.worktree 必须为布尔值');
  if (typeof value.enabled !== 'boolean') throw Error(label + '.enabled 必须为布尔值');
  if (value.mode !== undefined && (!value.enabled || !['subagent', 'team'].includes(value.mode))) throw Error(label + '.mode 仅在启用时允许 subagent/team');
  if (value.mode === 'subagent' && value.max_members !== undefined) throw Error(label + '.max_members 仅实验性Team支持');
  if (value.max_members !== undefined && (!Number.isSafeInteger(value.max_members) || value.max_members < 1 || value.max_members > 32 || !value.enabled)) throw Error(label + '.max_members 仅在启用时允许 1–32 的整数');
}
function assertSelection(value, models, label) {
  assertKeys(value, SELECTION_KEYS, label);
  if (value.tier !== undefined && !has(models, value.tier)) throw Error(label + '.tier 必须引用已配置模型档位');
  if (value.team !== undefined) assertTeam(value.team, label + '.team');
  if (value.reasoning !== undefined) {
    assertText(value.reasoning, label + '.reasoning', 256);
    const model = value.tier ? models[value.tier] : null;
    if (model && Array.isArray(model.supported_reasoning) && !model.supported_reasoning.includes(value.reasoning)) throw Error(label + '.reasoning 不在模型「' + model.label + '」声明的可选推理深度中');
  }
}
function assertBrowserScene(value, label) {
  assertKeys(value, ['mode', 'workflow'], label);
  if (!['direct', 'subagent', 'workflow'].includes(value.mode)) throw Error(label + '.mode 需要 direct、subagent 或 workflow');
  if (value.mode === 'workflow') assertText(value.workflow, label + '.workflow', 128);
  else if (value.workflow !== undefined) throw Error(label + '.workflow 仅在 workflow 模式可用');
}

export function validate(doc) {
  assertKeys(doc, TOP_KEYS, 'model_config');
  if (doc.version !== 1) throw Error('model_config.version 必须为 1');
  if (doc.description !== undefined) assertText(doc.description, 'description');
  if (doc.notes !== undefined) {
    if (!Array.isArray(doc.notes) || doc.notes.length > 16) throw Error('notes 需要最多16条文本');
    doc.notes.forEach((value, index) => assertText(value, 'notes[' + index + ']'));
  }
  assertDictionary(doc.models, 'models');
  assertDictionary(doc.scenarios, 'scenarios');
  assertDictionary(doc.presets, 'presets');
  for (const [id, entry] of Object.entries(doc.models)) {
    assertKeys(entry, MODEL_KEYS, 'models.' + id);
    if (entry.supported_reasoning !== undefined) {
      const values = entry.supported_reasoning;
      if (!Array.isArray(values) || values.length > 32 || new Set(values).size !== values.length) throw Error('models.' + id + '.supported_reasoning 需要不重复的强度列表');
      values.forEach(value => assertText(value, 'models.' + id + '.supported_reasoning', 256));
    }
    if (entry.strengths !== undefined) assertCapabilities(entry.strengths, MODEL_CAPABILITIES, 'models.' + id + '.strengths');
    if (entry.strengths_description !== undefined) assertText(entry.strengths_description, 'models.' + id + '.strengths_description');
    if (entry.supports_vision !== undefined && typeof entry.supports_vision !== 'boolean') throw Error('models.' + id + '.supports_vision 需要 true/false');
    assertText(entry.label, 'models.' + id + '.label', 128);
    if (entry.description !== undefined) assertText(entry.description, 'models.' + id + '.description');
    if (typeof entry.enabled !== 'boolean') throw Error('models.' + id + '.enabled 需要 true/false');
    if (!entry.executor) throw Error('models.' + id + '.executor 不能为空');
    assertExecutor(entry.executor);
    if (entry.enabled) assertRoute(routeOf(entry), 'models.' + id);
    else for (const key of ['provider', 'model', 'reasoning']) if (entry[key] !== undefined && (typeof entry[key] !== 'string' || entry[key].length > 256 || /[\r\n\0]/.test(entry[key]))) throw Error('models.' + id + '.' + key + ' 无效');
  }
  for (const [id, scenario] of Object.entries(doc.scenarios)) {
    assertKeys(scenario, [...SCENARIO_KEYS, ...(id === 'browser_operation' ? ['browser'] : [])], 'scenarios.' + id);
    if (scenario.required_capabilities !== undefined) assertCapabilities(scenario.required_capabilities, SCENARIO_CAPABILITIES, 'scenarios.' + id + '.required_capabilities');
    assertText(scenario.label, 'scenarios.' + id + '.label', 128);
    assertText(scenario.description, 'scenarios.' + id + '.description');
    if (id === 'browser_operation' && scenario.browser !== undefined) assertBrowserScene(scenario.browser, 'scenarios.browser_operation.browser');
  }
  for (const id of REQUIRED_SCENARIOS) if (!has(doc.scenarios, id)) throw Error('缺少必备场景：' + id);
  assertKeys(doc.stage_scenarios, STAGES, 'stage_scenarios');
  for (const [stage, scenario] of Object.entries(doc.stage_scenarios)) if (!has(doc.scenarios, scenario)) throw Error('stage_scenarios.' + stage + ' 引用了不存在的场景');
  for (const [id, preset] of Object.entries(doc.presets)) {
    assertKeys(preset, PRESET_KEYS, 'presets.' + id);
    assertText(preset.label, 'presets.' + id + '.label', 128);
    assertText(preset.description, 'presets.' + id + '.description');
    if (preset.use_case !== undefined) assertText(preset.use_case, 'presets.' + id + '.use_case');
    assertSelection(preset.default, doc.models, 'presets.' + id + '.default');
    if (!preset.default.tier) throw Error('presets.' + id + '.default.tier 必填');
    assertKeys(preset.scenarios ?? {}, keysOf(doc.scenarios), 'presets.' + id + '.scenarios');
    for (const [scenario, selection] of Object.entries(preset.scenarios ?? {})) assertSelection(selection, doc.models, 'presets.' + id + '.' + scenario);
  }
  if (typeof doc.active_preset !== 'string' || !has(doc.presets, doc.active_preset)) throw Error('active_preset 必须引用已列出的预设');
  if (doc.dsh !== undefined) {
    assertKeys(doc.dsh, DSH_KEYS, 'dsh');
    if (!has(doc.presets, doc.dsh.child_preset)) throw Error('dsh.child_preset 必须引用已登记预设');
    if (!Array.isArray(doc.dsh.scenarios) || !doc.dsh.scenarios.length || new Set(doc.dsh.scenarios).size !== doc.dsh.scenarios.length || doc.dsh.scenarios.some(id => !has(doc.scenarios, id))) throw Error('dsh.scenarios 需要不重复的已登记场景');
    const native = doc.dsh.native_reasoning_models ?? [];
    if (!Array.isArray(native) || new Set(native).size !== native.length || native.some(id => !doc.models[id] || !['codex', 'claude'].includes(doc.models[id].executor))) throw Error('dsh.native_reasoning_models 只能引用 Codex/Claude Code 模型');
  }
  return doc;
}

export function parse(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > MAX_BYTES) throw Error('模型配置文件缺失或超过128 KiB');
  let doc;
  try { doc = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw Error('模型配置文件不是有效 JSON'); }
  return validate(doc);
}

export function scenarioSelection(doc, preset, id) {
  const own = preset.scenarios?.[id] ?? {}, result = { ...preset.default, ...own };
  if (own.team && own.team.worktree === undefined && preset.default.team?.worktree !== undefined) result.team = { ...own.team, worktree: preset.default.team.worktree };
  if (own.tier && doc.models[own.tier]?.executor !== 'dsh' && !has(own, 'team')) delete result.team;
  const model = doc.models[result.tier];
  if (model && Array.isArray(model.supported_reasoning) && result.reasoning !== undefined && !model.supported_reasoning.includes(result.reasoning)) {
    if (own.reasoning !== undefined || preset.default.reasoning === undefined) throw Error('场景 ' + id + ' 的推理深度不在所选模型「' + model.label + '」声明的可选推理深度中');
    delete result.reasoning;
  }
  return result;
}

export function compile(doc, presetId = doc.active_preset, includeChildren = true) {
  validate(doc);
  if (!has(doc.presets, presetId)) throw Error('未知预设：' + presetId);
  const preset = doc.presets[presetId], scenarios = {};
  function ready(selection, label) {
    if (!doc.models[selection.tier]?.enabled) throw Error(label + ' 使用的模型 ' + selection.tier + ' 尚未启用；先填写准确渠道/模型并设置 enabled=true');
    const requiredExecutor = { codex_only: 'codex', claude_only: 'claude' }[presetId];
    if (requiredExecutor && doc.models[selection.tier].executor !== requiredExecutor) throw Error(label + ' 与应用方式不匹配，需要 ' + requiredExecutor + ' 执行工具');
    if (selection.team && doc.models[selection.tier].executor !== 'dsh') throw Error(label + ' 的团队策略需要 DSH 模型');
    return selection;
  }
  ready(preset.default, '预设 ' + presetId);
  for (const scenario of keysOf(doc.scenarios)) scenarios[scenario] = ready(scenarioSelection(doc, preset, scenario), '场景 ' + scenario);
  return {
    ...(includeChildren && doc.dsh ? { dsh_children: children(doc) } : {}),
    models: Object.fromEntries(Object.entries(doc.models).filter(([, model]) => model.enabled).map(([id, model]) => [id, routeOf(model)])),
    tiers: Object.fromEntries(Object.entries(doc.stage_scenarios).map(([stage, scenario]) => [stage, scenarios[scenario].tier])),
    scenarios, stage_scenarios: doc.stage_scenarios, catalog_default: preset.default, preset: presetId
  };
}

export function children(doc) {
  const preset = doc.presets[doc.dsh.child_preset];
  return { version: 1, preset: doc.dsh.child_preset, scenes: doc.dsh.scenarios.map(scenario => {
    const selection = scenarioSelection(doc, preset, scenario), model = doc.models[selection.tier];
    if (!model?.enabled) throw Error('DSH子级场景 ' + scenario + ' 使用的模型尚未启用');
    return { scenario, tier: selection.tier, route: { ...routeOf(model), ...(selection.reasoning ? { reasoning: selection.reasoning } : {}) }, native_reasoning: (doc.dsh.native_reasoning_models ?? []).includes(selection.tier) };
  }) };
}

function paths(model, team) {
  return { dsh_standalone: model.executor === 'dsh', dsh_direct: model.executor === 'dsh',
    dsh_automatic_handoff: model.executor === 'dsh', dsh_entry_required: model.executor === 'dsh' };
}

export function preview(doc, presetId = doc.active_preset, scenario) {
  const compiled = compile(doc, presetId);
  if (!has(compiled.scenarios, scenario)) throw Error('未知场景：' + scenario);
  const selection = compiled.scenarios[scenario], model = compiled.models[selection.tier];
  return { preset: compiled.preset, scenario, label: doc.scenarios[scenario].label, tier: selection.tier,
    route: { ...model, ...(selection.reasoning ? { reasoning: selection.reasoning } : {}) }, team: selection.team ?? null, paths: paths(model, selection.team) };
}

export function browserRoute(doc, presetId = doc.active_preset) {
  validate(doc);
  if (!doc.scenarios.browser_operation) throw Error('模型表缺少「浏览器操作」场景（browser_operation）');
  const preset = doc.presets[presetId];
  if (!preset) throw Error('未知模型方案：' + presetId);
  const explicit = preset.scenarios?.browser_operation?.tier, tier = explicit ?? preset.default.tier, model = doc.models[tier];
  const suffix = '（browser_operation / dsh）';
  if (!model) throw Error('浏览器操作场景尚未解析到模型：请给该场景显式分配模型，或为当前方案设置默认模型' + suffix);
  if (!model.enabled) throw Error('浏览器操作场景选中的模型「' + model.label + '」尚未启用，请启用该模型或改选已启用的原生执行器模型' + suffix);
  if (!model.provider?.trim() || !model.model?.trim()) throw Error('浏览器操作场景选中的模型「' + model.label + '」缺少供应商编号或模型编号，请补全或改选原生执行器模型' + suffix);
  if (model.executor !== 'dsh') {
    const labels = { codex: '代码执行器', claude: 'Claude 代码执行器' };
    throw Error('浏览器操作场景已分配模型「' + model.label + '」，但其执行器是「' + (labels[model.executor] ?? model.executor) + '」；浏览器子智能体只能使用原生执行器模型，请改选原生执行器模型或继承原生执行器默认模型' + suffix);
  }
  const reasoning = preset.scenarios?.browser_operation?.reasoning ?? preset.default.reasoning ?? model.reasoning;
  if (reasoning && Array.isArray(model.supported_reasoning) && !model.supported_reasoning.includes(reasoning)) throw Error('浏览器操作场景的推理深度不在所选模型「' + model.label + '」声明的可选推理深度中' + suffix);
  return { tier, model, inherited: !explicit, reasoning };
}

export function inspect(doc) {
  validate(doc);
  const presets = Object.entries(doc.presets).map(([id, preset]) => {
    try { compile(doc, id); return { id, label: preset.label, description: preset.description, ready: true }; }
    catch (error) { return { id, label: preset.label, description: preset.description, ready: false, reason: error.message }; }
  });
  const activeReady = presets.find(preset => preset.id === doc.active_preset)?.ready ?? false;
  return { active_preset: doc.active_preset, ready: activeReady,
    models: Object.entries(doc.models).map(([id, model]) => ({ id, ...model })), presets,
    scenarios: Object.entries(doc.scenarios).map(([id, scenario]) => ({ id, ...scenario,
      stages: Object.entries(doc.stage_scenarios).filter(([, value]) => value === id).map(([stage]) => stage),
      ...(activeReady ? { selection: preview(doc, doc.active_preset, id) } : {}) })),
    availability: 'enabled_by_user_only; model access and billing are not probed' };
}

// --- Pure flexible-management mutations (return a new validated doc) ---

export function assertId(id, label = 'ID') {
  if (!ID_PATTERN.test(id)) throw Error(label + ' 需以小写字母开头，仅含小写字母、数字、下划线或连字符（最长64字符）');
}
export function upsertModel(doc, id, entry) {
  const next = clone(doc); assertId(id, '模型 ID');
  next.models[id] = { ...(next.models[id] ?? {}), ...entry };
  return validate(next);
}
export function removeModel(doc, id) {
  const next = clone(doc);
  if (!has(next.models, id)) throw Error('模型不存在：' + id);
  delete next.models[id];
  for (const preset of Object.values(next.presets)) {
    if (preset.default.tier === id) throw Error('模型 ' + id + ' 仍被预设默认分配使用，请先改派');
    for (const [scene, selection] of Object.entries(preset.scenarios ?? {})) if (selection.tier === id) throw Error('场景 ' + scene + ' 仍引用该模型，请先改派');
  }
  if (next.dsh) next.dsh.native_reasoning_models = (next.dsh.native_reasoning_models ?? []).filter(item => item !== id);
  return validate(next);
}
export function duplicateModel(doc, fromId, toId, label) {
  if (!has(doc.models, fromId)) throw Error('模型不存在：' + fromId);
  assertId(toId, '模型 ID');
  if (has(doc.models, toId)) throw Error('模型 ID 已存在：' + toId);
  const next = clone(doc);
  next.models[toId] = { ...clone(doc.models[fromId]), label, enabled: false };
  return validate(next);
}
export function upsertScenario(doc, id, entry) {
  const next = clone(doc); assertId(id, '场景 ID');
  if (has(next.scenarios, id)) next.scenarios[id] = { ...next.scenarios[id], ...entry };
  else next.scenarios[id] = { label: entry.label ?? id, description: entry.description ?? '', ...entry };
  return validate(next);
}
export function removeScenario(doc, id) {
  const next = clone(doc);
  if (!has(next.scenarios, id)) throw Error('场景不存在：' + id);
  if (REQUIRED_SCENARIOS.includes(id)) throw Error('必备场景不可删除：' + id);
  delete next.scenarios[id];
  for (const preset of Object.values(next.presets)) delete preset.scenarios?.[id];
  for (const [stage, scene] of Object.entries(next.stage_scenarios)) if (scene === id) delete next.stage_scenarios[stage];
  if (next.dsh) next.dsh.scenarios = next.dsh.scenarios.filter(item => item !== id);
  return validate(next);
}
export function duplicateScenario(doc, fromId, toId, label) {
  if (!has(doc.scenarios, fromId)) throw Error('场景不存在：' + fromId);
  assertId(toId, '场景 ID');
  if (has(doc.scenarios, toId)) throw Error('场景 ID 已存在：' + toId);
  const next = clone(doc);
  next.scenarios[toId] = { ...clone(doc.scenarios[fromId]), label };
  return validate(next);
}
export function upsertPreset(doc, id, entry) {
  const next = clone(doc); assertId(id, '预设 ID');
  if (has(next.presets, id)) next.presets[id] = { ...next.presets[id], ...entry };
  else next.presets[id] = { label: entry.label ?? id, description: '', default: { tier: entry.default?.tier ?? Object.keys(next.models)[0] }, scenarios: {}, ...entry };
  return validate(next);
}
export function removePreset(doc, id) {
  const next = clone(doc);
  if (!has(next.presets, id)) throw Error('预设不存在：' + id);
  if (keysOf(next.presets).length <= 1) throw Error('至少保留一个模型方案');
  delete next.presets[id];
  if (next.active_preset === id) next.active_preset = keysOf(next.presets)[0];
  if (next.dsh?.child_preset === id) next.dsh.child_preset = next.active_preset;
  return validate(next);
}
export function duplicatePreset(doc, fromId, toId, label) {
  if (!has(doc.presets, fromId)) throw Error('预设不存在：' + fromId);
  assertId(toId, '预设 ID');
  if (has(doc.presets, toId)) throw Error('预设 ID 已存在：' + toId);
  const next = clone(doc);
  next.presets[toId] = { ...clone(doc.presets[fromId]), label };
  return validate(next);
}
export function setActivePreset(doc, id) {
  const next = clone(doc);
  if (!has(next.presets, id)) throw Error('预设不存在：' + id);
  next.active_preset = id;
  return validate(next);
}
export function setStageScenario(doc, stage, scenario) {
  if (!STAGES.includes(stage)) throw Error('未知阶段：' + stage);
  const next = clone(doc);
  if (!scenario) delete next.stage_scenarios[stage];
  else next.stage_scenarios[stage] = scenario;
  return validate(next);
}
export const STANDARD_LEVELS = ['low', 'medium', 'high', 'xhigh'];
export function reasoningChoices(model) {
  return [...new Set(model.supported_reasoning ?? [...STANDARD_LEVELS, ...(model.reasoning ? [model.reasoning] : [])])];
}
export function capabilitySelection(model) {
  return [...(model.strengths ?? []), ...(model.supports_vision ? ['vision'] : [])];
}
export function withCapabilities(model, selected) {
  return { ...model, strengths: MODEL_CAPABILITIES.filter(key => selected.includes(key)),
    supports_vision: selected.includes('vision') };
}

// A missing tier follows future default changes; never pin the current model as a copy.
export function changeScenarioModel(doc, presetId, ids, tier) {
  const next = clone(doc), preset = next.presets[presetId];
  if (!preset) throw Error('方案不存在');
  const target = next.models[tier || preset.default.tier];
  if (!target) throw Error('模型不存在');
  const cleared = [];
  for (const id of ids) {
    if (!has(next.scenarios, id)) throw Error('场景不存在：' + id);
    const selection = preset.scenarios?.[id] ?? {};
    if (selection.team && target.executor !== 'dsh') throw Error(`「${next.scenarios[id].label}」有独立团队策略，请先选择 DSH 模型或调整该策略。`);
    if (tier) selection.tier = tier; else delete selection.tier;
    if (selection.reasoning && target.supported_reasoning && !target.supported_reasoning.includes(selection.reasoning)) {
      delete selection.reasoning; cleared.push(id);
    }
    if (Object.keys(selection).length) (preset.scenarios ??= {})[id] = selection;
    else if (preset.scenarios) delete preset.scenarios[id];
  }
  return { doc:validate(next), cleared };
}

export function setScenarioSelection(doc, presetId, scenarioId, selection) {
  const next = clone(doc);
  if (!has(next.presets, presetId)) throw Error('预设不存在：' + presetId);
  if (!has(next.scenarios, scenarioId)) throw Error('场景不存在：' + scenarioId);
  next.presets[presetId].scenarios ??= {};
  if (!selection || Object.keys(selection).length === 0) delete next.presets[presetId].scenarios[scenarioId];
  else next.presets[presetId].scenarios[scenarioId] = selection;
  return validate(next);
}
export function setDefaultSelection(doc, presetId, selection) {
  const next = clone(doc);
  if (!has(next.presets, presetId)) throw Error('预设不存在：' + presetId);
  next.presets[presetId].default = selection;
  return validate(next);
}
export function updateDsh(doc, patch) {
  const next = clone(doc);
  next.dsh = { ...(next.dsh ?? { child_preset: next.active_preset, scenarios: [], native_reasoning_models: [] }), ...patch };
  return validate(next);
}
export function updateMeta(doc, patch) {
  const next = clone(doc);
  if (patch.description !== undefined) { assertText(patch.description, 'description'); next.description = patch.description; }
  if (patch.notes !== undefined) next.notes = patch.notes;
  return validate(next);
}
export function summarizeDiff(before, after) {
  const changes = [];
  const sections = ['models', 'scenarios', 'presets'];
  for (const section of sections) {
    const a = before[section] ?? {}, b = after[section] ?? {};
    for (const id of new Set([...keysOf(a), ...keysOf(b)])) {
      if (!has(a, id)) changes.push(section + ' + ' + id);
      else if (!has(b, id)) changes.push(section + ' - ' + id);
      else if (JSON.stringify(a[id]) !== JSON.stringify(b[id])) changes.push(section + ' ~ ' + id);
    }
  }
  for (const key of ['active_preset', 'stage_scenarios', 'dsh', 'description', 'notes']) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) changes.push(key);
  }
  return changes;
}
