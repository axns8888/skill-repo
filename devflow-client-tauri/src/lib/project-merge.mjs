import { browserRoute, compile, ID_PATTERN, MAX_BYTES, validate } from './config-engine.js';
import { dshFields } from './portable-settings.js';

const ENV_BYTES = 32 * 1024;
const missing = Symbol('missing');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => object(value) && Object.hasOwn(value, key) ? value[key] : missing;
const size = (value, indent) => new TextEncoder().encode(JSON.stringify(value, null, indent)).length;
const id = value => typeof value === 'string' && ID_PATTERN.test(value);
const fields = (value, keys) => object(value) && Object.keys(value).every(key => keys.includes(key));
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// 仅将本模块定义的提示交给界面，不透传校验器包含字段原文的异常。
export class ProjectMergeError extends Error {}
function requireValid(ok) { if (!ok) throw Error(); }

// 脱离响应式对象。序列化前拒绝访问器、稀疏数组、危险键及非数据类型，避免静默丢字段。
function snapshot(input) {
  let budget = MAX_BYTES + ENV_BYTES + 128;
  function copy(value, depth) {
    budget -= typeof value === 'string' ? value.length + 2 : 1;
    requireValid(depth <= 16 && budget >= 0);
    if (typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)) return value;
    const array = Array.isArray(value);
    requireValid(value !== null && typeof value === 'object'
      && Object.getPrototypeOf(value) === (array ? Array.prototype : Object.prototype));
    const keys = Reflect.ownKeys(value);
    requireValid(array ? value.length <= 256 && keys.length === value.length + 1 : keys.length <= 64);
    const result = array ? [] : {};
    for (const key of keys) {
      if (array && key === 'length') continue;
      requireValid(typeof key === 'string' && key.length <= 64 && !['__proto__', 'prototype', 'constructor'].includes(key));
      if (array) requireValid(key === String(result.length));
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      requireValid(descriptor?.enumerable && Object.hasOwn(descriptor, 'value'));
      const item = value[key];
      // 编辑器清空说明、推理强度等可选字段时置为 undefined；与部署序列化一样按删除处理。
      if (!array && item === undefined) continue;
      if (!array) budget -= key.length + 2;
      result[key] = copy(item, depth + 1);
    }
    return result;
  }
  return copy(input, 0);
}

// 与便携环境契约一致。浏览器场景允许独立自定义标识，尺寸引用必须来自同一组预设。
function validateEnvironment(env) {
  requireValid(fields(env, ['version', 'dsh', 'browser']) && env.version === 1);
  if (env.dsh !== undefined) {
    requireValid(fields(env.dsh, dshFields.map(field => field.key)));
    for (const { key, type, min, max } of dshFields) {
      const value = env.dsh[key];
      if (value !== undefined) requireValid(type === 'boolean' ? typeof value === 'boolean' : integer(value, min, max));
    }
  }
  const browser = env.browser;
  if (browser === undefined) return;
  requireValid(fields(browser, ['version', 'enabled', 'defaultPreset', 'presets', 'matrix', 'overrides'])
    && browser.version === 1 && typeof browser.enabled === 'boolean');
  const { presets, matrix, overrides } = browser;
  requireValid(Array.isArray(presets) && integer(presets.length, 1, 64));
  const ids = new Set(), scenes = new Set();
  for (const item of presets) {
    requireValid(fields(item, ['id', 'name', 'width', 'height']) && id(item.id) && !ids.has(item.id)
      && typeof item.name === 'string' && item.name.trim() === item.name && integer(item.name.length, 1, 64)
      && !/[\x00-\x1f\x7f-\x9f/\\:@=]|bearer\s|sk-|token|password|secret|api[_-]?key/i.test(item.name)
      && integer(item.width, 320, 7680) && integer(item.height, 240, 4320));
    ids.add(item.id);
  }
  requireValid(ids.has(browser.defaultPreset) && Array.isArray(matrix)
    && new Set(matrix).size === matrix.length && matrix.every(key => ids.has(key)));
  requireValid(Array.isArray(overrides) && overrides.length <= 256);
  for (const rule of overrides) {
    requireValid(fields(rule, ['scope', 'key', 'preset']) && rule.scope === 'scene'
      && id(rule.key) && !scenes.has(rule.key) && ids.has(rule.preset));
    scenes.add(rule.key);
  }
}

