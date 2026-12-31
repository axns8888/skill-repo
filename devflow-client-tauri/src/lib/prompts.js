import { createHash } from 'node:crypto';

const MAX_ITEMS = 500, MAX_TITLE = 200, MAX_DESC = 1000, MAX_DETAIL = 65536;
const FIELDS = new Set(['id', 'title', 'description', 'detail', 'pinned', 'order', 'createdAt', 'updatedAt']);
const ID_RE = /^[a-z0-9_-]{1,64}$/;

export const BUILTIN_ID = 'p-builtin-upgrade';
export function builtinItems(now = new Date().toISOString()) {
  return [{
    id: BUILTIN_ID,
    title: '更新后快速生效（DevFlow + 客户端）',
    description: '在任意主机升级 DevFlow 技能包或客户端后交给 DSH 执行，核对并让新版本配置生效',
    detail: [
      '请在当前所在项目核对并让更新后的 DevFlow 与客户端快速生效，只做只读核验与明确授权的必要动作，不假设固定主机路径或版本：',
      '1. 核对版本与安装：识别当前项目根目录、客户端版本与通用技能包快照是否一致；确认本机工具链可用且构建测试通过，不使用未经确认的固定路径。',
      '2. 核对用户配置：确认客户端外置用户数据目录（如 DevFlowUserData）被沿用，工作副本、供应商档案、项目绑定、保存的方案与提示词均在；若发现旧版本主体目录，仅按较新合并用户文件，不从程序包覆盖用户配置。',
      '3. 核对场景与模型：读取当前项目模型路由配置，核对活动方案与子级方案是否一致、模型与推理强度是否在 DSH 子智能体允许列表内；子智能体派发必须显式传供应商/模型/强度，禁止静默回退默认模型。',
      '4. 运行路由实测：在客户端健康检查「路由实测」生成探针计划，在 DSH 会话执行标记探针，再读回会话回执核对显式通过率与无参默认对照。',
      '5. 复核浏览器场景：浏览器任务按场景解析结果显式传模型与强度；隔离窗口需完成视窗核验，失败即停，不换浏览器冒充或改用桌面控制。',
      '6. 输出结论：列出已生效项、偏差项与需人工确认项；不擅自改写已持权会话、不登录、不提交表单、不修改宿主全局设置。'
    ].join('\n'),
    pinned: true, order: 0, createdAt: now, updatedAt: now
  }];
}

export const revision = items => createHash('sha256').update(JSON.stringify(items)).digest('hex');

function text(value, label, max, required = false) {
  if (value === undefined || value === null) { if (required) throw Error(label + ' 不能为空'); return ''; }
  if (typeof value !== 'string') throw Error(label + ' 格式无效');
  const trimmed = value.trim();
  if (required && !trimmed) throw Error(label + ' 不能为空');
  if ([...trimmed].length > max) throw Error(label + ' 超过长度限制');
  return trimmed;
}

export function normalize(raw, existing = new Map(), now = new Date().toISOString()) {
  if (!Array.isArray(raw)) throw Error('提示词列表无效');
  if (raw.length > MAX_ITEMS) throw Error('提示词数量超过上限');
  const seen = new Set(), items = [];
  for (let idx = 0; idx < raw.length; idx++) {
    const item = raw[idx];
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(k => !FIELDS.has(k))) throw Error('提示词包含未知字段');
    const title = text(item.title, '标题', MAX_TITLE, true);
    const description = text(item.description, '描述', MAX_DESC);
    const detail = text(item.detail, '详情', MAX_DETAIL);
    const pinned = typeof item.pinned === 'boolean' ? item.pinned : false;
    const order = Number.isInteger(item.order) && item.order >= 0 ? item.order : idx;
    let id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) id = 'p-' + revision([now, idx]).slice(0, 12);
    if (!ID_RE.test(id) || seen.has(id)) throw Error('提示词编号无效或重复');
    seen.add(id);
    const old = existing.get(id);
    let createdAt = now, updatedAt = now;
    if (old) {
      createdAt = old.createdAt || now;
      const changed = old.title !== title || old.description !== description || old.detail !== detail
        || old.pinned !== pinned || old.order !== order;
      updatedAt = changed ? now : (old.updatedAt || createdAt);
    }
    items.push({ id, title, description, detail, pinned, order, createdAt, updatedAt });
  }
  items.sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order || a.id.localeCompare(b.id));
  items.forEach((item, idx) => { item.order = idx; });
  return { version: 1, revision: revision(items), items };
}

export function upgradeBuiltin(items, now = new Date().toISOString()) {
  const template = builtinItems(now)[0];
  let changed = false;
  const next = (items ?? []).map(item => {
    if (item?.id !== BUILTIN_ID) return item;
    const old = item.detail ?? '';
    if (!old.includes('D:\\Coding\\Axns8888\\skill-repo') && !old.includes('FlyEnv') && !old.includes('0.2.25')) return item;
    changed = true;
    return { ...item, title: template.title, description: template.description, detail: template.detail, updatedAt: now };
  });
  return { items: next, changed };
}

export function indexItems(items) {
  return new Map((items ?? []).filter(i => i && typeof i.id === 'string').map(i => [i.id, i]));
}
