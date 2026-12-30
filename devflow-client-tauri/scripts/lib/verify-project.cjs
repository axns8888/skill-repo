'use strict';
// 仅核验本机主检出目录。调度核心完整的 context/routeReport 会运行 Git、指纹化
// 全部业务文件并读取证据正文；此入口只复用其配置、短工单和选模纯函数。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { DeploymentError, inspectProject, read, relative, absolute, checkPublic, branchExists } = require('./deployment.cjs');
const skills = ['../../skills', '../../../skills'].map(dir => path.resolve(__dirname, dir))
  .find(dir => fs.existsSync(path.join(dir, 'axns-devflow/scripts/init-workflow.cjs')));
const lib = path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib');
const core = require(path.join(lib, 'core.cjs'));
const policy = require(path.join(lib, 'launch-policy.cjs'));
const catalog = require(path.join(lib, 'model-config.cjs'));
const units = require(path.join(lib, 'units.cjs'));
const acceptance = require(path.join(lib, 'acceptance.cjs'));
const children = require(path.join(lib, 'dsh-scenes.cjs'));
const { REQUIRED } = require(path.join(skills, 'axns-devflow/scripts/lib/model-project.cjs'));
const stages = core.STAGES.slice(0, 5);
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const digest = text => createHash('sha256').update(text).digest('hex');
const log = (report, label, status, detail) => report.checks.push({ label, status, detail });
function ensure(ok, message) { if (!ok) throw new DeploymentError(message); }

// 仅访问白名单配置及登记记录。逐组件拒绝链接、特殊文件，复读已观察的内容。
function snapshot(project) {
  const observed = new Map();
  function get(name) {
    if (!observed.has(name)) observed.set(name, read(path.join(project, relative(name))));
    return observed.get(name);
  }
  function json(name) {
    const text = get(name);
    return text === null ? null : core.object(JSON.parse(text.replace(/^\uFEFF/, '')), '记录');
  }
  function verify() {
    for (const [name, value] of observed) {
      ensure(read(path.join(project, name)) === value, '核验期间项目已变化，请刷新后重试。');
    }
  }
  return { project, get, json, verify };
}

function workspace(files, state) {
  const { project, get } = files;
  const git = stat(path.join(project, '.git'));
  ensure(!git || git.isDirectory(), '请选择版本库主检出目录，不跟随外部工作树或链接。');
  if (!git) {
    for (let dir = path.dirname(project); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      ensure(!stat(path.join(dir, '.git')), '当前目录属于上级版本库，请选择主检出目录后重新验证。');
    }
  }
  const lock = git ? '.git/axns-devflow.lock' : '_plan/autopilot/.lock';
  ensure(!stat(core.safe(project, lock)), '调度协调锁已占用，暂时无法核验。');
  let worktree = state.worktree;
  if (state.worktreeDeclared && !worktree) {
    const active = core.safe(project, '_plan/active');
    worktree = !!stat(active) && fs.readdirSync(active).some(name => name.endsWith('.pointer'));
  }
  if (worktree) {
    ensure(git && state.branch && branchExists(project, state.branch), '独立工作树需要主版本库及已存在的本地集成分支。');
    ensure(!get('_plan/.active_plan')?.trim(), '独立工作树与已有单任务指针冲突。');
  }
  return { worktree, git: !!git };
}

// 主机工具只检查本机搜索路径的文件元数据，不执行版本命令，不查询用户配置或凭据。
function onPath(project, command) {
  const suffixes = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1'] : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!path.isAbsolute(dir) || /^[\\/]{2}/.test(dir)) continue;
    try {
      const base = fs.realpathSync(dir);
      const rel = path.relative(project, base);
      if (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)) continue;
      if (suffixes.some(ext => {
        const file = stat(path.join(base, command + ext));
        return file?.isFile() && (process.platform === 'win32' || (file.mode & 0o111));
      })) return true;
    } catch { /* 跳过无权访问或不存在的搜索目录。 */ }
  }
  return false;
}
function hostChecks(report, project, doc, worktree) {
  const required = ['axns-devflow/scripts/init-workflow.cjs', 'axns-devflow-ext-autopilot/scripts/runner.cjs',
    'dsh-browser-execution/resolve.cjs', 'axns-config-dsh-env-init/scripts/init.cjs'];
  if (worktree) required.push('axns-devflow-ext-worktree/scripts/worktree.cjs');
  const found = required.filter(name => stat(path.join(skills, name))?.isFile()).length;
  log(report, '随包技能', found === required.length ? 'pass' : 'warn',
    `已找到 ${found}/${required.length} 个技能入口；不代表已安装到本机助手。`);
  const tools = new Set(Object.values(doc?.models || {}).filter(model => model.enabled).map(model => model.executor));
  if (worktree) tools.add('git');
  const missing = [...tools].filter(name => !onPath(project, name));
  log(report, '本机工具', missing.length ? 'unknown' : 'pass', `当前运行时：Node.js ${process.version}。` +
    (missing.length ? `未在项目外的搜索路径找到：${missing.join('、')}。` : tools.size ? '已定位所需命令入口。' : '') + '未执行任何外部工具。');
  log(report, '供应商与模型可用性', 'unknown', '未读取凭据或请求供应商。声明的模型、权限、额度和推理强度仍需实际调用验证。');
}