function checkedPlan(input, source, final = false) {
  let plan;
  try {
    plan = snapshot(input);
    requireValid(fields(plan, ['config', 'environment']) && object(plan.config));
  } catch { throw new ProjectMergeError(`${source}包含无效结构或不安全的字段，请重新核对。`); }
  const { config, environment } = plan;
  // 磁盘可能是紧凑格式，生成时按原生部署预览使用的两空格缩进复核。
  if (size(config, final ? 2 : 0) > MAX_BYTES) throw new ProjectMergeError(`${source}的模型表超过 128 KiB，请减少内容。`);
  try {
    if (final) {
      compile(config);
      if (config.scenarios.browser_operation?.browser?.mode === 'subagent') browserRoute(config);
    } else validate(config);
    // 显式拒绝可能经属性名隐式转换通过引用校验的单元素数组。
    requireValid(Object.values(config.stage_scenarios).every(id));
    for (const preset of Object.values(config.presets)) {
      requireValid(id(preset.default.tier) && Object.values(preset.scenarios ?? {}).every(item => item.tier === undefined || id(item.tier)));
    }
    if (config.dsh) requireValid(id(config.dsh.child_preset) && config.dsh.scenarios.every(id)
      && (config.dsh.native_reasoning_models ?? []).every(id));
  } catch { throw new ProjectMergeError(`${source}的模型表或引用无效。请核对模型启用状态、预设分配与场景引用。`); }
  if (environment !== undefined) {
    if (size(environment) > ENV_BYTES) throw new ProjectMergeError(`${source}的便携环境超过 32 KiB，请减少内容。`);
    try { validateEnvironment(environment); }
    catch { throw new ProjectMergeError(`${source}的环境无效。请核对参数范围、浏览器尺寸和引用。`); }
    if (Object.keys(environment).length === 1) delete plan.environment;
  }
  return plan;
}

// 摘要只包含受控字段名、经过筛选的引用编号、枚举和数量，不带自由文本、模型地址或路径。
const labels = {
  config: '模型表', version: '版本', active_preset: '活动预设', description: '说明', notes: '备注', label: '名称',
  models: '模型', scenarios: '场景', stage_scenarios: '阶段映射', presets: '预设', default: '默认分配', use_case: '适用范围',
  enabled: '启用', executor: '执行器', provider: '供应商', model: '模型编号', reasoning: '推理强度',
  supported_reasoning: '可选强度', supports_vision: '图像识别', strengths: '能力', strengths_description: '能力说明',
  required_capabilities: '所需能力', tier: '模型档位', team: '团队', mode: '模式', max_members: '人数上限', worktree: '独立工作区',
  dsh: '子任务', child_preset: '子任务预设', native_reasoning_models: '原生推理模型', environment: '便携环境',
  browser: '浏览器', workflow: '固定工作流', defaultPreset: '默认尺寸', matrix: '验收组合', overrides: '场景覆盖',
  ...Object.fromEntries(dshFields.map(field => [field.key, field.label]))
};
const modes = { direct: '直接操作', subagent: '子智能体', workflow: '固定工作流', team: '团队协作', dsh: '原生执行器', codex: 'Codex', claude: 'Claude' };
function publicId(value) {
  return id(value) && !/(?:^|[_-])(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|hf_|akia|aiza|eyj)|secret|password|token|api[_-]?key/.test(value)
    ? value : '编号已隐藏';
}
function fieldName(path) {
  return path.map((key, index) => {
    if (path[0] === 'config') {
      if (index === 2 && path[1] === 'stage_scenarios') return key;
      if ((index === 2 && ['models', 'scenarios', 'presets'].includes(path[1]))
        || (index === 4 && path[1] === 'presets' && path[3] === 'scenarios')) return publicId(key);
    } else if (key === 'dsh') return '期望值';
    return labels[key] ?? '其他设置';
  }).join(' · ');
}
function summary(path, value) {
  if (value === missing) return '未设置';
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return `列表（${value.length} 项）`;
  if (object(value) && id(value.tier)) return `整组（模型档位：${publicId(value.tier)}）`;
  if (object(value)) return `整组（${Object.keys(value).length} 项）`;
  const key = path.at(-1);
  if (key === 'mode' || key === 'executor') return modes[value];
  if (path[1] === 'stage_scenarios' || ['active_preset', 'tier', 'child_preset', 'defaultPreset'].includes(key)) return publicId(value);
  return '内容已隐藏';
}
function change(path, before, after, changed) {
  if (!changed) return '同基线';
  if (after === missing) return path.length === 1 && path[0] === 'environment' ? '不附带环境' : '删除';
  return `${before === missing ? '新增' : '修改'} · ${summary(path, after)}`;
}

