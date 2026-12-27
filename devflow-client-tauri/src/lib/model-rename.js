import { assertId, clone, has, validate, scenarioSelection, compile, MAX_BYTES } from './config-engine.js';

// Only identifiers in schema-defined positions are references. Names, endpoint IDs,
// scenario keys, browser workflows and literal text must never be globally replaced.
export function modelReferences(doc, id) {
  if (!has(doc.models,id)) throw Error('原配置ID不存在');
  const defaults = [], scenarios = [], affected = [];
  for (const [presetId, p] of Object.entries(doc.presets)) {
    if (p.default.tier === id) defaults.push(presetId);
    for (const scene of Object.keys(doc.scenarios)) {
      const own = p.scenarios?.[scene]?.tier;
      if (own === id) scenarios.push({presetId,scene});
      if ((own ?? p.default.tier) !== id) continue;
      const stages = Object.keys(doc.stage_scenarios ?? {}).filter(k => doc.stage_scenarios[k] === scene);
      affected.push({presetId,scene,stages,inherited:!own});
    }
  }
  return { defaults, scenarios, affected, native: !!doc.dsh?.native_reasoning_models?.includes(id) };
}

function sameRoute(before, after, translate) {
  const expected = translate(before.tier);
  if (after.tier !== expected || JSON.stringify({...before,tier:expected}) !== JSON.stringify(after)) {
    throw Error('重命名会改变执行分配，已取消');
  }
}

function resolved(doc,p,scene) {
  try { return scenarioSelection(doc,p,scene); }
  catch (e) {
    // A pre-existing incompatible depth must not hide changes to other routes.
    return {...p.default,...p.scenarios?.[scene],error:e.message};
  }
}

export function renameModels(doc, changes) {
  validate(doc);
  const map = new Map(Object.entries(changes));
  if (!map.size) throw Error('请填写新配置ID');
  const names = new Set();
  for (const [id,to] of map) {
    if (!has(doc.models,id)) throw Error('原配置ID不存在：'+id);
    if (typeof to !== 'string' || !to) throw Error('请填写新配置ID');
    assertId(to,'配置ID');
    if (id===to) throw Error('新旧配置ID相同');
    if (has(doc.models,to) || names.has(to) || to in Object.prototype) throw Error('配置ID已存在或为保留字：'+to);
    names.add(to);
  }
  const translate = id => map.get(id) ?? id;
  const next = clone(doc);
  next.models = Object.fromEntries(Object.entries(next.models).map(([id,m])=>[translate(id),m]));
  for (const p of Object.values(next.presets)) {
    p.default.tier = translate(p.default.tier);
    for (const own of Object.values(p.scenarios ?? {})) {
      if (has(own,'tier')) own.tier = translate(own.tier);
    }
  }
  if (next.dsh?.native_reasoning_models) next.dsh.native_reasoning_models = next.dsh.native_reasoning_models.map(translate);
  validate(next);
  if (new TextEncoder().encode(JSON.stringify(next,null,2)+'\n').length > MAX_BYTES) throw Error('更名后模型表超过大小限制');
  for (const [id,model] of Object.entries(doc.models)) {
    if (JSON.stringify(next.models[translate(id)]) !== JSON.stringify(model)) throw Error('模型参数发生变化');
  }
  for (const [key,p] of Object.entries(doc.presets)) {
    const updated = next.presets[key];
    sameRoute(p.default,updated.default,translate);
    for (const scene of Object.keys(doc.scenarios)) {
      sameRoute(resolved(doc,p,scene), resolved(next,updated,scene), translate);
    }
    // Keep disabled and incomplete presets editable, but never break a usable one.
    try { compile(doc,key); } catch { continue; }
    compile(next,key);
  }
  return next;
}