function environmentChecks(report, doc, env, cfg) {
  if (doc) {
    const missing = REQUIRED.filter(key => !Object.hasOwn(doc.scenarios, key));
    log(report, '必备场景', missing.length ? 'warn' : 'pass', missing.length ? `未配置场景：${missing.join('、')}。` : '已配置规划、一般执行和简单执行。');
  }
  const scene = doc?.scenarios.browser_operation;
  let mode = '未配置浏览器操作场景。';
  if (scene) {
    if (!scene.browser) mode = '未显式指定执行方式，当前技能默认使用本次会话。';
    else if (scene.browser.mode === 'direct') mode = '当前会话直接执行。';
    else if (scene.browser.mode === 'workflow') mode = '已指定固定工作流，未核实本机是否存在。';
    else mode = `子智能体档位：${catalog.browserRoute(doc).tier}。`;
  }
  log(report, '浏览器配置', scene?.browser ? 'pass' : 'warn', mode + '未启动浏览器。');
  const child = cfg.dsh_children;
  if (child) {
    const count = children.build(child).scenes.length;
    log(report, '子任务路由', 'pass', `子任务预设：${child.preset}；已解析 ${count} 个场景，不代表已授权委派。`);
  } else log(report, '子任务路由', 'unknown', '调度器未加载子任务预设。');
  const expected = Object.keys(env?.dsh || {}).length;
  log(report, '宿主参数期望（DSH）', 'unknown', expected ? `项目声明 ${expected} 项期望值；未读取或修改本机全局设置。` : '项目未声明期望值。');
}

// 只允许显示路由标识。禁止透传自由文本、命令、会话标识、提示词或证据正文。
function display(value) {
  if (value === undefined || value === null || value === '') return '';
  ensure(typeof value === 'string' && (value === 'Claude Code' || /^[\p{L}\p{N}_][\p{L}\p{N}_.:@+/-]{0,255}$/u.test(value)) && !value.includes('://'),
    '路由标识含不安全字符，请检查模型、供应商及推理强度。');
  checkPublic(value);
  return value;
}
function selected(cfg, stage, id = '', unit) {
  const { scenario, tier, model, route_source } = policy.resolve(cfg, id, stage, unit);
  return { stage, scenario: display(scenario), tier: display(tier), executor: display(model?.executor),
    provider: display(model?.provider), model: display(model?.model), reasoning: display(model?.reasoning), source: route_source };
}
function formatted(route, tier) {
  if (!route?.model) return '';
  return [tier, display(route.executor), `${display(route.provider)} / ${display(route.model)}`, display(route.reasoning)].filter(Boolean).join(' · ');
}