// 对象键序不代表变更，列表顺序有意义。删除父项与另一侧修改子项必须在父级二选一。
function equal(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => equal(item, b[i]));
  if (!object(a) || !object(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => equal(a[key], own(b, key)));
}

function reconcile(base, draft, current, choose) {
  let nextId = 0;
  function visit(before, local, disk, path) {
    // 两端同时新建对象时仍按子字段比较；仅一端增删的整组作为一个选择，避免拆出残缺结构。
    if ((before === missing || object(before)) && object(local) && object(disk)) {
      const keys = new Set([...Object.keys(disk), ...Object.keys(local), ...Object.keys(before === missing ? {} : before)]);
      if (keys.size || before !== missing) {
        const result = {};
        for (const key of keys) {
          const value = visit(own(before, key), own(local, key), own(disk, key), [...path, key]);
          if (value !== missing) result[key] = value;
        }
        return result;
      }
    }
    const localChanged = !equal(before, local), diskChanged = !equal(before, disk);
    if (!localChanged && !diskChanged) return disk;
    const kind = !localChanged ? 'current' : !diskChanged ? 'draft' : equal(local, disk) ? 'both' : 'conflict';
    const side = choose(++nextId, kind, path, before, local, disk);
    return side === 'draft' ? local : disk;
  }
  return visit(checkedPlan(base, '同步基线'), checkedPlan(draft, '客户端草稿'), checkedPlan(current, '项目最新版本'), []);
}

export function compareProjectPlans(base, draft, current) {
  const rows = [];
  reconcile(base, draft, current, (id, kind, path, before, local, disk) => {
    rows.push({ id, kind, field: fieldName(path), base: summary(path, before),
      draft: change(path, before, local, kind !== 'current'), current: change(path, before, disk, kind !== 'draft') });
  });
  return rows;
}

// 不应用外部路径或值。选择仅能指向此次计算出的客户端或项目项，冲突没有默认侧。
export function mergeProjectPlans(base, draft, current, choices = {}) {
  if (!object(choices)) throw new ProjectMergeError('冲突选择无效，请重新核对。');
  let applied = 0;
  const result = reconcile(base, draft, current, (id, kind) => {
    if (kind === 'both') return 'current';
    const choice = Object.getOwnPropertyDescriptor(choices, id);
    if (choice?.value === 'draft' || choice?.value === 'current') { applied++; return choice.value; }
    if (choice || kind === 'conflict') throw new ProjectMergeError('请逐项选择所有冲突的保留版本。');
    return kind;
  });
  if (applied !== Reflect.ownKeys(choices).length) throw new ProjectMergeError('选择已失效，请重置选择后重新核对。');
  return checkedPlan(result, '合并草稿', true);
}
