// Template difference engine ported from skills/axns-devflow/scripts/lib/model-template.cjs
const ABSENT = Symbol('absent');
const same = (a, b) => a === b || (a !== ABSENT && b !== ABSENT && JSON.stringify(a) === JSON.stringify(b));
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => object(value) && Object.hasOwn(value, key) ? value[key] : ABSENT;

export function differences(doc, next, base = ABSENT) {
  const entries = [];
  function walk(current, incoming, previous, keys) {
    if (same(current, incoming)) return;
    if (incoming === ABSENT) {
      if (current !== ABSENT && previous !== ABSENT) entries.push({ path: keys, kind: 'removed', selectable: false, current, note: '模板已移除此项，保留项目配置' });
      return;
    }
    if (object(current) && object(incoming)) {
      const names = new Set([...Object.keys(incoming), ...(object(previous) ? Object.keys(previous) : [])]);
      for (const key of names) walk(own(current, key), own(incoming, key), own(previous, key), [...keys, key]);
      return;
    }
    const protectedKey = keys.length === 1 && ['version', 'active_preset'].includes(keys[0]);
    const kind = protectedKey ? 'customized' : current === ABSENT && previous === ABSENT ? 'added' : previous === ABSENT ? 'conflict' : same(previous, incoming) ? 'customized' : same(current, previous) ? 'updated' : 'conflict';
    entries.push({ path: keys, kind, selectable: !protectedKey,
      ...(current === ABSENT ? {} : { current }), incoming,
      ...(previous === ABSENT ? {} : { previous }),
      ...(protectedKey ? { note: '保留项目当前版本及活动预设' } : {}) });
  }
  walk(doc, next, base, []);
  return entries;
}

export function preview(doc, templateDoc, source = 'personal', baseline = null, meta = {}) {
  const base = baseline ?? ABSENT;
  const entries = differences(doc, templateDoc, base).map(entry => ({ ...entry, key: JSON.stringify(entry.path) }));
  const counts = {};
  for (const entry of entries) counts[entry.kind] = (counts[entry.kind] ?? 0) + 1;
  return { template: { source, label: source === 'personal' ? '常用模板' : '通用模板', version: meta.version ?? '1.0.0-rc.13', revision: meta.revision ?? '' },
    state_revision: meta.stateRevision ?? 'missing', last_sync: meta.lastSync ?? null, entries, counts };
}

export function apply(doc, previewResult, keys) {
  const entries = new Map(previewResult.entries.filter(e => e.selectable).map(e => [e.key, e]));
  const merged = JSON.parse(JSON.stringify(doc));
  for (const key of keys) {
    const entry = entries.get(key);
    if (!entry) throw Error('所选模板差异已失效，请重新检查');
    let target = merged;
    for (const part of entry.path.slice(0, -1)) {
      if (!Object.hasOwn(target, part) || !object(target[part])) throw Error('模板目标结构已变化');
      target = target[part];
    }
    target[entry.path.at(-1)] = JSON.parse(JSON.stringify(entry.incoming));
  }
  return merged;
}

export const templateFields = { models: '模型', scenarios: '场景', presets: '预设', stage_scenarios: '阶段', label: '名称', description: '说明', strengths_description: '擅长范围', strengths: '擅长能力', required_capabilities: '能力要求', supports_vision: '图像识别', enabled: '启用', executor: '模型执行器', provider: '供应商 ID', model: '模型ID', reasoning: '默认强度', supported_reasoning: '可选强度', default: '默认分配', tier: '模型配置', active_preset: '当前活动预设', notes: '备注', version: '配置版本' };
export const templateKinds = { added: '新增项', updated: '可更新项', conflict: '冲突项', customized: '项目自定义项', removed: '模板移除项' };
