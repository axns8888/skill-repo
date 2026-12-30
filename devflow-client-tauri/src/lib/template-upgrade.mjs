// 只使用工作台的模板预览和合并接口。同步记录属于另一条写入流程。
import { clone, has, parse, STAGES, TOP_KEYS, ID_PATTERN } from './config-engine.js';
import { apply as merge, templateFields, templateKinds } from './template-engine.js';

const revision = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const expired = '草稿、模板或同步基线已变化，请重新检查。';
const invalid = '无法识别模板差异，请检查模板来源和客户端版本。';
// 旧原生服务在文件不存在时读取到 JSON 空值，仍会为字符串 null 返回有效摘要。
const nullTemplateRevision = '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b';
const kinds = { ...templateKinds, customized: '草稿自定义项' };
const unsafe = /(?:sk-[\w-]{10,}|github_pat_|gh[pousr]_|xox[baprs]-|bearer\s|private key|[a-z]:[\\/]|[a-z]+:\/\/|(?:api[ _-]?key|password|token|secret|密钥|密码|令牌)\s*[:=：])/i;
const fields = { ...templateFields, active_preset: '活动方案', presets: '方案', use_case: '用途',
  dsh: '子任务', provider: '供应商编号', model: '模型编号',
  child_preset: '子任务方案', native_reasoning_models: '原生推理模型', browser: '浏览器',
  mode: '模式', workflow: '固定工作流', team: '团队', max_members: '成员上限', worktree: '独立工作区' };

export function templateBlock(store, editor) {
  if (editor.unsaved) return '有未保存的源码，请先应用到草稿或放弃编辑。';
  if (editor.hasBuffer) return '编辑器正在显示独立内容，请先返回模型草稿。';
  if (store.conflict) return '当前配置存在版本冲突，请先保留修改并处理冲突。';
  if (!store.doc || store.busy) return '请等待当前配置加载完成。';
  return '';
}

// 原生端的对象键可能重排，数组顺序和字段的缺失与否则必须完全一致。
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => has(b, k) && same(a[k], b[k]));
}

function display(value) {
  if (value === undefined) return '未提供';
  if (typeof value === 'boolean') return value ? '是' : '否';
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return unsafe.test(text) ? '已隐藏敏感内容' : text || '空字符串';
}

function fieldName(path) {
  return path.map((key, i) => {
    const identifier = (i === 1 && path[0] !== 'dsh') || (path[0] === 'presets' && path[2] === 'scenarios' && i === 3);
    return !identifier && has(fields, key) ? fields[key] : key;
  }).join(' / ');
}

// 缺少逐场景分配也可能表示继承默认模型，不能将它误认为待补的空白。
function protection(doc, entry) {
  const [group, id, field, scene] = entry.path;
  if (!has(kinds, entry.kind)) return '未知差异类型';
  if (entry.kind === 'removed') return '模板已移除，保留草稿';
  if (entry.selectable !== true || ['version', 'active_preset'].includes(group)) return '受保护字段';
  if (!has(entry, 'incoming') || entry.incoming == null) return '缺少模板值';
  if (entry.kind === 'added' && (has(entry, 'current') || has(entry, 'previous'))) return '缺失状态无法确认';
  if (unsafe.test(JSON.stringify(entry.incoming)) || unsafe.test(JSON.stringify(entry.current))) return '敏感内容仅供本地核对';
  if (group === 'description' || group === 'notes') return '';
  if (['models', 'scenarios', 'presets'].includes(group) && id) {
    if (!has(doc[group], id)) return '';
    if (['label', 'description', 'use_case', 'strengths', 'strengths_description'].includes(field)) return '';
    if (group === 'presets' && field === 'scenarios' && scene && !has(doc.scenarios, scene)) return '';
  }
  return '保留已有路由、继承及执行设置';
}

