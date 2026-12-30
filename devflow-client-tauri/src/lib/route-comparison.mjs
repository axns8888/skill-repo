import { browserRoute, compile, has, scenarioSelection, STAGES, TEAM_KEYS } from './config-engine.js';
import { sceneRows } from './display-order.js';

const sources = new Map([['stage', '阶段指定'], ['task', '任务覆盖'], ['unit', '短工单覆盖'], ['default', '默认回退'], ['inherited', '继承会话']]);
const statuses = new Map([['ready', '待接管'], ['running', '进行中'], ['completed', '已完成'], ['failed', '失败']]);
const executors = new Map([['dsh', '原生（DSH）'], ['codex', '外部（Codex）'], ['claude', '外部（Claude）']]);
const fields = ['executor', 'provider', 'model', 'reasoning'];
const labels = ['执行器', '供应商', '模型', '推理强度'];
const ids = (first, second) => [...new Set([...Object.keys(first ?? {}), ...Object.keys(second ?? {})])];
const differences = (a, b) => fields.flatMap((key, i) => (a?.[key] ?? '') === (b?.[key] ?? '') ? [] : [labels[i]]);
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// 路由按字段比较。显示字符串不参与判断，也不解析旧版声明、回执或证据正文。
function routeOf(model, reasoning = model?.reasoning) {
  if (!model || !executors.has(model.executor) || typeof (reasoning ?? '') !== 'string' ||
      ![model.provider, model.model].every(value => typeof value === 'string' && value.trim())) return null;
  return { executor: model.executor, provider: model.provider, model: model.model, reasoning: reasoning ?? '' };
}
export function routeText(route) {
  if (!route) return '未知';
  return `${executors.get(route.executor)} · ${route.provider} / ${route.model} · 强度：${route.reasoning || '未指定'}`;
}
function teamText(team) {
  if (!team) return '未指定协作';
  const method = !team.enabled ? '关闭协作' : team.mode === 'subagent' ? '普通子智能体' : team.mode === 'team' ? '智能体团队' : '已开启协作，方式未指定';
  return [method, team.max_members && `上限 ${team.max_members} 人`,
    team.worktree === undefined ? '' : team.worktree ? '独立工作树' : '不启用工作树'].filter(Boolean).join('，');
}
function modelChanges(candidate, disk) {
  return ids(disk.models, candidate?.models).flatMap(id => {
    const a = candidate?.models[id], b = disk.models[id], changes = [];
    if (candidate && !a) changes.push('仅项目有');
    else if (!b) changes.push('仅候选有');
    else if (a) {
      changes.push(...differences(a, b));
      if (a.supports_vision !== b.supports_vision) changes.push('视觉声明');
    }
    if (a?.enabled === false) changes.push('候选已禁用');
    if (b?.enabled === false) changes.push('项目已禁用');
    return changes.length ? [{ id, changes }] : [];
  });
}
function snapshot(doc) {
  if (!doc) return null;
  try { return { doc, compiled: compile(doc) }; }
  catch { return { doc, compiled: null }; }
}
function readScene(view, id) {
  if (!view || !has(view.doc.scenarios, id)) return null;
  const { doc, compiled } = view, scene = doc.scenarios[id], preset = doc.presets[doc.active_preset];
  const own = preset?.scenarios?.[id], issues = [];
  // 整张表不可编译时只定位各场景的配置问题，不把局部可解析冒充可部署。
  let choice = compiled?.scenarios[id];
  if (!choice && preset) {
    try { choice = scenarioSelection(doc, preset, id); }
    catch { issues.push('推理强度与模型不兼容'); }
  }
  const tier = choice?.tier ?? own?.tier ?? preset?.default?.tier;
  const model = doc.models[tier];
  if (!model) issues.push('缺少模型');
  else if (!model.enabled) issues.push('模型已禁用');
  else if (choice?.team && model.executor !== 'dsh') issues.push('外部执行器不能采用原生团队策略');
  const route = model?.enabled && choice ? routeOf(model, choice.reasoning) : null;
  if (!route && !issues.length) issues.push('路由不完整');
  if (route?.reasoning && model.supported_reasoning && !model.supported_reasoning.includes(route.reasoning)) issues.push('模型未声明支持该强度');
  const source = own?.tier ? '场景指定' : '继承默认';
  const strength = own?.reasoning ? '场景强度' : choice?.reasoning ? '方案强度' : route?.reasoning ? '模型强度' : '';
  const stages = STAGES.filter(stage => doc.stage_scenarios[stage] === id);
  let browser = '', browserModel = null;
  if (id === 'browser_operation') {
    switch (scene.browser?.mode) {
      case 'direct': browser = '当前会话，不另选模型'; break;
      case 'workflow': browser = '本机固定流程，未核实可用性'; break;
      case 'subagent': {
        browser = '浏览器子智能体';
        try {
          const selected = browserRoute(doc);
          browserModel = routeOf(selected.model, selected.reasoning);
        } catch { issues.push('浏览器子智能体需启用原生模型并核对强度'); }
        break;
      }
      default: issues.push('未指定浏览器执行方式'); browser = '方式未知';
    }
  }
  const vision = scene.required_capabilities?.includes('vision') || scene.browser?.mode === 'subagent';
  // 当前会话和固定流程不使用方案里普通调度的档位，不能套用其视觉声明。
  const supportsVision = browser && !browserModel ? undefined : model?.supports_vision;
  if (vision && !supportsVision) issues.push(supportsVision === false ? '声明不支持视觉' : '视觉能力未知');
  const child = compiled?.dsh_children?.scenes.find(row => row.scenario === id);
  if (!child && doc.dsh?.scenarios?.includes(id)) {
    const childPreset = doc.presets[doc.dsh.child_preset];
    const childTier = childPreset?.scenarios?.[id]?.tier ?? childPreset?.default?.tier;
    issues.push(doc.models[childTier]?.enabled === false ? '子任务模型已禁用' : '子任务方案未解析');
  }
  if (child && child.route.executor !== 'dsh' && child.route.reasoning && !child.native_reasoning) issues.push('外部子任务不能逐次指定强度');
  return { tier, source, strength, route, team: teamText(choice?.team), stages, issues, browser, browserModel,
    teamPolicy: choice?.team, vision: supportsVision, needsVision: !!vision,
    child: child && { preset: compiled.dsh_children.preset, tier: child.tier, route: routeOf(child.route), native: child.native_reasoning } };
}
function compareScenes(candidate, disk, id, a, b) {
  if (!candidate) return [];
  if (!a) return ['仅项目有此场景'];
  if (!b) return ['仅候选有此场景'];
  const changes = [];
  if (candidate.active_preset !== disk.active_preset) changes.push('活动方案');
  if (a.tier !== b.tier) changes.push('模型档位');
  if (a.source !== b.source || a.strength !== b.strength) changes.push('分配来源');
  if (!!a.route !== !!b.route) changes.push('路由可解析性');
  else if (a.route) changes.push(...differences(a.route, b.route));
  if (a.stages.join() !== b.stages.join()) changes.push('阶段关联');
  if (TEAM_KEYS.some(key => a.teamPolicy?.[key] !== b.teamPolicy?.[key])) changes.push('团队策略');
  if (a.vision !== b.vision || a.needsVision !== b.needsVision) changes.push('视觉声明或要求');
  if (candidate.scenarios[id].browser?.mode !== disk.scenarios[id].browser?.mode) changes.push('浏览器方式');
  else if (candidate.scenarios[id].browser?.workflow !== disk.scenarios[id].browser?.workflow) changes.push('固定流程');
  if (differences(a.browserModel, b.browserModel).length) changes.push('浏览器子智能体');
  if (a.child?.preset !== b.child?.preset || a.child?.tier !== b.child?.tier || a.child?.native !== b.child?.native ||
      differences(a.child?.route, b.child?.route).length) changes.push('子任务方案或路由');
  return changes;
}