const evidenceFields = ['executor', 'provider', 'model', 'reasoning'];
const text = value => typeof value === 'string' && !!value.trim();
const timestamp = value => text(value) && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) && Date.parse(value) <= Date.now();
const sources = ['stage', 'task', 'unit', 'default', 'inherited'];
function recordedRoute(record) {
  const route = record?.effective_route, evidence = record?.route_evidence;
  if (record?.route_status !== 'route_verified' || evidence?.source !== 'platform_session_header' ||
      evidence.verified !== true || !route?.executor || !route.model || !route.provider ||
      !evidenceFields.every(key => (route[key] ?? null) === (evidence[key] ?? null))) return '';
  policy.model(route);
  return formatted(route);
}
function publicRoute(value) {
  if (!value) return undefined;
  const route = policy.model(value, 'route');
  return Object.fromEntries(evidenceFields.map(key=>[key,display(route[key])]));
}
function knownSelection(result, snapshot) {
  if(!snapshot) return;
  const validId=value=>typeof value==='string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
  ensure(validId(snapshot.preset) && (snapshot.scenario==null || validId(snapshot.scenario)), '工单场景来源不完整，请核实原记录');
  ensure(snapshot.config_sha256==null || (typeof snapshot.config_sha256==='string' && /^[a-f0-9]{64}$/.test(snapshot.config_sha256)), '工单来源摘要无效');
  result.scene=display(snapshot.scenario); result.preset=display(snapshot.preset); result.configHash=snapshot.config_sha256||'';
  if(snapshot.route){result.expectedRoute=publicRoute(snapshot.route);result.configured=formatted(result.expectedRoute);}
}
function taskReport(files, cfg, id, area, configHash) {
  const { get, json, project } = files;
  const invalid = '任务未登记或身份不符，请核实任务编号及工作区。';
  try { core.id(id); } catch { throw new DeploymentError(invalid); }
  if (area.worktree) {
    const pointer = json(`_plan/active/${id}.pointer`);
    ensure(pointer?.task_id === id && pointer.branch === `task/${id}` &&
      ['claimed', 'blocked', 'escalated', 'finishing', 'completed'].includes(pointer.status) &&
      typeof pointer.holds_claims === 'boolean' && Array.isArray(pointer.depends_on) &&
      pointer.worktree === path.join(project, '.worktrees', id) &&
      isDeepStrictEqual(pointer, json(`.worktrees/${id}/_plan/process/${id}/parallel.json`)), invalid);
    pointer.depends_on.forEach(core.id);
  } else ensure(get('_plan/.active_plan')?.trim() === id, invalid);
  const dir = `_plan/autopilot/${id}`;
  const stage = json(`${dir}/stage.json`), window = json(`${dir}/window.json`);
  ensure(stage?.task_id === id && core.STAGES.includes(stage.stage) && text(stage.owner) &&
    ['ready', 'running', 'completed', 'failed'].includes(stage.state) && timestamp(stage.updated_at),
    '没有匹配的任务阶段记录，无法推断本次路由。');
  const { stage: name, state: status } = stage;
  const unit = stage.next_unit === undefined ? null : units.validate(stage.next_unit);
  ensure(!unit || stages.includes(stage.next_unit_stage), '短工单未登记有效阶段。');
  const route = selected(cfg, name, id, stage.next_unit_stage === name ? unit?.spec : null);
  const result = {id,stage:name,status,scene:'',preset:'',configHash:'',source:'',configured:'',effective:'',evidence:''};
  // 未领取的短单才根据当前项目解析；运行中和历史阶段只能引用本次派发留下的快照。
  if (!window && status==='ready') {
    result.source=route.source; result.configured=formatted(route,route.tier);
    result.scene=route.scenario; result.preset=display(cfg.model_catalog?.preset);result.configHash=configHash;
    if(route.model)result.expectedRoute=publicRoute(Object.fromEntries(evidenceFields.filter(k=>route[k]).map(k=>[k,route[k]])));
  }
  const binding = record => record?.task_id === id && record.stage === name && record.owner === stage.owner &&
    typeof record.dispatch_id === 'string' && /^[0-9a-f]{64}$/.test(record.dispatch_id);
  // 已派发窗口采用当时的声明；不得以当前模型表反推正在运行的会话。
  if (window) {
    const request = window.request;
    ensure(binding(window) && binding(request) && window.dispatch_id === request.dispatch_id, '窗口与当前任务派发身份不符。');
    result.source = sources.includes(request.route_source) ? request.route_source : '';
    result.configured = request.route ? formatted(policy.model(request.route)) : '';
    if (request.launch_context) knownSelection(result,{...request.launch_context,route:request.route,config_sha256:request.config_sha256});
    if (status === 'running' && window.phase === 'running' && timestamp(window.acknowledged_at) && text(window.session_id) &&
        request.route && policy.routeMatches(request.route, window.effective_route)) {
      result.effective = recordedRoute(window);
      if (result.effective) result.actualRoute=publicRoute(window.effective_route);
      if (result.effective) result.evidence = '接管记录中的平台会话请求头；不证明模型调用成功。';
    }
  }
  // 仅按阶段最后一次派发定位回执。交接后的 ready 不能借用上一短工单的证据。
  if (['completed', 'failed'].includes(status) && stage.last_dispatch_id) {
    const dispatch = stage.last_dispatch_id;
    ensure(typeof dispatch === 'string' && /^[0-9a-f]{64}$/.test(dispatch), '任务派发标识无效。');
    const receipt = json(`${dir}/receipts/${dispatch}.json`);
    ensure(binding(receipt) && receipt.dispatch_id === dispatch && receipt.at === stage.updated_at &&
      receipt.evidence === stage.evidence && receipt.session_id === stage.last_session_id &&
      (status === 'completed' ? receipt.outcome === 'complete' && receipt.head === stage.completed_head &&
        receipt.worktree_snapshot === stage.completed_worktree : ['fail', 'interrupt'].includes(receipt.outcome)),
      '任务回执缺失或与当前阶段身份不符。');
    if (!window && sources.includes(receipt.route_source)) {
      result.source = receipt.route_source;
    }
    if (!window) knownSelection(result,receipt.launch_snapshot);
    if (text(receipt.session_id) && text(receipt.evidence)) {
      relative(receipt.evidence);
      result.effective = recordedRoute(receipt);
      if(result.effective) result.actualRoute=publicRoute(receipt.effective_route);
      if (result.effective) result.evidence = '本阶段执行回执记录了平台会话请求头；仅代表历史记录，不证明当前可用。';
    }
  }
  return result;
}