function describe(doc, entries, readOnly) {
  const seen = new Set();
  return entries.map(entry => {
    const { path, key, kind, previous, current, incoming } = entry ?? {};
    if (typeof kind !== 'string' || !Array.isArray(path) || !TOP_KEYS.includes(path[0]) || path.length > 7 ||
        !path.every(part => typeof part === 'string' && (ID_PATTERN.test(part) || STAGES.includes(part)) &&
          !['constructor', 'prototype', '__proto__'].includes(part)) || key !== JSON.stringify(path) || seen.has(key)) throw Error(invalid);
    seen.add(key);
    let parent = doc;
    for (const part of path.slice(0, -1)) {
      if (!has(parent, part) || !parent[part] || typeof parent[part] !== 'object' || Array.isArray(parent[part])) throw Error(expired);
      parent = parent[part];
    }
    if (has(parent, path.at(-1)) !== has(entry, 'current') || !same(parent[path.at(-1)], current)) throw Error(expired);
    const reason = readOnly || protection(doc, entry);
    const missing = !reason && kind === 'added';
    return { key, field: fieldName(path), kind: has(kinds, kind) ? kind : 'unknown',
      kindLabel: has(kinds, kind) ? kinds[kind] : '未知项', reason, missing,
      previous: display(previous), current: current === undefined ? '未配置' : display(current),
      incoming: kind === 'removed' ? '已移除' : display(incoming) };
  });
}

/** 绑定一次检查时的草稿。调用方在切换范围、关闭窗口或出现源码编辑时使 currentDraft 失效。 */
export async function reviewTemplate({ api, source, currentDraft, replaceDraft }) {
  if (!['generic', 'personal'].includes(source)) throw Error(invalid);
  const initial = currentDraft();
  if (!initial) throw Error(expired);
  const text = JSON.stringify(initial);
  let doc;
  try { doc = parse(text); }
  catch { throw Error('模型草稿格式无效或超过 128 KiB，请先核对配置源码。'); }
  function checkDraft() {
    if (currentDraft() !== initial || JSON.stringify(initial) !== text) throw Error(expired);
  }
  async function preview() {
    checkDraft();
    let result;
    try { result = await api.templatePreview(clone(doc), source); }
    catch { throw Error('无法读取本机模板，请检查模板文件及本地服务后重试。'); }
    checkDraft();
    if (result?.template?.source !== source || !Array.isArray(result.entries)) throw Error(invalid);
    if (result.template.revision === nullTemplateRevision) throw Error('本机模板文件缺失或为空，请检查客户端模板。');
    return clone(result);
  }
  const original = await preview();
  const { template, state_revision: baseline, entries } = original;
  const digest = revision(template.revision) ? template.revision : '';
  const readOnly = digest && (baseline === 'missing' || revision(baseline)) ? '' : '缺少可信版本摘要，仅供查看';
  const rows = describe(doc, entries, readOnly);
  const allowed = new Map(rows.filter(row => !row.reason).map(row => [row.key, row]));
  const version = typeof template.version === 'string' && /^[a-z0-9.+-]{1,64}$/i.test(template.version) ? template.version : '未标记';
  const baselineLabel = revision(baseline) ? baseline.slice(0, 12) : baseline === 'missing' ? '无同源记录，按两方比较' : '未知';

  async function apply(keys, confirm) {
    checkDraft();
    if (!Array.isArray(keys) || !keys.length || keys.length !== new Set(keys).size || keys.some(k => !allowed.has(k))) {
      throw Error('请选择有效且未受保护的差异。');
    }
    const selected = [...keys];
    const changes = selected.map(k => allowed.get(k)).filter(row => !row.missing);
    let expected;
    try { expected = parse(JSON.stringify(merge(doc, original, selected), null, 2) + '\n'); }
    catch { throw Object.assign(Error('合并后配置无效或超过 128 KiB，请核对相关模型、场景及方案的引用。'), { canEditSelection: true }); }
    if (changes.length && await confirm(changes, selected.length) !== true) return false;
    // 原生应用只校验模板内容摘要；另核对基线、版本标记、差异及完整回执。
    if (!same(await preview(), original)) throw Error(expired);
    checkDraft();
    let result;
    try { result = await api.templateApply(clone(doc), source, selected, digest); }
    catch { throw Error('模板可能已变化或合并未通过校验，草稿未改动，请重新检查。'); }
    checkDraft();
    const update = result?.templateUpdate;
    if (update?.source !== source || update.revision !== digest || update.state_revision !== baseline || !same(result.doc, expected)) {
      throw Error('模板修订或合并结果与预览不符，草稿未改动，请重新检查。');
    }
    // 保留草稿本身的键顺序，不接收服务端意外附带的任何元数据。
    replaceDraft(expected);
    return true;
  }
  return { rows, version, digest, baselineLabel, readOnly, apply };
}
