import { clone, validate, compile, scenarioSelection, browserRoute, has, removeModel } from './config-engine.js';
import { modelReferences } from './model-rename.js';

function effectiveRoute(doc, presetId, scene) {
  const preset = doc.presets?.[presetId];
  if (!preset) return null;
  const selection = scenarioSelection(doc, preset, scene);
  const model = doc.models?.[selection.tier];
  return { tier: selection.tier, provider: model?.provider ?? null, model: model?.model ?? null,
    reasoning: selection.reasoning ?? model?.reasoning ?? null };
}

export function childPresetAudit(doc) {
  const issues = [];
  const childId = doc.dsh?.child_preset, activeId = doc.active_preset;
  if (!childId || !activeId || !doc.presets?.[childId] || !doc.presets?.[activeId] || childId === activeId) return issues;
  for (const scene of doc.dsh?.scenarios ?? []) {
    if (!doc.scenarios?.[scene]) continue;
    let main, child;
    try { main = effectiveRoute(doc, activeId, scene); child = effectiveRoute(doc, childId, scene); }
    catch { continue; }
    if (!main || !child) continue;
    const label = doc.scenarios[scene].label || scene;
    if (main.tier !== child.tier || main.provider !== child.provider || main.model !== child.model)
      issues.push({ preset: childId, tier: child.tier, scene, code: 'child_model_mismatch', active: true,
        message: `子级方案与活动方案的「${label}」模型不同（${main.provider}/${main.model} → ${child.provider}/${child.model}）` });
    else if (main.reasoning !== child.reasoning)
      issues.push({ preset: childId, tier: child.tier, scene, code: 'child_reasoning_mismatch', active: true,
        message: `子级方案与活动方案的「${label}」推理强度不同（${main.reasoning} → ${child.reasoning}）` });
  }
  return issues;
}

export function alignChildPreset(doc) {
  const next = clone(doc);
  next.dsh = { ...(next.dsh ?? {}), child_preset: next.active_preset };
  return validate(next);
}

export function healthReport(doc) {
  const issues = [];
  const child = doc.dsh?.child_preset;
  function add(preset, tier, code, message, scene = '') {
    issues.push({preset,tier,scene,code,message,active:preset===doc.active_preset || preset===child});
  }
  const presets = Object.entries(doc.presets).map(([id,p])=>{
    const start = issues.length;
    const check = (choice,scene) => {
      const tier = choice.tier, m = doc.models[tier];
      if (!m?.enabled) {add(id,tier,'disabled','模型已停用',scene);return;}
      if (choice.team && m.executor !== 'dsh') add(id,tier,'team','团队策略需要原生执行工具',scene);
      const level = choice.reasoning ?? m.reasoning;
      if (level && m.supported_reasoning && !m.supported_reasoning.includes(level)) add(id,tier,'depth','不支持推理强度 '+level,scene);
    };
    check(p.default,'');
    for (const [scene, config] of Object.entries(doc.scenarios)) {
      const own = p.scenarios?.[scene];
      let selection;
      try {selection=scenarioSelection(doc,p,scene);} catch(e) {
        add(id,own?.tier ?? p.default.tier,'depth',e.message,scene);continue;
      }
      const tier=selection.tier, model=doc.models[tier];
      if (own && Object.keys(own).length && (own.tier || model?.enabled)) check(selection,scene);
      if (!model?.enabled) continue;
      const browser = scene==='browser_operation' && config.browser?.mode==='subagent';
      if (browser) {try {browserRoute(doc,id);} catch(e) {add(id,tier,'browser',e.message,scene);}}
      if ((browser || config.required_capabilities?.includes('vision')) && !model.supports_vision)
        add(id,tier,'vision',browser?'未声明图像识别，无法确认截图验收能力':'场景需要图像识别，模型未声明支持',scene);
      if (id===child && doc.dsh.scenarios.includes(scene) && model.executor!=='dsh' && (selection.reasoning || model.reasoning) && !doc.dsh.native_reasoning_models?.includes(tier))
        add(id,tier,'native','外部子任务不支持逐任务强度，请先核对原生强度设置',scene);
    }
    let reason = '';
    try {compile(doc,id);} catch(e) {reason=e.message;}
    return {id, label:p.label, reason, ready:!reason, active:id===doc.active_preset || id===doc.dsh?.child_preset, count:issues.length-start};
  });
  issues.push(...childPresetAudit(doc));
  return {presets,issues};
}

// Never silently erase a scene override or copy native-effort consent to a new tool.
export function planModelChange(doc, id, {action='replace', target, retire=[], protectedPreset, entry}={}) {
  if (!['replace','disable','delete'].includes(action) || !has(doc.models,id)) throw Error('操作或模型无效');
  const next = clone(doc);
  for (const key of retire) {
    const p = next.presets[key];
    if (!has(next.presets,key) || p.default.tier!==id || doc.active_preset===key || doc.dsh?.child_preset===key || key===protectedPreset)
      throw Error('不得移除活动、子任务、项目关联或不相关的方案：'+key);
    delete next.presets[key];
  }
  const refs = modelReferences(next,id);
  if (refs.defaults.length || refs.scenarios.length || action==='replace') {
    if (target===id || !has(next.models,target) || !next.models[target].enabled) throw Error('请选择已启用的替代模型');
    if (action==='replace' && !refs.defaults.length && !refs.scenarios.length) throw Error('没有可改派的分配');
    for (const key of refs.defaults) next.presets[key].default.tier=target;
    for (const {presetId,scene} of refs.scenarios) next.presets[presetId].scenarios[scene].tier=target;
  }
  if (action==='disable') next.models[id]={...(entry ?? next.models[id]),enabled:false};
  const changed=action==='delete' ? removeModel(next,id) : validate(next);
  const before=healthReport(doc), after=healthReport(changed);
  // 只拦「新增」的失败类型；历史方案已有的同类问题不因改派换了个档位而重复阻断。
  const signature = r=>JSON.stringify([r.preset,r.scene,r.code]);
  const prior=new Set(before.issues.map(signature));
  const added=after.issues.find(item=>!prior.has(signature(item)));
  if (added) throw Error(`${changed.presets[added.preset].label} · ${changed.scenarios[added.scene]?.label ?? '默认分配'}：${added.message}`);
  const broken=after.presets.find(p=>!p.ready && before.presets.some(q=>q.id===p.id && q.ready));
  if (broken) throw Error(broken.reason);
  return {doc:changed,refs,after};
}