function verifyProject({ project, taskId }) {
  const report = { state: 'error', modelFile: '', configHash: '', preset: '', routes: [], checks: [] };
  try {
    const root = fs.realpathSync(absolute(project, true));
    const files = snapshot(root);
    const { state, config, local, doc, model, env, info } = inspectProject(files.get);
    ensure(!info.autopilot || state.config, '已启用调度，但尚未登记调度配置文件。');
    const area = workspace(files, state);
    const linked = info.autopilot && info.associate && !!doc;
    const cfg = core.config(config, linked ? catalog.compile(doc) : null);
    if (info.autopilot) acceptance.parse(files.get(acceptance.CONFIG));
    if (doc) {
      report.modelFile = model;
      report.configHash = digest(files.get(model));
      report.preset = doc.active_preset;
    }
    const switched = cfg.caps.switch_model.enabled;
    log(report, '工作流骨架', info.initialized ? 'pass' : 'warn', info.initialized ? '流程入口与项目基线已就绪。' : '缺少流程入口或项目基线，请先完成初始化。');
    report.checks.push(...require('./plan-facts.cjs').planChecks(root, {worktree:area.worktree,enabled:info.autopilot,execution:info.execution}));
    log(report, '工作区', 'pass', area.worktree ? '独立工作树，本地集成分支存在。' :
      (area.git ? '主版本库的单任务工作区。' : '非版本库项目，使用单任务工作区。'));
    log(report, '调度与自动执行', info.autopilot && info.execution ? 'pass' : 'warn', !info.autopilot ? '未启用调度扩展。' :
      (info.execution ? '允许调度器接收新任务；本次核验不派发。' : '调度器只提供建议，自动执行已关闭。'));
    log(report, '模型关联与切换', linked && switched ? 'pass' : 'warn', !doc ? '未发现项目模型表。' :
      !info.associate ? '未关联项目模型。' : !info.autopilot ? '模型表已保存，调度器未加载。' :
        !switched ? '已关闭模型切换，沿用会话模型。' : '调度配置已采用项目模型表。');
    const assoc = local.model_association;
    if (assoc && (assoc.preset !== report.preset || assoc.workspace_mode !== state.taskWorkspace)) {
      log(report, '关联一致性', 'warn', '关联记录与当前工作区或预设不同，按调度器读取的活动预设解析。');
    }
    if (linked && switched) {
      report.routes = stages.map(stage => selected(cfg, stage));
      const explicit = report.routes.filter(route => route.source === 'stage').length;
      const overrides = Object.keys(cfg.launch.tasks).length;
      log(report, '阶段模型覆盖', explicit === stages.length ? 'pass' : 'warn',
        `已为 ${explicit}/${stages.length} 个阶段指定场景；其余按默认路由解析。任务级覆盖 ${overrides} 项，短工单优先。`);
    }
    environmentChecks(report, doc, env, cfg);
    hostChecks(report, root, doc, area.worktree);
    if (!info.initialized) report.state = 'uninitialized';
    else if (!doc || !info.associate) report.state = 'unlinked';
    else if (!info.autopilot || !switched) report.state = 'disabled';
    else report.state = 'loaded';
    if (taskId !== undefined && report.state === 'loaded') {
      report.task = taskReport(files, cfg, taskId, area,report.configHash);
      log(report, '工单执行记录', report.task.effective ? 'pass' : 'unknown', report.task.evidence || '未找到匹配的请求头回执，不能以声明代替实际使用的模型。');
    } else if (taskId !== undefined) log(report, '工单执行记录', 'unknown', '项目未加载调度路由，未追踪工单。');
    ensure(isDeepStrictEqual(area, workspace(files, state)), '核验期间工作区已变化，请刷新后重试。');
    files.verify();
    return report;
  } catch (error) {
    // 解析器错误可能包含绝对路径、原始内容或用户输入；仅输出受控诊断。
    const detail = error instanceof DeploymentError ? error.message : '项目配置或运行记录无效，请核实格式、文件权限及链接。';
    return { state: 'error', modelFile: '', configHash: '', preset: '', routes: [], checks: [{ label: '项目核验', status: 'fail', detail }] };
  }
}