// 只用原始字节摘要核对版本。对象序列化会改变键序、换行或字节序标记。
function loadingGap(report, disk, diskHash, compiled) {
  if (!report) return '未取得运行时核验结果';
  if (report.state !== 'loaded') {
    const states = new Map([['uninitialized', '项目未初始化'], ['unlinked', '项目未关联模型'],
      ['disabled', '选模或调度未启用'], ['error', '项目核验异常']]);
    return states.get(report.state) ?? '加载状态未知';
  }
  if (!compiled) return '磁盘方案无法完整解析';
  if (!validHash(diskHash) || !validHash(report.configHash)) return '缺少可核对的模型文件摘要';
  if (diskHash !== report.configHash || report.preset !== disk.active_preset) return '核验与磁盘快照不是同一版本或方案，请重新读取项目';
  if (!Array.isArray(report.routes) || !report.routes.length) return '核验未返回阶段路由';
  return '';
}
function bindStages(report, byId, stageScenes) {
  const unbound = [];
  for (const record of report.routes) {
    const row = byId.get(record?.scenario), stage = record?.stage;
    const source = sources.get(record?.source);
    const ambiguous = report.routes.filter(item => item?.stage === stage).length !== 1;
    if (!row?.disk || !STAGES.includes(stage) || ambiguous || !['stage', 'default'].includes(record.source) ||
        (record.source === 'stage' ? stageScenes[stage] !== row.id : has(stageScenes, stage))) {
      unbound.push(`${stage || '阶段未知'}（${source || '来源未知'}）`);
      continue;
    }
    const route = routeOf(record);
    const changes = route ? differences(row.disk.route, route) : [];
    if (record.tier !== row.disk.tier) changes.push('模型档位');
    if (changes.length) row.changes.push(`${stage} 加载：${changes.join('、')}`);
    if (!route) row.issues.push(`${stage} 加载路由不完整`);
    row.loaded.push({ stage, source, sourceId: record.source, tier: record.tier, route, changed: !!changes.length });
  }
  return unbound;
}
function bindTask(report, byId, gap) {
  const task = report?.task;
  if (!task || report.state !== 'loaded') return null;
  const { id, scene, stage, status, source, preset, configHash } = task;
  const row = byId.get(scene), historical = status === 'completed' || status === 'failed';
  const expected = routeOf(task.expectedRoute);
  const actual = historical || status === 'running' ? routeOf(task.actualRoute) : null;
  const result = { id, scene, stage, historical, expected, actual, preset, hash: validHash(configHash) ? configHash : '',
    source: sources.get(source) ?? '来源未知', status: statuses.get(status) ?? '状态未知', gap };
  if (!gap) {
    if (!id || !statuses.has(status) || !STAGES.includes(stage) || !sources.has(source) || source === 'inherited') result.gap = '工单身份、阶段或来源无法核对';
    else if (!row?.disk) result.gap = '没有明确绑定到项目场景';
    else if (!result.hash || !preset) result.gap = '缺少可核对的工单版本或方案';
    else if (configHash !== report.configHash || preset !== report.preset) result.gap = '工单来自其他版本或方案';
    else if (['stage', 'default'].includes(source) && !row.loaded.some(item => item.stage === stage && item.sourceId === source)) result.gap = '工单与已加载的阶段来源无法对应';
  }
  if (result.gap) return result;
  row.task = result;
  if (source === 'task' || source === 'unit') row.changes.push(result.source);
  if (expected && row.disk.route) {
    const diff = differences(row.disk.route, expected);
    if (diff.length) row.changes.push(`工单声明：${diff.join('、')}`);
  } else row.issues.push('缺少结构化声明，不能反推');
  if (actual && expected) {
    const diff = differences(expected, actual);
    if (diff.length) row.changes.push(`请求头：${diff.join('、')}`);
  }
  if (!actual) row.issues.push('请求头未知');
  return result;
}

