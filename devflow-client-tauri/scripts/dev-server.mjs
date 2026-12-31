import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { homedir, hostname } from 'node:os';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { parse as parseDoc, validate as validateDoc, inspect as inspectDoc } from '../src/lib/config-engine.js';
import { preview as previewTemplate, apply as applyTemplate } from '../src/lib/template-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const backupsDir = path.join(dataDir, 'backups');
const templateDir = path.join(dataDir, 'templates');
const oldHostsDir = path.join(dataDir, 'hosts');
const profilesDir = path.join(dataDir, 'profiles');
const working = path.join(dataDir, 'model-routing.json');
const promptsFile = path.join(dataDir, 'prompts.json');
const baseline = path.join(dataDir, 'baseline.json');
const projectFile = path.join(dataDir, 'project-state.json');
const hash = text => createHash('sha256').update(text).digest('hex');
const REQUIRED = ['planning', 'implementation', 'simple_execution'];
fs.mkdirSync(dataDir, { recursive: true });
if (!fs.lstatSync(dataDir).isDirectory()) throw Error('数据目录不能是链接或普通文件');
fs.mkdirSync(backupsDir, { recursive: true });
fs.mkdirSync(profilesDir, { recursive: true });
const VALID_PROFILE = /^[a-z][a-z0-9_-]{0,63}$/;
const VERSION_PROFILE = /^([a-z][a-z0-9_-]{0,63})\+([a-z][a-z0-9_-]{0,63})\+\d{8}\+\d{4}$/;
function versionParts(id) {
  const parts = VERSION_PROFILE.exec(id);
  if (!parts) return null;
  const [, , date, serial] = id.split('+');
  if (serial === '0000') return null;
  const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}`;
  const parsed = new Date(iso);
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? parts : null;
}
function checkVersionOwner(id, hosts, projects) {
  const version = versionParts(id);
  if (version && (hosts.length !== 1 || hosts[0] !== version[1] || projects.length !== 1 || projects[0] !== version[2]))
    throw Error('版本方案不可更改主机或项目');
  return !!version;
}
function checkProfilesDir() {
  for (const dir of [dataDir, profilesDir]) {
    if (!fs.lstatSync(dir).isDirectory()) throw Error('方案目录不能是链接或普通文件');
  }
}
function profileFile(id) {
  checkProfilesDir();
  if (typeof id !== 'string' || (!VALID_PROFILE.test(id) && !versionParts(id)) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id)) throw Error('方案编号无效或为系统保留名称');
  const file = path.join(profilesDir, id + '.json');
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('方案必须是独立普通文件，不能是链接');
  return file;
}
const profileLimit = 192 * 1024;
const dshMax = { defaultMaxGoalRounds: 10000, blockedAfterConsecutiveRounds: 1000, maxTasks: 100000, maxActiveSubagents: 1000, maxRounds: 10000 };
function validateEnvironment(env) {
  const check = ok => { if (!ok) throw Error('方案环境设置无效，仅允许便携参数及场景尺寸规则'); };
  const shape = (obj, fields) => check(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => fields.includes(k)));
  shape(env, ['version', 'dsh', 'browser']);
  check(env.version === 1 && Buffer.byteLength(JSON.stringify(env)) <= 32768);
  if (env.dsh !== undefined) {
    shape(env.dsh, ['defaultEnabled', ...Object.keys(dshMax)]);
    for (const [k, v] of Object.entries(env.dsh)) {
      check(k === 'defaultEnabled' ? typeof v === 'boolean' : Number.isInteger(v) && v >= 1 && v <= dshMax[k]);
    }
  }
  const browser = env.browser;
  if (browser === undefined) return;
  shape(browser, ['version', 'enabled', 'defaultPreset', 'presets', 'matrix', 'overrides']);
  check(browser.version === 1 && typeof browser.enabled === 'boolean');
  check(Array.isArray(browser.presets) && browser.presets.length >= 1 && browser.presets.length <= 64);
  const ids = new Set(), scenes = new Set();
  for (const p of browser.presets) {
    shape(p, ['id', 'name', 'width', 'height']);
    check(typeof p.id === 'string' && VALID_PROFILE.test(p.id) && !ids.has(p.id));
    check(typeof p.name === 'string' && p.name === p.name.trim() && p.name.length > 0 && p.name.length <= 64);
    check(!/[\x00-\x1f\x7f/\\:@=]/.test(p.name) && !/(?:bearer\s|sk-|token|password|secret|api[_-]?key)/i.test(p.name));
    check(Number.isInteger(p.width) && p.width >= 320 && p.width <= 7680);
    check(Number.isInteger(p.height) && p.height >= 240 && p.height <= 4320);
    ids.add(p.id);
  }
  check(ids.has(browser.defaultPreset));
  check(Array.isArray(browser.matrix) && browser.matrix.every(id => ids.has(id)) && new Set(browser.matrix).size === browser.matrix.length);
  check(Array.isArray(browser.overrides) && browser.overrides.length <= 256);
  for (const rule of browser.overrides) {
    shape(rule, ['scope', 'key', 'preset']);
    check(rule.scope === 'scene' && typeof rule.key === 'string' && VALID_PROFILE.test(rule.key) && !scenes.has(rule.key) && ids.has(rule.preset));
    scenes.add(rule.key);
  }
}
function validateProfile(profile) {
  validateDoc(profile.config);
  if (Buffer.byteLength(JSON.stringify(profile.config, null, 2) + '\n') > 128 * 1024) throw Error('模型表超过 128 KiB');
  if (profile.environment !== undefined) validateEnvironment(profile.environment);
}
const profileSummary = p => ({ hasDsh: !!p.environment?.dsh, hasBrowser: !!p.environment?.browser, file: p.file, revision: p.revision, id: p.id, name: p.name, description: p.description, hosts: p.hosts ?? [], projects: p.projects ?? [], states: p.states ?? [], updated_at: p.updated_at, active_preset: p.config.active_preset, models_count: Object.keys(p.config.models).length, scenarios_count: Object.keys(p.config.scenarios).length, presets_count: Object.keys(p.config.presets).length });
function loadProfile(id) {
  const file = profileFile(id);
  if (fs.lstatSync(file).size > profileLimit) throw Error('方案超过 192 KiB');
  const bytes = fs.readFileSync(file);
  const profile = JSON.parse(bytes.toString('utf8'));
  if (profile.id !== id) throw Error('方案档案编号与文件名不一致');
  validateProfile(profile);
  return { ...profile, file, revision: hash(bytes) };
}
function saveVersion(profile, host, project, catalog) {
  if (typeof host !== 'string' || typeof project !== 'string' || !VALID_PROFILE.test(host) || !VALID_PROFILE.test(project))
    throw Error('版本主机和项目编号无效');
  if (!catalog.hosts?.some(x => x.id === host) || !catalog.projects?.some(x => x.id === project))
    throw Error('请先登记版本主机和项目');
  checkProfilesDir();
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(n => String(n).padStart(2, '0')).join('');
  const prefix = `${host}+${project}+${date}+`;
  let last = 0;
  for (const file of fs.readdirSync(profilesDir)) {
    if (file.startsWith(prefix) && /^\d{4}\.json$/.test(file.slice(prefix.length))) last = Math.max(last, Number(file.slice(prefix.length, -5)));
  }
  for (let n = last + 1; n <= 9999; n++) {
    const id = prefix + String(n).padStart(4, '0');
    try { return saveProfile({ ...profile, id, hosts: [host], projects: [project] }, 'missing'); }
    catch (error) { if (error.status !== 409) throw error; }
  }
  throw Error('当天版本流水号已用完');
}
function saveProfile(profile, expected) {
  const file = profileFile(profile.id);
  if (profile.environment === undefined && expected !== 'missing' && fs.existsSync(file)) {
    const old = loadProfile(profile.id);
    if (expected === undefined) expected = old.revision;
    if (old.environment) profile.environment = old.environment;
  }
  if (profile.environment === undefined && expected === undefined) expected = 'missing';
  validateProfile(profile);
  const bytes = Buffer.from(JSON.stringify(profile, null, 2) + '\n');
  if (bytes.length > profileLimit) throw Error('方案超过 192 KiB');
  const tmp = file + '.' + randomUUID() + '.tmp';
  const conflict = () => Object.assign(Error('CONFLICT: 方案已变化，请重新加载或另存副本'), { status: 409 });
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
    const current = targetRevision(profileFile(profile.id));
    if (expected !== undefined && expected !== current) throw conflict();
    if (current === 'missing') {
      // 使用排他创建发布完整文件，不覆盖并发新增的同名方案。
      try { fs.linkSync(tmp, file); } catch (error) { if (error.code === 'EEXIST') throw conflict(); throw error; }
    } else {
      // 写入前再次核对编号、内容和版本，拒绝覆盖损坏或已变化的档案。
      // Windows 索引器可能在刚发布后短暂占用文件。等待总量有界，每次仍先校验源修订。
      const delays=[15,30,60,120,180,240,300];
      for (let attempt=0;;attempt++) {
        if (loadProfile(profile.id).revision !== current) throw conflict();
        try { fs.renameSync(tmp,file); break; } catch (e) {
          if (process.platform!=='win32' || !['EPERM','EBUSY','EACCES'].includes(e.code) || attempt>=delays.length) throw e;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,delays[attempt]);
        }
      }
    }
  } finally { fs.rmSync(tmp, { force: true }); }
  return profileSummary({ ...profile, file, revision: hash(bytes) });
}
const validTags = (tags, label) => { if (!Array.isArray(tags) || tags.length > 32) throw Error(label + '标签列表无效'); const unique = new Set(); for (const raw of tags) { const h = String(raw ?? '').trim(); if (!h || h.length > 64 || /[,/\\]/.test(h)) throw Error(label + '标签无效'); unique.add(h); } return [...unique]; };
const matchTags = (filter, tags) => !filter || filter === '__generic__' ? (filter === '__generic__' ? !tags.length : true) : !tags.length || tags.includes(filter);
function projectFileExists(root, file) {
  if (!fs.lstatSync(root).isDirectory() || path.relative(root, fs.realpathSync(root))) throw Error('项目根目录已变化');
  const rel = path.relative(root, file);
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep) || rel.includes(':')) throw Error('拒绝访问项目外文件');
  const parts = rel.split(path.sep);
  let current = root;
  for (const part of parts) {
    if (process.platform === 'win32' && /[ .]$/.test(part)) throw Error('项目文件路径无效');
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return false;
    if (current === file ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()) throw Error('项目路径不能包含链接或非普通文件');
  }
  return true;
}
function exportTarget(root) {
  const agents = path.join(root, 'AGENTS.md');
  if (projectFileExists(root, agents)) {
    const line = fs.readFileSync(agents, 'utf8').split(/\r?\n/).map(s => s.trim()).find(s => s.startsWith('autopilot_config:'));
    if (line) {
      const name = line.slice('autopilot_config:'.length).trim().replace(/^(['"])(.*)\1$/, '$2');
      const cfg = path.resolve(root, name);
      if (projectFileExists(root, cfg)) {
        const rawCfg = JSON.parse(fs.readFileSync(cfg, 'utf8'));
        if (rawCfg.model_config_file !== undefined) {
          return path.resolve(root, rawCfg.model_config_file);
        }
      }
    }
  }
  const candidates = [path.join(root, '_plan/model-routing.json'), path.join(root, 'model-routing.json')].filter(f => projectFileExists(root, f));
  if (candidates.length > 1) throw Error('目标项目存在两份模型表，请先明确指定');
  return candidates[0] ?? path.join(root, '_plan/model-routing.json');
}
function targetRevision(file) { return fs.existsSync(file) ? hash(fs.readFileSync(file)) : 'missing'; }
const environmentStamp = (model, environment, revision) => hash([model, environment, revision].join('\n'));
function previewExport(project, profile) {
  const raw = String(project ?? '');
  if (!raw || !fs.existsSync(raw) || !fs.statSync(raw).isDirectory()) throw Error('目标项目目录不存在');
  if (fs.lstatSync(raw).isSymbolicLink()) throw Error('目标项目目录不能是符号链接');
  const root = fs.realpathSync(raw);
  const target = exportTarget(root);
  const environmentTarget = path.join(root, '.devflow', 'environment.json');
  if (!path.relative(target, environmentTarget)) throw Error('模型表与环境设置不能使用同一文件');
  const exists = projectFileExists(root, target);
  const result = { target, exists, revision: targetRevision(target), profile: profileSummary(profile) };
  if (profile.environment) {
    result.environmentTarget = environmentTarget;
    result.environmentExists = projectFileExists(root, environmentTarget);
    result.environmentRevision = environmentStamp(target, environmentTarget, targetRevision(environmentTarget));
  }
  return result;
}
function publishExport(payload, profile) {
  const preview = previewExport(payload.project, profile);
  const { target, revision, environmentTarget, environmentRevision } = preview;
  const conflict = () => Object.assign(Error('CONFLICT: 方案或目标文件已变化，请重新预览'), { status: 409 });
  if (((environmentTarget || payload.revision) && revision !== payload.revision) ||
      ((environmentTarget || payload.profileRevision !== undefined) && profile.revision !== payload.profileRevision) ||
      environmentRevision !== payload.environmentRevision) throw conflict();
  const root = fs.realpathSync(payload.project);
  const files = [{ file: target, rev: revision, text: JSON.stringify(profile.config, null, 2) + '\n' }];
  if (environmentTarget) {
    projectFileExists(root, environmentTarget);
    const rev = targetRevision(environmentTarget);
    if (environmentStamp(target, environmentTarget, rev) !== environmentRevision) throw conflict();
    files.push({ file: environmentTarget, rev, text: JSON.stringify(profile.environment) });
  }
  const check = item => {
    projectFileExists(root, item.file);
    if (targetRevision(item.file) !== item.rev) throw conflict();
  };
  // 两份文件都暂存并备份成功后才发布；失败仅撤回本次写入的版本。
  const published = [];
  try {
    for (const item of files) {
      check(item);
      fs.mkdirSync(path.dirname(item.file), { recursive: true });
      check(item);
      if (item.rev !== 'missing') {
        if (!fs.lstatSync(backupsDir).isDirectory()) throw Error('备份目录不能是链接');
        item.old = fs.readFileSync(item.file);
        if (hash(item.old) !== item.rev) throw conflict();
        const prefix = item.file === target ? 'project-' : 'environment-';
        fs.writeFileSync(path.join(backupsDir, prefix + randomUUID() + '.json'), item.old, { flag: 'wx', mode: 0o600 });
      }
      item.tmp = item.file + '.' + randomUUID() + '.tmp';
      fs.writeFileSync(item.tmp, item.text, { flag: 'wx', mode: 0o600 });
    }
    if (exportTarget(root) !== target || loadProfile(profile.id).revision !== profile.revision) throw conflict();
    for (const item of files) {
      check(item);
      fs.renameSync(item.tmp, item.file);
      published.push(item);
    }
    return { target, revision: hash(files[0].text), backed_up: preview.exists };
  } catch (error) {
    for (const item of published.reverse()) {
      projectFileExists(root, item.file);
      if (targetRevision(item.file) !== hash(item.text)) throw Error('导出失败，文件已被其他程序修改，请核对备份');
      if (!item.old) fs.unlinkSync(item.file);
      else {
        fs.writeFileSync(item.tmp, item.old, { flag: 'wx', mode: 0o600 });
        fs.renameSync(item.tmp, item.file);
      }
    }
    throw error;
  } finally {
    for (const item of files) if (item.tmp && projectFileExists(root, item.tmp)) fs.unlinkSync(item.tmp);
  }
}
function migrateHosts() {
  if (!fs.existsSync(oldHostsDir)) return;
  for (const name of fs.readdirSync(oldHostsDir).filter(n => n.endsWith('.json'))) {
    const id = name.slice(0, -5);
    if (!VALID_PROFILE.test(id) || fs.existsSync(profileFile(id))) continue;
    const old = JSON.parse(fs.readFileSync(path.join(oldHostsDir, name), 'utf8'));
    validateDoc(old.config);
    saveProfile({ id, name: old.name ?? id, description: old.description ?? '', hosts: [id], projects: [], states: [], updated_at: old.updated_at ?? new Date().toISOString(), config: old.config }, 'missing');
  }
  fs.renameSync(oldHostsDir, path.join(dataDir, 'hosts-migrated-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)));
}

const readJson = (file, fallback = null) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const listBackups = () => fs.readdirSync(backupsDir).filter(n => n.endsWith('.json')).sort().reverse();
const currentText = () => { if (!fs.existsSync(working)) fs.copyFileSync(baseline, working); return fs.readFileSync(working, 'utf8'); };
const state = () => {
  const text = currentText(), doc = parseDoc(text), project = readJson(projectFile, {});
  return { doc, revision: hash(text), baselineRevision: hash(fs.readFileSync(baseline, 'utf8')),
    file: working, dataDir, backups: listBackups(), bytes: Buffer.byteLength(text),
    modelsCount: Object.keys(doc.models).length, scenariosCount: Object.keys(doc.scenarios).length,
    presetsCount: Object.keys(doc.presets).length, activePreset: doc.active_preset, projectState: project };
};
const configPayload = () => {
  const s = state(), p = s.projectState, report = inspectDoc(s.doc);
  let appliedProfile = '';
  try {
    const id = String(p.browserProfile ?? '').trim();
    if (id && JSON.stringify(loadProfile(id).config) === JSON.stringify(s.doc)) appliedProfile = id;
  } catch { /* 关联方案不存在或不一致时视为未关联 */ }
  return { file: s.file, project: p.project ?? root, source: p.source ?? 'project', shared: !!p.shared, appliedProfile,
    doc: s.doc, revision: s.revision, added: [], required: REQUIRED, dataDir, backups: listBackups(), baselineRevision: hash(fs.readFileSync(baseline, 'utf8')), inspection: { active_preset: report.active_preset, ready: report.ready, ready_presets: report.presets.filter(p => p.ready).map(p => p.id), warnings: report.presets.filter(p => !p.ready).map(p => p.label + "：" + p.reason), models_count: report.models.length, scenarios_count: report.scenarios.length, presets_count: report.presets.length },
    autopilot: p.autopilot ?? {}, projectSettings: p.projectSettings ?? { version: 1, model_association: null },
    projectSettingsRevision: p.projectSettingsRevision ?? 'missing', templateSync: p.templateSync ?? {},
    upgradePrompt: p.upgradePrompt ?? '' };
};
const commit = (doc, projectPatch = null) => {
  validateDoc(doc);
  const text = JSON.stringify(doc, null, 2) + '\n';
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  fs.writeFileSync(path.join(backupsDir, stamp + '-' + hash(currentText()).slice(0, 8) + '.json'), currentText());
  const tmp = working + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, working);
  if (projectPatch) writeJson(projectFile, { ...readJson(projectFile, {}), ...projectPatch });
  return configPayload();
};
function templateVersion() {
  try {const value=JSON.parse(fs.readFileSync(path.join(templateDir,'version.json'),'utf8'));
    if(typeof value==='string' && /^[a-z0-9.+-]{1,64}$/i.test(value))return value;
  }catch { /* 旧项目可以没有模板来源标记 */ }
  return '未标记';
}
const templateDoc = source => JSON.parse(fs.readFileSync(path.join(templateDir, source === 'generic' ? 'generic.json' : 'personal.json'), 'utf8'));
const templatePreview = (doc, source = 'personal') => {
  const project = readJson(projectFile, {});
  const meta = { version: templateVersion(), revision: hash(JSON.stringify(templateDoc(source))), stateRevision: 'missing', lastSync: null };
  const sync = project.templateSync ?? {};
  if (sync.source === source) {
    meta.lastSync = { source: sync.source, revision: sync.adopted_revision, updated_at: sync.updated_at };
    const baseFile = path.join(templateDir, source + '-baseline.json');
    if (fs.existsSync(baseFile)) { meta.stateRevision = hash(fs.readFileSync(baseFile, 'utf8')); meta.baseline = JSON.parse(fs.readFileSync(baseFile, 'utf8')); }
  }
  return previewTemplate(doc, templateDoc(source), source, meta.baseline ?? null, meta);
};
async function body(req, limit = 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw Error('请求过大'); chunks.push(chunk); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}
const routingFile = path.join(dataDir, 'routing-resources.json');
const routingLimit = 64 * 1024;
const routingTools = ['codex', 'claude', 'dsh'];
const routingInvalid = '请核对供应商字段、标识、名称、描述和执行工具，不可填写路径、网址或凭据';
const routingConflict = () => Object.assign(Error('CONFLICT：供应商档案已变化或正在保存，请重新加载'), { status: 409 });
function routingFields(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
function safeRoutingText(s, max) {
  return typeof s === 'string' && [...s].length <= max && !/[\x00-\x1f\x7f-\x9f/\\]|www\.|sk-|ghp_|github_pat_|xoxb-|bearer |private key/i.test(s) &&
    !/(apikey|token|password|secret|authorization|密钥|密码|令牌)[:=：]/i.test(s.replace(/[ _-]/g, ''));
}
function routingId(id) {
  return safeRoutingText(id, 128) && /^[一-鿿a-zA-Z0-9_. -]+$/.test(id) && id.trim() === id && !['.', '..'].includes(id);
}
function validateProviders(providers) {
  if (!Array.isArray(providers) || providers.length > 128) throw Error('供应商必须为数组且不能超过 128 项');
  const ids = new Set();
  for (const p of providers) {
    if (!routingFields(p, ['host', 'id', 'label', 'executors', 'enabled', 'description']) ||
        typeof p.host !== 'string' || (p.host !== '@local' && !VALID_PROFILE.test(p.host)) || !routingId(p.id) ||
        ids.has(`${p.host}:${p.id}`) ||
        !safeRoutingText(p.label, 96) || !p.label.trim() || !safeRoutingText(p.description, 400) || typeof p.enabled !== 'boolean' ||
        !Array.isArray(p.executors) || !p.executors.length || !p.executors.every(e => routingTools.includes(e)) ||
        new Set(p.executors).size !== p.executors.length) throw Error(routingInvalid);
    ids.add(`${p.host}:${p.id}`);
  }
}
function routingRead(file, limit) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw Error('文件不可读取、为链接或超过大小限制');
  return fs.readFileSync(file);
}
function loadRouting() {
  const bytes = routingRead(routingFile, routingLimit);
  if (!bytes) return { revision: 'missing', providers: [] };
  const data = JSON.parse(bytes);
  if (!routingFields(data, ['providers'])) throw Error(routingInvalid);
  if (Array.isArray(data.providers)) for (const item of data.providers) { if (item && typeof item === 'object') delete item.key; }
  validateProviders(data.providers);
  return { revision: hash(bytes), providers: data.providers };
}
function saveRouting(payload) {
  if (!routingFields(payload, ['revision', 'providers']) || typeof payload.revision !== 'string') throw Error(routingInvalid);
  const { revision, providers } = payload;
  validateProviders(providers);
  const text = JSON.stringify({ providers });
  if (Buffer.byteLength(text) > routingLimit) throw Error('供应商档案超过 64 KiB');
  const tmp = routingFile + '.tmp';
  let fd;
  try { fd = fs.openSync(tmp, 'wx', 0o600); } catch (e) { if (e.code === 'EEXIST') throw routingConflict(); throw e; }
  try {
    const current = loadRouting();
    if (current.revision !== revision) throw routingConflict();
    fs.writeFileSync(fd, text); fs.fsyncSync(fd); fs.closeSync(fd); fd = undefined;
    fs.renameSync(tmp, routingFile);
  } catch (e) {
    if (fd !== undefined) fs.closeSync(fd);
    fs.unlinkSync(tmp); throw e;
  }
  return { revision: hash(text), providers };
}
function commandFound(id) {
  const names = process.platform === 'win32' ? ['exe', 'cmd', 'bat', 'com'].map(ext => `${id}.${ext}`) : [id];
  return (process.env.PATH || '').split(path.delimiter).some(entry => {
    const dir = entry.replace(/^"|"$/g, '');
    return path.isAbsolute(dir) && names.some(name => {
      try {
        const file = path.join(dir, name);
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
      } catch { return false; }
    });
  });
}

async function executionCenter() {
  const project = readJson(projectFile, {}).project?.trim();
  if (!project) return { version: 1, updated_at: null, next_action: null, warnings: ['尚未关联项目'], tasks: [], tree: [],
    summary: { total: null, completed: 0, in_progress: 0, blocked: 0, paused: 0, review: 0, pending: 0, progress_text: '暂无项目' } };
  if (!path.isAbsolute(project) || !fs.statSync(project, { throwIfNoEntry: false })?.isDirectory()) throw Error('项目目录不可用，请检查项目关联');
  const runner = path.join(homedir(), '.agents/skills/axns-devflow-ext-autopilot/scripts/runner.cjs');
  try {
    const { stdout } = await promisify(execFile)(process.execPath, [runner, 'overview', '--project', project],
      { windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
    const data = JSON.parse(stdout);
    if (data.version === 1 && Array.isArray(data.tasks) && Array.isArray(data.tree)) return data;
  } catch { throw Error('读取失败，请检查项目及已安装的调度器是否支持执行总览'); }
  throw Error('执行总览版本或格式不兼容');
}
const server = http.createServer(async (req, res) => {
  const send = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); };
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (p === '/api/routing-resources') {
      if (!['GET', 'PUT'].includes(req.method)) return send(405, { error: '不支持的请求方法' });
      try {
        const payload = req.method === 'PUT' ? await body(req, routingLimit) : undefined;
        if (!fs.lstatSync(dataDir).isDirectory()) throw Error('数据目录不能是链接');
        const data = payload === undefined ? loadRouting() : saveRouting(payload);
        const tools = routingTools.map(id => ({ id, available: commandFound(id) }));
        return send(200, { ...data, file: routingFile, tools, hostname: hostname() });
      } catch (e) {
        if (e instanceof SyntaxError || e.code) return send(400, { error: '无法读取或写入供应商档案，请检查文件及请求格式' });
        throw e;
      }
    }
    const payload = await body(req);
    if (p === '/api/route-probe/plan' && req.method === 'POST') {
      try { return send(200, await createRequire(import.meta.url)('../scripts/route-probe-bridge.cjs').run('plan', payload)); } catch (e) { return send(400, { error: e.code === 'MODULE_NOT_FOUND' ? '当前运行目录缺少路由实测模块' : (e.message || '探针计划生成失败') }); }
    }
    if (['/api/skills/probe', '/api/skills/inventory', '/api/skills/update'].includes(p) && req.method === 'POST') {
      try {
        const mgr = await import('../src/lib/skill-manager.js');
        const owned = path.join(root, 'data', 'owned-skills.json');
        if (p === '/api/skills/probe') return send(200, payload?.action === 'vpn' ? mgr.vpnProbe() : await mgr.networkProbe());
        if (p === '/api/skills/inventory') return send(200, mgr.inventory(owned, path.join(os.homedir(), '.agents', 'skills'), payload?.refreshLatest === true));
        return send(200, mgr.update(payload?.confirm, owned));
      } catch (e) { return send(400, { error: e.message || '技能管理操作失败' }); }
    }
    if (p === '/api/route-probe/receipts' && req.method === 'POST') {
      try { return send(200, await createRequire(import.meta.url)('../scripts/route-probe-bridge.cjs').run('receipts', payload)); } catch (e) { return send(400, { error: e.code === 'MODULE_NOT_FOUND' ? '当前运行目录缺少路由实测模块' : (e.message || '会话回执读取失败') }); }
    }
    if (p === '/health') return send(200, { status: 'ok', service: 'devflow-client-tauri', revision: state().revision });
    if (p === '/api/prompts/load' && req.method === 'POST') {
      try {
        const prompts = await import('../src/lib/prompts.js');
        if (!fs.existsSync(promptsFile)) {
          const seeded = { version: 1, items: prompts.builtinItems() };
          seeded.revision = prompts.revision(seeded.items);
          fs.writeFileSync(promptsFile, JSON.stringify(seeded, null, 2) + '\n');
          return send(200, seeded);
        }
        const raw = JSON.parse(fs.readFileSync(promptsFile, 'utf8'));
        const upgraded = prompts.upgradeBuiltin(raw.items ?? []);
        if (upgraded.changed) {
          const saved = { version: 1, revision: prompts.revision(upgraded.items), items: upgraded.items };
          const tmp = promptsFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(saved, null, 2) + '\n'); fs.renameSync(tmp, promptsFile);
          return send(200, saved);
        }
        return send(200, { version: 1, revision: prompts.revision(raw.items ?? []), items: raw.items ?? [] });
      } catch { return send(400, { error: '读取提示词失败' }); }
    }
    if (p === '/api/prompts/save' && req.method === 'POST') {
      try {
        const prompts = await import('../src/lib/prompts.js');
        const raw = fs.existsSync(promptsFile) ? JSON.parse(fs.readFileSync(promptsFile, 'utf8')) : { version: 1, items: [] };
        const curRev = prompts.revision(raw.items ?? []);
        if (payload?.revision && payload.revision !== curRev) return send(409, { error: 'CONFLICT: 提示词已被其他窗口修改，请重新读取' });
        const saved = prompts.normalize(payload?.items ?? [], prompts.indexItems(raw.items ?? []));
        const tmp = promptsFile + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(saved, null, 2) + '\n'); fs.renameSync(tmp, promptsFile);
        return send(200, saved);
      } catch (e) { return send(400, { error: e.message || '保存提示词失败' }); }
    }
    if (p === '/api/execution-center' && req.method === 'GET') return send(200, await executionCenter());
    if (p === '/api/config' && req.method === 'GET') return send(200, configPayload());
    if (p === '/api/config' && req.method === 'PUT') {
      const cur = state();
      if (payload.revision && cur.revision !== payload.revision) return send(409, { error: 'CONFLICT: 配置已被其他窗口修改，请重新加载或另存副本' });
      if (payload.settings) {
        const s = payload.settings, doc = JSON.parse(JSON.stringify(payload.doc ?? cur.doc));
        if (s.browserMode) {
          doc.scenarios.browser_operation ??= { label: '浏览器操作', description: '使用页面结构或经确认的截图完成网页导航、字段读取及表单操作；执行前仍须按任务授权。', required_capabilities: ['reasoning'] };
          doc.scenarios.browser_operation.browser = s.browserMode === 'workflow' ? { mode: 'workflow', workflow: s.browserWorkflow } : { mode: s.browserMode };
        }
        const project = readJson(projectFile, {});
        const declared = !!s.autopilotEnabled, execution = declared && !!s.executionEnabled, worktree = !!s.worktreeEnabled;
        const association = s.modelRouting === 'project' ? { workspace_mode: worktree ? 'worktree' : 'single', preset: doc.active_preset } : null;
        const projectSettings = { version: 1, model_association: association };
        const autopilot = { ...(project.autopilot ?? {}), declared, executionEnabled: execution, worktreeEnabled: worktree, taskWorkspace: worktree ? 'worktree' : 'single' };
        if (worktree && s.integrationBranch) autopilot.integrationBranch = s.integrationBranch;
        return send(200, commit(doc, { autopilot, projectSettings, projectSettingsRevision: hash(JSON.stringify(projectSettings)) }));
      }
      return send(200, commit(payload.doc));
    }
    if (p === '/api/config/reset' && req.method === 'POST') { const text = fs.readFileSync(baseline, 'utf8'); parseDoc(text); const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0,14); fs.writeFileSync(path.join(backupsDir, stamp + '-' + hash(currentText()).slice(0,8) + '.json'), currentText()); const tmp = working + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, working); return send(200, configPayload()); }
    if (p === '/api/project-settings' && req.method === 'PUT') {
      const cur = state();
      if (payload.revision && cur.revision !== payload.revision) return send(409, { error: 'CONFLICT: 配置已被其他窗口修改' });
      const s = payload.settings ?? {}, doc = JSON.parse(JSON.stringify(payload.doc ?? cur.doc));
      const project = readJson(projectFile, {});
      const declared = !!s.autopilotEnabled, execution = declared && !!s.executionEnabled, worktree = !!s.worktreeEnabled;
      const association = s.modelRouting === 'project' ? { workspace_mode: worktree ? 'worktree' : 'single', preset: doc.active_preset } : null;
      const projectSettings = { version: 1, model_association: association };
      const autopilot = { ...(project.autopilot ?? {}), declared, executionEnabled: execution, worktreeEnabled: worktree, taskWorkspace: worktree ? 'worktree' : 'single' };
      if (worktree && s.integrationBranch) autopilot.integrationBranch = s.integrationBranch;
      return send(200, commit(doc, { autopilot, projectSettings, projectSettingsRevision: hash(JSON.stringify(projectSettings)) }));
    }
    if (p === '/api/template-update' && req.method === 'POST') {
      const source = payload.source ?? 'personal';
      if (payload.action === 'preview') return send(200, templatePreview(state().doc, source));
      if (payload.action === 'apply') {
        const prev = templatePreview(state().doc, source);
        if (payload.revision && payload.revision !== prev.template.revision) return send(409, { error: '模板版本已变化，请重新检查' });
        const merged = applyTemplate(state().doc, prev, payload.keys ?? []);
        return send(200, { doc: merged, templateUpdate: { source, revision: prev.template.revision, state_revision: prev.state_revision } });
      }
    }
    if (p === '/api/template-record' && req.method === 'POST') {
      const src = payload.source ?? 'personal', tpl = templateDoc(src), rev = hash(JSON.stringify(tpl));
      fs.writeFileSync(path.join(templateDir, src + '-baseline.json'), JSON.stringify(tpl, null, 2) + '\n');
      return send(200, commit(state().doc, { templateSync: { source: src, label: src === 'personal' ? '常用模板' : '通用模板', version: templateVersion(), revision: rev, adopted_revision: rev, updated_at: new Date().toISOString(), update_available: false }, templateUpdate: null }));
    }
    if (p === '/api/backups' && req.method === 'GET') return send(200, { backups: listBackups() });
    if (p === '/api/backups/restore' && req.method === 'POST') {
      if (/^project-/i.test(path.basename(payload.name))) throw Error('项目导出备份不能恢复为本机配置');
      const file = path.join(backupsDir, path.basename(payload.name));
      if (!fs.existsSync(file)) return send(404, { error: '备份不存在' });
      const text = fs.readFileSync(file, 'utf8'); parseDoc(text); const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0,14); fs.writeFileSync(path.join(backupsDir, stamp + '-' + hash(currentText()).slice(0,8) + '.json'), currentText()); const tmp = working + '.tmp'; fs.writeFileSync(tmp, text); fs.renameSync(tmp, working); return send(200, configPayload());
    }
    if (p === '/api/live-snapshot' && req.method === 'POST') {
      const url = new URL(payload.url);
      if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname)) return send(400, { error: '仅允许本地 HTTP 回环地址' });
      const r = await fetch('http://127.0.0.1:' + (url.port || 19321) + '/api/config', { headers: { 'x-devflow-token': payload.token } });
      const data = await r.json();
      if (!r.ok) return send(r.status, data);
      validateDoc(data.doc);
      return send(200, data);
    }
    migrateHosts();
    const catalogFile = path.join(dataDir, 'catalog.json');
    const loadCatalog = () => fs.existsSync(catalogFile) ? JSON.parse(fs.readFileSync(catalogFile, 'utf8')) : { hosts: [], projects: [], states: [] };
    const validKind = kind => ['hosts','projects','states'].includes(kind);
    const validCatalogId = id => /^[a-z][a-z0-9_-]{0,63}$/.test(String(id ?? ''));
    if (p === '/api/catalog' && req.method === 'GET') return send(200, { catalog: loadCatalog() });
    if (p === '/api/catalog/save' && req.method === 'PUT') {
      const kind = String(payload.kind ?? ''), id = String(payload.id ?? ''), name = String(payload.name ?? '').trim(), description = String(payload.description ?? '');
      if (!validKind(kind) || !validCatalogId(id)) throw Error('基础档案类型或编号无效');
      if (!name || name.length > 128 || description.length > 500) throw Error('名称或说明无效');
      const catalog = loadCatalog(); catalog[kind] ??= [];
      const item = { id, name, description, updated_at: new Date().toISOString() };
      const idx = catalog[kind].findIndex(x => x.id === id);
      if (idx >= 0) catalog[kind][idx] = item; else catalog[kind].push(item);
      writeJson(catalogFile, catalog); return send(200, { catalog, item });
    }
    if (p === '/api/catalog/delete' && req.method === 'POST') {
      const kind = String(payload.kind ?? ''), id = String(payload.id ?? '');
      if (!validKind(kind)) throw Error('基础档案类型无效');
      const catalog = loadCatalog(); const before = (catalog[kind] ?? []).length;
      catalog[kind] = (catalog[kind] ?? []).filter(x => x.id !== id);
      if (catalog[kind].length === before) throw Error('记录不存在');
      checkProfilesDir();
      if (kind === 'hosts' && loadRouting().providers.some(p => p.host === id)) throw Error('供应商档案仍引用该主机');
      for (const name of fs.readdirSync(profilesDir).filter(n => n.endsWith('.json'))) {
        const profile = JSON.parse(fs.readFileSync(profileFile(name.slice(0, -5)), 'utf8'));
        if (profile[kind]?.includes(id)) throw Error('方案档案仍引用该记录');
      }
      writeJson(catalogFile, catalog); return send(200, { catalog });
    }
    if (p === '/api/profiles' && req.method === 'GET') {
      checkProfilesDir();
      const all = fs.readdirSync(profilesDir).filter(n => n.endsWith('.json')).map(n => loadProfile(n.slice(0, -5)));
      const hosts = [...new Set(all.flatMap(x => x.hosts ?? []))].sort();
      const projects = [...new Set(all.flatMap(x => x.projects ?? []))].sort();
      const states = [...new Set(all.flatMap(x => x.states ?? []))].sort();
      const hf = url.searchParams.get('host')?.trim() ?? '', pf = url.searchParams.get('project')?.trim() ?? '', sf = url.searchParams.get('state')?.trim() ?? '';
      const filtered = all.filter(x => matchTags(hf, x.hosts ?? []) && matchTags(pf, x.projects ?? []) && matchTags(sf, x.states ?? []));
      return send(200, { directory: profilesDir, profiles: filtered.map(profileSummary).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.id.localeCompare(b.id)), hosts, projects, states });
    }
    if (p === '/api/profiles/get' && req.method === 'POST') {
      const { file, revision, ...profile } = loadProfile(String(payload.name ?? ''));
      return send(200, { profile, file, revision });
    }
    if (p === '/api/profiles/save' && req.method === 'PUT') {
      const id = String(payload.id ?? ''), name = String(payload.name ?? '').trim(), description = String(payload.description ?? '');
      const versioned = payload.versionHost != null || payload.versionProject != null;
      const hosts = versioned ? [] : validTags(payload.hosts ?? [], '主机');
      const projects = versioned ? [] : validTags(payload.projects ?? [], '项目');
      if (!versioned && checkVersionOwner(id, hosts, projects) &&
          (typeof payload.revision !== 'string' || !/^[a-f0-9]{64}$/.test(payload.revision)))
        throw Error('覆盖版本方案需要有效修订号；新建请使用另存新版本');
      const states = validTags(payload.states ?? [], '状态');
      if (!name || name.length > 128) throw Error('方案名称无效');
      if (description.length > 500) throw Error('方案说明不能超过500字');
      const config = payload.config === undefined ? state().doc : payload.config;
      const profile = { id, name, description, hosts, projects, states, updated_at: new Date().toISOString(), config, environment: payload.environment };
      return send(200, { profile: versioned ? saveVersion(profile, payload.versionHost, payload.versionProject, loadCatalog()) : saveProfile(profile, payload.revision) });
    }
    if (p === '/api/profiles/meta' && req.method === 'PUT') {
      const id = String(payload.id ?? ''), name = String(payload.name ?? '').trim(), description = String(payload.description ?? '');
      const { file, revision, ...profile } = loadProfile(id);
      if (!name || name.length > 128) throw Error('方案名称无效');
      if (description.length > 500) throw Error('方案说明不能超过500字');
      const updated = { ...profile, name, description,
        hosts: validTags(payload.hosts ?? [], '主机'),
        projects: validTags(payload.projects ?? [], '项目'),
        states: validTags(payload.states ?? [], '状态'),
        updated_at: new Date().toISOString() };
      checkVersionOwner(id, updated.hosts, updated.projects);
      return send(200, { profile: saveProfile(updated, revision) });
    }
    if (p === '/api/profiles/apply' && req.method === 'POST') {
      const profile = loadProfile(payload.id), cur = state();
      if (payload.revision && cur.revision !== payload.revision) return send(409, { error: 'CONFLICT: 当前配置已被其他窗口修改，请重新加载后再套用方案' });
      return send(200, commit(profile.config, { browserProfile: profile.id }));
    }
    if (p === '/api/profiles/export-preview' && req.method === 'POST') {
      return send(200, previewExport(payload.project, loadProfile(payload.id)));
    }
    if (p === '/api/profiles/export-to-project' && req.method === 'POST') {
      if (payload.confirm !== true) throw Error('导出到项目需要明确确认目标路径与覆盖操作');
      return send(200, publishExport(payload, loadProfile(payload.id)));
    }
    if (p === '/api/profiles/delete' && req.method === 'POST') {
      const file = profileFile(String(payload.name ?? ''));
      if (!fs.existsSync(file)) throw Error('方案档案不存在');
      fs.unlinkSync(file); return send(200, { ok: true });
    }
    return send(404, { error: '没有此操作：' + p });
  } catch (error) { send(error.status === 409 ? 409 : 400, { error: error.message || String(error) }); }
});
const port = Number(process.env.PORT || 51922);
server.listen(port, '127.0.0.1', () => console.log('devflow-client-tauri REST API on http://127.0.0.1:' + server.address().port));