// 只取项目模型表快照；场景试算不写入预设，不接管在途任务，也不创建调用。
function previewScene(input) {
  const {project,scene,preset,baseRevision,sensitive}=input;
  const key=value=>typeof value==='string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
  ensure(Object.keys(input).every(k=>['action','project','scene','preset','baseRevision','sensitive'].includes(k)) &&
    input.action==='previewScene' && key(scene) && key(preset) && typeof sensitive==='boolean' && typeof baseRevision==='string' && /^[a-f0-9]{64}$/.test(baseRevision),'场景试算参数无效');
  const {deploy}=require('./deployment.cjs');
  const data=deploy({action:'readProject',project});
  ensure(data.projectRevision===baseRevision,'项目配置已变化，请重新读取后再试算');
  const doc=data.config;
  ensure(doc && Object.hasOwn(doc.presets,preset),'所选预设在项目中不存在，请核实项目模型表');
  ensure(Object.hasOwn(doc.scenarios,scene),'场景未登记，请选择已有场景，不自动换用默认模型');
  const files=snapshot(fs.realpathSync(absolute(project,true)));
  const current=inspectProject(files.get);
  ensure(isDeepStrictEqual(current.doc,doc),'读取期间模型表发生变化，请刷新');
  const human=acceptance.parse(files.get(acceptance.CONFIG));
  const selectedPolicy=doc.presets[preset];
  const stagesUsing=Object.keys(doc.stage_scenarios).filter(k=>doc.stage_scenarios[k]===scene);
  const source=[preset===doc.active_preset?'项目活动方案':'仅对照，未切换',selectedPolicy.scenarios?.[scene]?.tier?'场景指定':'继承方案默认',stagesUsing.join('、')].filter(Boolean).join(' · ');
  const {guide}=require(path.join(skills,'axns-devflow/scripts/lib/scene-guide.cjs'));
  const advice=guide(scene,{intent:'execute',sensitive,registered:false});
  const constraints=[];
  const {info,config}=current;
  if(!info.initialized)constraints.push('流程骨架未补齐');
  if(!info.autopilot || !info.associate || config.capabilities?.switch_model?.enabled===false)constraints.push('调度器未采用项目选模，以下只作配置预览');
  if(config.execution?.require_progress_manifest)constraints.push('必须保留执行清单');
  if(human.enabled)constraints.push(human.blocking?'人工验收未通过不得结案':'人工验收待单独确认');
  let resource='',delegation='',available=false;
  const format=r=>[r.executor, r.provider, r.model, r.reasoning].filter(Boolean).map(display).join(' / ');
  try {
    const choice=catalog.preview(doc,preset,scene);
    const browser=scene==='browser_operation' ? doc.scenarios[scene].browser?.mode ?? 'direct' : '';
    if(browser==='direct')resource='浏览器：沿用当前会话，不另选模型';
    else if(browser==='workflow')resource='浏览器：使用本机固定工作流，须先核实存在且已授权';
    else if(browser==='subagent'){
      const route=catalog.browserRoute(doc,preset);
      resource='浏览器子智能体 · '+format({...route.model,reasoning:route.reasoning});
      if(!route.model.supports_vision)constraints.push('未声明视觉能力，不得据此认定可做视觉验收');
    } else resource=format(choice.route);
    const team=choice.team;
    const child=doc.dsh && catalog.children(doc).scenes.find(row=>row.scenario===scene);
    delegation=team?.enabled ? (team.mode==='subagent'?'普通子智能体':'智能体团队') : '场景未显式开启委派';
    if(child)delegation+='；子级方案 '+doc.dsh.child_preset+'：'+format(child.route)+'（仅在对应父会话开启并获授权时适用）';
    available=true;
  } catch(e) {
    const failure=String(e.message);
    resource=failure.includes('尚未启用')?'所选方案引用了未启用的模型':failure.includes('推理')?'推理强度与所选模型不兼容':failure.includes('执行工具')?'执行工具与所选方案不匹配':'无法解析该方案，请核对模型、场景及协作设置';
    constraints.push('本次试算无效，不替换路由；不影响其他独立工作');
  }
  files.verify();
  ensure(deploy({action:'inspect',project}).projectRevision===baseRevision,'试算期间项目配置已变化，请重新读取');
  return {scene,preset,baseRevision,sensitive,available,source,resource,delegation,...advice,guard:constraints.join('；')};
}
module.exports = {verifyProject,previewScene};