export function compareRoutes({ candidate, disk, report, diskHash }) {
  const left = snapshot(candidate), right = snapshot(disk);
  const stages = { ...candidate?.stage_scenarios, ...disk.stage_scenarios };
  const rows = sceneRows(ids(disk.scenarios, candidate?.scenarios).map(id => {
    const a = readScene(left, id), b = readScene(right, id);
    return { id, label: disk.scenarios[id]?.label ?? candidate.scenarios[id].label, candidate: a, disk: b,
      changes: compareScenes(candidate, disk, id, a, b), issues: [], loaded: [], task: null };
  }), [], undefined, stages);
  const byId = new Map(rows.map(row => [row.id, row]));
  const gap = loadingGap(report, disk, diskHash, right.compiled);
  const unbound = gap ? [] : bindStages(report, byId, disk.stage_scenarios);
  const task = bindTask(report, byId, gap);
  return { rows, stages, gap, unbound, task, models: modelChanges(candidate, disk),
    invalidCandidate: !!left && !left.compiled, invalidDisk: !right.compiled };
}

export function filterRoutes(rows, filter, query = '') {
  const term = query.trim().toLowerCase();
  return rows.filter(row => {
    if (filter === 'changes' && !row.changes.length) return false;
    if (filter === 'issues' && !row.issues.length && !row.candidate?.issues.length && !row.disk?.issues.length) return false;
    if (filter === 'task' && !row.task) return false;
    if (!term) return true;
    const terms = [row.id, row.label, row.task?.id, row.task?.stage, ...row.changes];
    for (const entry of row.loaded) terms.push(entry.stage, entry.tier, routeText(entry.route));
    if (row.task) terms.push(routeText(row.task.expected), routeText(row.task.actual));
    for (const side of [row.candidate, row.disk]) {
      if (side) terms.push(side.tier, routeText(side.route), ...side.stages);
      if (side?.child) terms.push(side.child.tier, routeText(side.child.route));
    }
    return terms.some(value => value?.toLowerCase().includes(term));
  });
}
