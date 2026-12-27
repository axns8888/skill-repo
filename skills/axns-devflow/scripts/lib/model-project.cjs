'use strict';
const fs = require('node:fs');
const path = require('node:path');
const MAX_BYTES = 128 * 1024;
const REQUIRED = ['planning', 'implementation', 'simple_execution'];
const TEMPLATE = path.resolve(__dirname, '../../assets/model-routing.json');
const PERSONAL_TEMPLATE = path.resolve(__dirname, '../../assets/model-routing.personal.json');
const { safeParents, validateEnvironment, readEnvironment, saveEnvironment, environmentFile } = require('./portable-environment.cjs');
function validateModel(doc, file) {
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  if (!record(doc) || doc.version !== 1 || !record(doc.models) || !record(doc.scenarios) || !record(doc.presets) ||
      !Object.hasOwn(doc.presets, doc.active_preset) || !doc.presets[doc.active_preset] || 'config' in doc || 'environment' in doc)
    throw Error('模型配置结构不完整或混入方案字段：' + file);
  return doc;
}
function load(file, limit) {
  safeParents(file);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw Error('模型配置不可为链接或特殊文件');
  if (stat.size > limit) throw Error('模型配置或方案超过' + limit / 1024 + ' KiB');
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
function read(file) { return validateModel(load(path.resolve(file), MAX_BYTES), file); }
function importSource(file) {
  const source = load(file, 192 * 1024);
  if (!source || !Object.hasOwn(source, 'config')) {
    if (fs.statSync(file).size > MAX_BYTES) throw Error('模型配置超过128 KiB');
    return { doc: validateModel(source, file) };
  }
  if ('models' in source || 'presets' in source || 'scenarios' in source) throw Error('方案不可混入顶层模型表');
  const doc = validateModel(source.config, file);
  const environment = Object.hasOwn(source, 'environment') ? validateEnvironment(source.environment) : undefined;
  return { doc, environment };
}
function inside(root, name) {
  const result = path.resolve(root, name), relative = path.relative(root, result);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw Error('项目配置路径越出项目：' + name);
  return result;
}
function independentFile(file) {
  safeParents(file);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('项目配置不可为链接或特殊文件：' + file);
  return Boolean(stat);
}
function discover(project) {
  const root = path.resolve(project), agents = path.join(root, 'AGENTS.md');
  let registered;
  if (independentFile(agents)) {
    const text = fs.readFileSync(agents, 'utf8'), matches = [...text.matchAll(/^autopilot_config:[ \t]*(.+?)[ \t]*\r?$/gm)];
    if (matches.length > 1) throw Error('AGENTS.md重复autopilot_config');
    if (matches.length) {
      const name = matches[0][1].trim().replace(/^(['"])(.*)\1$/, '$2');
      registered = inside(root, name);
      independentFile(registered);
      const raw = JSON.parse(fs.readFileSync(registered, 'utf8').replace(/^\uFEFF/, ''));
      if (raw.model_config_file !== undefined) {
        if (typeof raw.model_config_file !== 'string' || !raw.model_config_file.trim()) throw Error('model_config_file需要明确路径');
        const file = path.isAbsolute(raw.model_config_file) ? path.normalize(raw.model_config_file) : inside(root, raw.model_config_file);
        read(file);
        return { root, file, source: 'autopilot_config.model_config_file', registered, shared: path.relative(root, file).startsWith('..') || path.isAbsolute(path.relative(root, file)) };
      }
      if (raw.models || raw.tiers) throw Error('项目已有内联models/tiers；请先显式迁移到model_config_file，保留原有路由');
    }
  }
  const candidates = ['_plan/model-routing.json', 'model-routing.json'].map(name => path.join(root, name)).filter(independentFile);
  if (candidates.length > 1) throw Error('发现两份模型表；请在autopilot_config.model_config_file中明确指定或通过--file选择');
  if (candidates.length) { read(candidates[0]); return { root, file: candidates[0], source: 'project', registered, shared: false }; }
  return { root, file: path.join(root, '_plan/model-routing.json'), source: 'new', registered, shared: false };
}
function baseline(doc) {
  const template = read(TEMPLATE), added = [];
  for (const id of REQUIRED) if (!Object.hasOwn(doc.scenarios, id)) {
    doc.scenarios[id] = template.scenarios[id]; added.push(id);
  }
  return added;
}
function prepare(root, from) {
  const found = discover(root);
  if (found.source !== 'new') return { ...found, created: false, missing: REQUIRED.filter(id => !Object.hasOwn(read(found.file).scenarios, id)),
    ...(from ? { notice: '项目已有模型配置，保留原配置，未导入模型或环境。' } : {}) };
  const { doc, environment } = importSource(from ? path.resolve(from) : TEMPLATE);
  if (readEnvironment(root).revision !== 'missing') throw Error('项目已有环境配置，未创建模型表，避免混搭；请先核实已有配置。');
  baseline(doc);
  let content = JSON.stringify(doc, null, 2) + '\n';
  if (Buffer.byteLength(content) > MAX_BYTES) content = JSON.stringify(doc);
  if (Buffer.byteLength(content) > MAX_BYTES) throw Error('模型配置超过128 KiB');
  return { ...found, created: true, content, ...(environment ? { environment, environmentFile: environmentFile(root) } : {}) };
}
function commit(result) {
  safeParents(result.file);
  fs.mkdirSync(path.dirname(result.file), { recursive: true });
  if (readEnvironment(result.root).revision !== 'missing') throw Error('项目环境已变化，请重新预览');
  const fd = fs.openSync(result.file, 'wx');
  const created = fs.fstatSync(fd);
  try {
    fs.writeFileSync(fd, result.content);
    if (result.environment) saveEnvironment(result.root, result.environment, 'missing');
  } catch (error) {
    const current = fs.lstatSync(result.file, { throwIfNoEntry: false });
    if (current && current.dev === created.dev && current.ino === created.ino) fs.unlinkSync(result.file);
    throw error;
  } finally { fs.closeSync(fd); }
}
function initialize(root, from, dryRun = false) {
  const result = prepare(root, from);
  if (result.created && !dryRun) commit(result);
  const { content, environment, ...info } = result;
  return { ...info, dry_run: dryRun, execution_enabled_by_this_action: false };
}
module.exports = { discover, prepare, initialize, commit, baseline, REQUIRED, TEMPLATE, PERSONAL_TEMPLATE, read, safeParents };
