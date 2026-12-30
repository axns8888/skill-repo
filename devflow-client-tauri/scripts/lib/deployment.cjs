'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { isDeepStrictEqual } = require('node:util');
const { spawnSync } = require('node:child_process');
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');

const skills = ['../../skills', '../../../skills'].map(dir => path.resolve(__dirname, dir))
  .find(dir => fs.existsSync(path.join(dir, 'axns-devflow/scripts/init-workflow.cjs')));
const init = path.join(skills, 'axns-devflow/scripts/init-workflow.cjs');
const projects = require(path.join(skills, 'axns-devflow/scripts/lib/model-project.cjs'));
const { validateEnvironment } = require(path.join(skills, 'axns-devflow/scripts/lib/portable-environment.cjs'));
const catalog = require(path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib/model-config.cjs'));
const core = require(path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib/core.cjs'));
const agents = 'AGENTS.md', autopilot = '_plan/autopilot.json', settings = '.devflow/settings.json';
const environment = '.devflow/environment.json', defaultModel = '_plan/model-routing.json';
const candidates = [defaultModel, 'model-routing.json'];
const maxFile = 2 * 1024 * 1024, maxRecord = 16 * 1024 * 1024;
const identity = /^[0-9a-f]{64}$/;
const operationKey = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const digest = data => createHash('sha256').update(data).digest('hex');
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
function json(text) {
  try { return JSON.parse(text.replace(/^\uFEFF/, '')); }
  catch { throw new DeploymentError('项目配置或备份不是有效的 JSON'); }
}
const format = data => JSON.stringify(data, null, 2) + '\n';
const object = data => data !== null && typeof data === 'object' && !Array.isArray(data);
class DeploymentError extends Error {}
function check(ok, message = '项目配置无法识别，请先检查后再部署') {
  if (!ok) throw new DeploymentError(message);
}
function inside(base, file) {
  const rel = path.relative(base, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}
function absolute(input, required) {
  check(typeof input === 'string' && path.isAbsolute(input) && !/^[\\/]{2}|[\x00-\x1f]/.test(input), '请指定本机绝对目录');
  const dir = path.resolve(input);
  check(dir !== path.parse(dir).root && !dir.slice(path.parse(dir).root.length).includes(':'), '不支持此目录');
  projects.safeParents(path.join(dir, 'placeholder'));
  if (required) {
    check(stat(dir)?.isDirectory(), '项目目录不存在或为链接');
    check(!dir.split(path.sep).some(part => part.toLowerCase() === '.git'), '不能部署到版本库内部目录');
  }
  return dir;
}
function safe(file) {
  projects.safeParents(file);
  const info = stat(file);
  check(!info || (info.isFile() && info.nlink === 1), '配置或备份路径存在链接或文件类型冲突');
  return info;
}
function readBytes(file, limit = maxFile) {
  const info = safe(file);
  if (!info) return null;
  check(info.size <= limit, '配置或备份文件过大');
  // 打开后用句柄确认文件身份，再按受限长度读取，避免检查和读取之间替换为外部链接。
  const same = value => value?.isFile() && value.nlink === 1 && value.dev === info.dev && value.ino === info.ino && value.size === info.size;
  const changed = '读取期间配置或备份已变化，请重新读取';
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
  const bytes = Buffer.alloc(info.size);
  try {
    check(same(fs.fstatSync(fd)), changed);
    for (let offset = 0; offset < bytes.length;) {
      const length = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      check(length > 0, changed);
      offset += length;
    }
    check(same(safe(file)), changed);
  } finally { fs.closeSync(fd); }
  return bytes;
}
function read(file, limit = maxFile) {
  const bytes = readBytes(file, limit);
  if (!bytes) return null;
  const text = bytes.toString('utf8');
  check(Buffer.from(text).equals(bytes), '仅支持有效的 UTF-8 文件');
  return text;
}
function relative(name) {
  check(typeof name === 'string' && name.length > 0 && name.length <= 4096 && !/[\\:*?"<>|\x00-\x1f\x7f]/.test(name) &&
    name.split('/').every(part => part && !/[. ]$/.test(part) && !/^\.git$/i.test(part) &&
      !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)), '拒绝项目外部或不安全的配置路径');
  return name;
}
function skeleton(project) {
  const base = fs.realpathSync(os.tmpdir());
  check(!inside(project, base), '临时目录不能位于目标项目内');
  const tmp = fs.mkdtempSync(path.join(base, 'devflow-init-'));
  try {
    const result = spawnSync(process.execPath, [init, '--project-root', tmp, '--project-name', path.basename(project),
      '--no-host-settings'], { cwd: tmp, stdio: 'ignore', windowsHide: true, timeout: 20000,
      env: { ...process.env, NODE_OPTIONS: '', NODE_PATH: '' } });
    check(result.status === 0, '生成初始化模板失败，请检查便携包是否完整');
    const files = new Map();
    function walk(dir, prefix) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const name = relative(prefix + entry.name), file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file, name + '/');
        else if (name !== defaultModel) {
          check(entry.isFile() && /^_(doc|plan)\//.test(name), '初始化模板包含异常路径');
          files.set(name, read(file));
        }
      }
    }
    walk(tmp, '');
    return files;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const branchName = name => typeof name === 'string' && /^[\w][\w./-]{0,199}$/.test(name) &&
  !name.includes('..') && name.split('/').every(part => part && !part.startsWith('.') && !/\.$|\.lock$/i.test(part));
function branchExists(project, name) {
  check(branchName(name), '集成分支格式无效');
  const ref = 'refs/heads/' + name;
  const loose = read(path.join(project, '.git', ref));
  if (loose !== null) return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(loose.trim());
  const packed = read(path.join(project, '.git/packed-refs'), maxRecord) || '';
  return packed.split(/\r?\n/).some(line => line.endsWith(' ' + ref) && /^(?:[a-f0-9]{40}|[a-f0-9]{64}) /.test(line));
}
function branchNames(project) {
  const names = new Set();
  const walk = (dir, prefix = '') => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (names.size >= 200) break;
      const rel = prefix + entry.name, full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel + '/');
      else if (entry.isFile() && branchName(rel) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(read(full, maxRecord)?.trim() ?? '')) names.add(rel);
    }
  };
  walk(path.join(project, '.git', 'refs', 'heads'));
  const packed = read(path.join(project, '.git/packed-refs'), maxRecord) || '';
  for (const line of packed.split(/\r?\n/)) {
    if (names.size >= 200) break;
    const match = /^(?:[a-f0-9]{40}|[a-f0-9]{64}) refs\/heads\/(.+)$/.exec(line.trim());
    if (match && branchName(match[1])) names.add(match[1]);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}
function declarations(text) {
  const current = core.agents(text);
  const branch = [...text.matchAll(/^integration_branch:[ \t]*(.*?)[ \t]*$/gm)];
  check(branch.length <= 1 && (!branch.length || branchName(branch[0][1])));
  check(!/^autopilot_config:/m.test(text) || current.config === autopilot, '仅支持标准调度配置路径');
  const ext = text.match(/^extensions:[ \t]*(?:\[([^\]\r\n]*)\][ \t]*|\r?\n((?:[ \t]+-[^\r\n]*(?:\r?\n|$))+))/m);
  const raw = ext?.[0].trimEnd();
  check(!/^extensions:/m.test(text) || (raw && (ext[2] || /^[ \t]*$/.test(text.slice(ext.index + raw.length).split(/\r?\n/)[0]))));
  const values = ext?.[2] ? ext[2].trimEnd().split(/\r?\n/).map(line => line.replace(/^[ \t]+-/, '')) : (ext?.[1] || '').split(',');
  const names = values.map(value => value.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean);
  check(names.every(name => /^[\w.-]+$/.test(name)) && new Set(names).size === names.length);
  return { ...current, names, raw, branch: branch[0]?.[1] || '' };
}
function updateAgents(text, state, opts) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  function set(key, value) {
    const line = key + ': ' + value, re = new RegExp('^' + key + ':.*$', 'm');
    if (re.test(text)) text = text.replace(re, line);
    else text += (text && !text.endsWith('\n') ? eol : '') + line + eol;
  }
  const names = state.names.filter(name => !['worktree', 'autopilot'].includes(name));
  if (opts.autopilot) names.push('autopilot');
  if (opts.worktree) names.push('worktree');
  if (state.enabled !== opts.autopilot || state.worktree !== opts.worktree) {
    if (state.worktreeDeclared && !state.worktree && !opts.worktree) names.push('worktree');
    const value = '[' + names.join(', ') + ']';
    if (state.raw) {
      const at = text.search(/^extensions:/m);
      text = text.slice(0, at) + 'extensions: ' + value + text.slice(at + state.raw.length);
    } else if (names.length) set('extensions', value);
  }
  if (state.worktree !== opts.worktree || !/^task_workspace:/m.test(text)) set('task_workspace', opts.worktree ? 'worktree' : 'single');
  if (opts.branch && state.branch !== opts.branch) set('integration_branch', opts.branch);
  if (opts.autopilot && !state.config) set('autopilot_config', autopilot);
  const next = declarations(text);
  check(next.enabled === opts.autopilot && next.worktree === opts.worktree);
  return text;
}

// 模型和环境的结构由技能白名单校验；允许的说明文字、标识和文件名也不能携带常见凭据。
const secretPatterns = [
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/,
  /(?:^|[^a-z0-9])(?:sk[-_]|gh[pousr]_|github_pat_|glpat-|xox[baprs]-|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.|hf_[a-z0-9]{16,}|AIza[\w-]{30,})/i,
  /(?:bearer|basic)\s+\S|-----BEGIN [^-]*PRIVATE KEY|(?:^|[\s/])[^/\s:@]+:[^/\s@]+@/i,
  /(?:api[-_ ]?key|access[-_ ]?key(?:[-_ ]?id)?|passw(?:or)?d|secret(?:[-_ ]?key)?|private[-_ ]?key|token|authorization|cookie|sessionid|密钥|令牌|密码)\s*['"]?\s*[:=]/i,
  /(?:api[-_ ]?key|access[-_ ]?token|password|secret)\s+['"]?[a-z0-9_+./-]{8,}/i,
];
function checkPublic(value) {
  if (typeof value === 'string') {
    const normalized = value.normalize('NFKC');
    check(!secretPatterns.some(pattern => pattern.test(normalized)), '配置中存在疑似凭据或不可显示字符，已拒绝读取或部署');
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) { checkPublic(key); checkPublic(item); }
  }
}
function portableEnvironment(data) {
  try { validateEnvironment(data); }
  catch { throw new DeploymentError('项目环境无效，请检查字段、版本与大小限制'); }
  checkPublic(data);
  return data;
}
function modelTable(source) {
  if (source === null) return null;
  let doc;
  try { doc = catalog.parse(source); }
  catch { throw new DeploymentError('项目模型表无效，拒绝读取或覆盖，请先核实模型表结构和引用'); }
  // 不能让数组等非字符串引用经隐式键转换通过模型表校验。
  const string = id => typeof id === 'string';
  check(Object.values(doc.stage_scenarios).every(string) &&
    Object.values(doc.presets).every(preset => preset.scenarios !== null) &&
    (!doc.dsh || (string(doc.dsh.child_preset) && doc.dsh.scenarios.every(string) &&
      (doc.dsh.native_reasoning_models === undefined || doc.dsh.native_reasoning_models?.every(string)))));
  checkPublic(doc);
  return doc;
}
function compile(doc) {
  try {
    const compiled = catalog.compile(doc);
    if (doc.scenarios.browser_operation?.browser?.mode === 'subagent') catalog.browserRoute(doc);
    return compiled;
  } catch { throw new DeploymentError('模型表或活动预设无效，请核实场景与可用模型'); }
}
function modelSource(doc) {
  const pretty = format(doc), source = Buffer.byteLength(pretty) <= catalog.MAX_BYTES ? pretty : JSON.stringify(doc);
  validateSelection(modelTable(source));
  return source;
}
function validateSelection(doc) {
  check(doc && projects.REQUIRED.every(id => Object.hasOwn(doc.scenarios, id)), '请补齐规划、一般执行、简单执行场景');
  compile(doc);
}

// 只解析受支持的项目声明，不执行项目命令、版本库钩子或用户程序。
function projectHeader(get) {
  const text = (get(agents) || '').replace(/^\uFEFF/, '');
  const state = declarations(text);
  checkPublic(state.branch);
  const raw = get(autopilot);
  check((raw !== null) === Boolean(state.config), '项目调度配置与声明不匹配，请先登记或修复');
  const config = raw === null ? { version: 1 } : json(raw);
  check(object(config) && !('models' in config || 'tiers' in config), '存在旧版内联模型路由，请先迁移');
  check(!config.execution?.command && config.execution?.adapter !== 'command', '已有命令派发配置，拒绝部署或回滚，请先人工核实');
  const source = get(settings);
  const local = source === null ? { version: 1, model_association: null } : json(source);
  check(local?.version === 1 && Object.hasOwn(local, 'model_association'));
  const assoc = local.model_association;
  check(assoc === null || (object(assoc) && Object.keys(assoc).length === 2 && ['single', 'worktree'].includes(assoc.workspace_mode) &&
    typeof assoc.preset === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(assoc.preset)), '已有模型关联格式不受支持，拒绝覆盖');
  checkPublic(assoc);
  return { text, state, config, local, hasSettings: source !== null };
}
function inspectProject(get) {
  const { text, state, config, local, hasSettings } = projectHeader(get);
  let model = config.model_config_file;
  if (model !== undefined) {
    relative(model);
    checkPublic(model);
    check(/\.json$/i.test(model) && ![settings, autopilot, environment].includes(model.toLowerCase()) && get(model) !== null, '已登记模型表缺失或路径不受支持');
  } else {
    const found = candidates.filter(name => get(name) !== null);
    check(found.length <= 1, '存在多份模型表，请先明确登记项目模型表');
    model = found[0] || defaultModel;
  }
  const doc = modelTable(get(model));
  const envSource = get(environment);
  check(envSource === null || Buffer.byteLength(envSource) <= 64 * 1024, '项目环境文件过大');
  const env = envSource === null ? undefined : portableEnvironment(json(envSource));
  // 与调度核心保持一致：没有设置文件时按原有模型表加载；显式 null 才关闭关联。
  const associate = local.model_association !== null || (!hasSettings && state.enabled && !!state.config && doc !== null);
  let execution;
  try { execution = core.config(config, associate && doc ? compile(doc) : null).execution.enabled; }
  catch { throw new DeploymentError('项目调度配置或模型引用无效，请核实已有工单覆盖和预设'); }
  const initialized = get('_plan/prompts/project.md') !== null && get('_plan/flow.md') !== null;
  const info = { initialized, associate, worktree: state.worktree, branch: state.branch || 'main', autopilot: state.enabled, execution };
  return { text, state, config, local, model, doc, env, info };
}

// 不为对象键序、缩进、换行或字节顺序标记的差异重写项目已有内容。
function preserve(get, name, previous, desired, content) {
  const before = get(name);
  return before !== null && isDeepStrictEqual(previous, desired) ? before : content;
}
function planApply(req, current, get) {
  const opts = req.options;
  check(object(opts) && Object.keys(opts).length === 6 && ['initialize', 'associate', 'worktree', 'autopilot', 'execution'].every(key => typeof opts[key] === 'boolean') &&
    (opts.branch === '' || branchName(opts.branch)), '请填写有效的项目部署选项');
  check(!opts.execution || opts.autopilot, '自动执行需要启用调度');
  const { model, text, state, config, local } = current;
  const desired = new Map();
  if (opts.initialize) {
    for (const [name, content] of skeleton(req.project)) {
      check(name.toLowerCase() !== model.toLowerCase(), '模型路径与初始化模板冲突');
      if (get(name) === null) desired.set(name, content);
    }
  }
  desired.set(model, preserve(get, model, current.doc, req.config, modelSource(req.config)));
  if (Object.hasOwn(req, 'environment')) {
    const env = portableEnvironment(req.environment);
    desired.set(environment, preserve(get, environment, current.env, env, JSON.stringify(env) + '\n'));
  }
  const nextLocal = { ...local, model_association: opts.associate
    ? { workspace_mode: opts.worktree ? 'worktree' : 'single', preset: req.config.active_preset } : null };
  desired.set(settings, preserve(get, settings, local, nextLocal, format(nextLocal)));
  const bom = get(agents)?.startsWith('\uFEFF') ? '\uFEFF' : '';
  desired.set(agents, bom + updateAgents(text, state, opts));
  if (state.config || opts.autopilot) {
    const nextConfig = { ...config };
    if (!state.config || opts.execution !== current.info.execution) {
      nextConfig.execution = { ...(config.execution || { timeout_seconds: 30, require_units: true }), enabled: opts.execution, adapter: 'session' };
    }
    desired.set(autopilot, preserve(get, autopilot, config, nextConfig, format(nextConfig)));
  }
  return desired;
}

function storage(project) {
  const home = absolute(process.env.DEVFLOW_DEPLOY_HOME, false);
  check(!inside(project, home) && !inside(home, project), '部署备份目录不得与项目目录重叠');
  for (let dir = path.dirname(project); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (inside(dir, home)) check(!stat(path.join(dir, '.git')), '部署备份不得放在项目仓库内');
  }
  const dir = path.join(home, digest(project));
  projects.safeParents(path.join(dir, 'placeholder'));
  return dir;
}
function keyFor(dir, create) {
  const file = path.join(dir, '.key');
  if (create && !safe(file)) fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  const value = read(file, 64);
  check(identity.test(value), '本地备份校验信息丢失');
  return value;
}
const sign = (data, key) => createHmac('sha256', key).update(data).digest('hex');
function loadRecord(dir, id, project) {
  check(typeof id === 'string' && identity.test(id), '回滚记录编号无效');
  const data = read(path.join(dir, id + '.json'), maxRecord);
  check(data !== null && id === sign(data, keyFor(dir, false)), '备份缺失或已被篡改，拒绝回滚');
  const record = json(data);
  check(record.version === 1 && record.project === project && ['apply', 'rollback'].includes(record.kind));
  check(record.operationId===undefined || (typeof record.operationId==='string' && operationKey.test(record.operationId)), '部署操作标识无效');
  return record;
}
function history(dir, project) {
  if (!stat(dir)) return { records: [] };
  const records = fs.readdirSync(dir).filter(file => /^[0-9a-f]{64}\.json$/.test(file)).map(file => {
    const id = file.slice(0, -5), { time, kind, operationId } = loadRecord(dir, id, project);
    return { id, time, kind, ...(operationId ? {operationId} : {}) };
  });
  return { records: records.sort((a, b) => b.time.localeCompare(a.time)) };
}
function planRollback(record, get, model) {
  const desired = new Map();
  const targets = new Set([agents, autopilot, settings, environment, model]);
  let templates;
  for (const { name, before, after } of record.changes) {
    relative(name);
    // Even an authenticated backup cannot direct an arbitrary project write.
    if (!targets.has(name)) {
      templates ??= skeleton(record.project);
      check(templates.has(name) && (before === null || after === null), '回滚目标不属于当前项目部署文件');
    }
    check(!desired.has(name) && (before === null || typeof before === 'string'));
    check(get(name) === after, '部署后项目文件已变化，拒绝覆盖，请先人工核实');
    desired.set(name, before);
  }
  return desired;
}
function guardWorkspace(project, current, next, overwriteActive = false) {
  const changed = current.state.worktreeDeclared !== next.state.worktreeDeclared || current.info.worktree !== next.info.worktree ||
    current.state.branch !== next.state.branch;
  if (changed && !overwriteActive) {
    const dir = path.join(project, '_plan/active');
    projects.safeParents(path.join(dir, 'placeholder'));
    check(!read(path.join(project, '_plan/.active_plan'))?.trim() &&
      (!stat(dir) || !fs.readdirSync(dir).some(file => /\.pointer$/i.test(file))), '已有活动任务，不允许切换工作区或集成分支');
  }
  if (next.info.worktree) {
    check(next.state.branch && branchExists(project, next.state.branch), '独立工作区需要存在的本地集成分支');
  }
}

function writeChange(project, { name, before, after }, createdDirs, beforePublish) {
  const file = path.join(project, relative(name));
  const fresh = () => check(Buffer.isBuffer(before) ? readBytes(file)?.equals(before) : read(file) === before,
    '写入期间项目文件发生变化，已停止');
  fresh();
  if (after === null) { fs.unlinkSync(file); return; }
  const dir = path.dirname(file);
  let at = project;
  for (const segment of name.split('/').slice(0, -1)) {
    at = path.join(at, segment);
    if (!stat(at)) { fs.mkdirSync(at); createdDirs.add(at); }
    check(stat(at)?.isDirectory(), '部署目录发生变化');
  }
  const tmp = path.join(dir, '.devflow-' + randomUUID() + '.tmp');
  fresh();
  const fd = fs.openSync(tmp, 'wx', 0o600);
  let original;
  const ours = () => {
    const info = safe(tmp);
    return info && info.dev === original?.dev && info.ino === original?.ino;
  };
  try {
    try { original = fs.fstatSync(fd); fs.writeFileSync(fd, after); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    beforePublish?.(original);
    check(ours() && readBytes(tmp)?.equals(Buffer.from(after)), '写入期间临时文件发生变化，已停止');
    fresh();
    if (before === null) fs.linkSync(tmp, file);
    else fs.renameSync(tmp, file);
  } finally {
    // 仅清理由本次创建的同一个临时文件；新建目标使用硬链接，发布后链接数暂时为二。
    projects.safeParents(tmp);
    const info = stat(tmp);
    if (info?.isFile() && info.dev === original?.dev && info.ino === original?.ino) fs.unlinkSync(tmp);
  }
}
function noPending(dir, own) {
  projects.safeParents(path.join(dir, 'placeholder'));
  check(!stat(dir) || !fs.readdirSync(dir).some(name => /\.pending$/i.test(name) && name !== own),
    '本机有未完成的项目备份，请先只读核实，不要重复写入');
}
function withDeploymentLock(dir, work) {
  noPending(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const lock = path.join(dir, '.lock');
  projects.safeParents(lock);
  try { fs.mkdirSync(lock); } catch { throw new DeploymentError('当前项目正在部署，请稍后重新预览'); }
  const original = stat(lock);
  function verifyLock(own) {
    projects.safeParents(lock);
    const now = stat(lock);
    check(now?.isDirectory() && now.dev === original.dev && now.ino === original.ino, '部署锁发生变化，请保留现场并人工核实');
    noPending(dir, own);
  }
  try { verifyLock(); return work(verifyLock); }
  finally {
    projects.safeParents(lock);
    const now = stat(lock);
    if (now?.isDirectory() && now.dev === original.dev && now.ino === original.ino) fs.rmdirSync(lock);
  }
}
function commit(dir, project, kind, changes, verify, verifyLock, operationId) {
  const data = JSON.stringify({ version: 1, project, time: new Date().toISOString(), kind, changes, nonce: randomUUID(), ...(operationId ? {operationId} : {}) });
  check(Buffer.byteLength(data) <= maxRecord, '本次备份过大，请分次操作');
  const key = keyFor(dir, true), id = sign(data, key);
  const pending = path.join(dir, id + '.pending'), saved = path.join(dir, id + '.json');
  fs.writeFileSync(pending, data, { flag: 'wx', mode: 0o600, flush: true });
  const done = [], created = new Set();
  try {
    verifyLock(path.basename(pending));
    check(read(pending, maxRecord) === data, '本地备份校验失败');
    verify(false);
    for (const change of changes) {
      writeChange(project, change, created);
      done.push(change);
    }
    verify(true);
    verifyLock(path.basename(pending));
    check(read(pending, maxRecord) === data && keyFor(dir, false) === key && !stat(saved), '备份发生变化');
    fs.renameSync(pending, saved);
    return id;
  } catch (error) {
    let recovered = true;
    for (const { name, before, after } of done.reverse()) {
      try {
        writeChange(project, { name, before: after, after: before }, created);
        if (read(path.join(project, name)) !== before) recovered = false;
      } catch { recovered = false; }
    }
    for (const dir of [...created].sort((a, b) => b.length - a.length)) {
      try { projects.safeParents(path.join(dir, 'placeholder')); fs.rmdirSync(dir); } catch { /* only remove empty generated directories */ }
    }
    check(recovered, '部分文件无法自动还原，已保留本地应急备份，请人工核实');
    fs.unlinkSync(pending);
    throw error;
  }
}

// 差异只展示明确选取的结构字段。名称、描述、备注和工作流内容只显示修改标记。
function summaryFields({ info, state, local, doc, env }) {
  const fields = new Map();
  function put(field, value, hidden = false) {
    if (value !== undefined) fields.set(field, { value, hidden });
  }
  put('工作流已初始化', info.initialized);
  put('工作区 · 独立工作区', info.worktree);
  put('工作区 · 集成分支', state.branch || undefined);
  put('调度 · 启用扩展', info.autopilot);
  put('调度 · 自动执行', info.execution);
  put('项目 · 关联模型', info.associate);
  put('项目 · 关联预设', local.model_association?.preset);
  put('项目 · 关联工作区', local.model_association?.workspace_mode);
  put('模型表 · 活动预设', doc?.active_preset);
  put('模型表 · 子任务预设', doc?.dsh?.child_preset);
  put('模型表 · 子任务场景', doc?.dsh?.scenarios);
  put('模型表 · 原生推理模型', doc?.dsh?.native_reasoning_models);
  put('模型表 · 说明', doc?.description, true);
  put('模型表 · 备注', doc?.notes, true);
  put('环境 · 配置版本', env?.version);
  const limits = { defaultEnabled: '团队默认启用', defaultMaxGoalRounds: '自动续跑上限', blockedAfterConsecutiveRounds: '连续受阻阈值',
    maxTasks: '团队任务上限', maxActiveSubagents: '并发子智能体上限', maxRounds: '循环轮次上限' };
  for (const [key, label] of Object.entries(limits)) put('环境 · ' + label, env?.dsh?.[key]);
  const browser = env?.browser;
  put('浏览器 · 启用', browser?.enabled);
  put('浏览器 · 默认尺寸', browser?.defaultPreset);
  put('浏览器 · 验收组合', browser?.matrix);
  for (const [stage, id] of Object.entries(doc?.stage_scenarios || {})) put('阶段 · ' + stage, id);
  for (const [id, model] of Object.entries(doc?.models || {})) {
    const prefix = '模型 · ' + id + ' · ';
    put(prefix + '启用', model.enabled);
    put(prefix + '执行器', model.executor);
    put(prefix + '供应商', model.provider);
    put(prefix + '模型编号', model.model);
    put(prefix + '推理强度', model.reasoning);
    put(prefix + '可选强度', model.supported_reasoning);
    put(prefix + '图像识别', model.supports_vision);
    put(prefix + '能力', model.strengths);
    put(prefix + '文字说明', [model.label, model.description, model.strengths_description], true);
  }
  function route(prefix, selection) {
    put(prefix + '模型', selection.tier);
    put(prefix + '推理强度', selection.reasoning);
    put(prefix + '团队启用', selection.team?.enabled);
    put(prefix + '团队模式', selection.team?.mode);
    put(prefix + '团队人数', selection.team?.max_members);
    put(prefix + '独立工作区', selection.team?.worktree);
  }
  for (const [id, preset] of Object.entries(doc?.presets || {})) {
    const prefix = '预设 · ' + id + ' · ';
    route(prefix + '默认 · ', preset.default);
    for (const [scene, selection] of Object.entries(preset.scenarios || {})) route(prefix + scene + ' · ', selection);
    put(prefix + '文字说明', [preset.label, preset.description, preset.use_case], true);
  }
  for (const [id, scene] of Object.entries(doc?.scenarios || {})) {
    const prefix = '场景 · ' + id + ' · ';
    put(prefix + '能力', scene.required_capabilities);
    put(prefix + '浏览器模式', scene.browser?.mode);
    put(prefix + '固定工作流', scene.browser?.workflow, true);
    put(prefix + '文字说明', [scene.label, scene.description], true);
  }
  for (const item of browser?.presets || []) {
    put('浏览器 · ' + item.id + ' · 尺寸', item.width + 'x' + item.height);
    put('浏览器 · ' + item.id + ' · 名称', item.name, true);
  }
  for (const rule of browser?.overrides || []) put('浏览器 · 场景 · ' + rule.key, rule.preset);
  return fields;
}
function fieldDiff(current, next, warnings) {
  const previous = summaryFields(current), desired = summaryFields(next), diff = [];
  const bounded = value => value.length > 160 ? value.slice(0, 159) + '…' : value;
  function display(entry) {
    if (!entry) return '';
    if (entry.hidden) return '已设置';
    if (typeof entry.value === 'boolean') return entry.value ? '开启' : '关闭';
    if (entry.value === 'Claude Code') return entry.value;
    const values = Array.isArray(entry.value) ? entry.value : [entry.value];
    if (!values.length || entry.value === '') return '';
    return values.every(v => /^[a-z0-9_@][a-z0-9_./@:+-]*$/i.test(v) && !/\/\/|\.\./.test(v))
      ? bounded(values.join(',')) : '已设置';
  }
  for (const label of new Set([...previous.keys(), ...desired.keys()])) {
    const left = previous.get(label), right = desired.get(label);
    if (isDeepStrictEqual(left, right)) continue;
    const before = display(left), after = display(right);
    if (!before && !after) continue;
    if (diff.length === 120) { warnings.push('仅展示前 120 项字段差异，请核对文件清单及完整方案。'); break; }
    diff.push({ field: bounded(label), before, after: after === before ? '已修改' : after });
  }
  return diff;
}

function deploy(req) {
  check(object(req) && ['history','inspect','readProject','branches','preview','apply','rollbackPreview','rollback'].includes(req.action), '不支持此部署操作');
  if(Object.hasOwn(req,'operationId')) check(['apply','rollback','rollbackPreview'].includes(req.action) && typeof req.operationId==='string' && operationKey.test(req.operationId),'部署操作标识无效');
  if (req.action === 'readProject') check(Object.keys(req).every(key => ['action', 'project'].includes(key)), '读取项目只接受项目目录');
  const project = fs.realpathSync(absolute(req.project, true));
  if (req.action === 'history') return history(storage(project), project);
  const snapshot = new Map();
  function get(name) {
    if (!snapshot.has(name)) snapshot.set(name, read(path.join(project, relative(name))));
    return snapshot.get(name);
  }
  function verifySnapshot(expected = get) {
    for (const name of snapshot.keys()) {
      check(read(path.join(project, name)) === expected(name), '项目文件已变化，请重新读取并预览');
    }
  }
  const current = inspectProject(get);
  // 固定读取基线，不因预览是否带环境或初始化模板而漏掉既有配置。
  for (const name of ['_plan/prompts/project.md', '_plan/flow.md', '_plan/prompts/acceptance.json']) get(name);
  const projectRevision = digest(JSON.stringify([project, [...snapshot]]));
  if (req.action === 'readProject') {
    if (current.doc) validateSelection(current.doc);
    verifySnapshot();
    return { config: current.doc, ...(current.env ? { environment: current.env } : {}), modelFile: current.model,
      modelHash: current.doc ? digest(get(current.model)) : '', projectRevision };
  }
  if (req.action === 'inspect') {
    verifySnapshot();
    return { ...current.info, hasModel: current.doc !== null, hasDsh: Boolean(current.env?.dsh), hasBrowser: Boolean(current.env?.browser), projectRevision };
  }
  if (req.action === 'branches') {
    return { branches: branchNames(project) };
  }
  const rollback = req.action.startsWith('rollback');
  if (!rollback && Object.hasOwn(req, 'baseRevision')) {
    check(req.baseRevision === projectRevision, '项目配置已变化，请重新读取项目后再预览，避免覆盖他人的修改');
  }
  const dir = storage(project);
  if (req.action === 'apply' || req.action === 'rollback') noPending(dir);
  const recordForRollback=rollback?loadRecord(dir,req.record,project):null;
  const rechecking=req.action==='rollbackPreview' && !!req.operationId;
  if(rechecking){
    noPending(dir);check(!stat(path.join(dir,'.lock')), '原操作状态不明，请保留现场并核对');
    check(recordForRollback.operationId===req.operationId,'原历史回执与本次操作不符');
  }
  const desired = rollback ? planRollback(recordForRollback, get, current.model) : planApply({ ...req, project }, current, get);
  const projected = name => desired.has(name) ? desired.get(name) : get(name);
  const next = inspectProject(projected);
  const overwriteActive = !rollback && req.overwriteActive === true;
  const warnings = [];
  if (overwriteActive) warnings.push('已覆盖活动任务保护，仅更新工作区与集成分支声明，不会终止运行中的任务');
  guardWorkspace(project, current, next, overwriteActive);
  const enable = rollback ? next.info.execution && (!current.info.execution || !current.info.autopilot && next.info.autopilot) : req.options.execution;
  check(!enable || next.info.autopilot, '自动执行必须声明调度扩展');
  if (enable) warnings.push(rollback ? '回滚将重新启用自动执行，请单独确认' : '将启用自动执行，请单独确认。本次配置不会启动任务。');
  if (current.info.execution && !next.info.execution) warnings.push('将禁用自动执行，不会中止已经运行的任务。');
  if (!next.info.initialized) warnings.push('尚未补齐工作流骨架。');
  const changes = [], files = [];
  for (const [name, after] of desired) {
    const before = get(name);
    check(after === null || Buffer.byteLength(after) <= maxFile, '目标文件过大');
    const action = before === after ? 'unchanged' : before === null ? 'create' : after === null ? 'delete' : 'update';
    files.push({ path: name, action });
    if (before !== after) changes.push({ name, before, after });
  }
  const revision = digest(JSON.stringify([project, rollback ? req.record : req.options, [...snapshot], [...desired]]));
  if (req.action === 'preview' || req.action === 'rollbackPreview') {
    verifySnapshot();
    if(rechecking){noPending(dir);check(!stat(path.join(dir,'.lock')), '核对期间出现写入，请重新读取');}
    return { revision, files, warnings, diff: fieldDiff(current, next, warnings) };
  }
  check(req.confirm === true && req.revision === revision, '请重新预览并确认，项目或部署内容可能已变化');
  check(!enable || req.confirmExecution === true, '启用自动执行需要单独确认');
  return withDeploymentLock(dir, verifyLock => {
    if(req.operationId) check(!history(dir,project).records.some(row=>row.operationId===req.operationId),'本次操作已有回执，请核对历史，不要重复写入');
    const record = commit(dir, project, req.action, changes, written => {
      guardWorkspace(project, current, next, overwriteActive);
      verifySnapshot(written ? projected : get);
    }, verifyLock, req.operationId);
    return { verified: true, record, files, ...(req.operationId ? {operationId:req.operationId} : {}) };
  });
}

const repairTools = { readBytes, projectHeader, loadRecord, writeChange, withDeploymentLock, noPending,
  modelTable, validateSelection, maxModel: catalog.MAX_BYTES, check, digest, inside, safeParents: projects.safeParents };
module.exports = { deploy, DeploymentError, inspectProject, read, relative, absolute, checkPublic, branchExists, branchNames, storage, repairTools };
