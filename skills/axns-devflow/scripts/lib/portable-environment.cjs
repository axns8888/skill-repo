'use strict';
// Standalone project format: never consult the user's DSH or browser configuration.
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const LIMIT = 32768;
const maxima = { defaultMaxGoalRounds: 10000, blockedAfterConsecutiveRounds: 1000, maxTasks: 100000, maxActiveSubagents: 1000, maxRounds: 10000 };
const id = value => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
function check(ok, message = '项目环境配置格式无效或包含未授权字段', status = 400) {
  if (!ok) throw Object.assign(Error(message), { status });
}
function shape(obj, keys) {
  check(obj && typeof obj === 'object' && Object.getPrototypeOf(obj) === Object.prototype && Object.keys(obj).every(k => keys.includes(k)));
}
function validateBrowser(s) {
  shape(s, ['version', 'enabled', 'defaultPreset', 'presets', 'matrix', 'overrides']);
  check(s.version === 1 && typeof s.enabled === 'boolean');
  check(Array.isArray(s.presets) && s.presets.length > 0 && s.presets.length <= 64);
  const ids = new Set();
  for (const p of s.presets) {
    shape(p, ['id', 'name', 'width', 'height']);
    check(id(p.id) && !ids.has(p.id), '浏览器尺寸编号无效或重复');
    check(typeof p.name === 'string' && p.name.trim() === p.name && p.name.length > 0 && p.name.length <= 64 &&
      !/[\x00-\x1f\x7f/\\:@=]/.test(p.name) && !/(?:bearer\s|sk-|token|password|secret|api[_-]?key)/i.test(p.name), '浏览器尺寸名称无效或含敏感信息');
    check(Number.isInteger(p.width) && p.width >= 320 && p.width <= 7680 && Number.isInteger(p.height) && p.height >= 240 && p.height <= 4320, '浏览器宽高超出范围');
    ids.add(p.id);
  }
  check(ids.has(s.defaultPreset), '默认尺寸不存在');
  check(Array.isArray(s.matrix) && s.matrix.every(item => ids.has(item)) && new Set(s.matrix).size === s.matrix.length, '验收组合存在重复或无效尺寸');
  check(Array.isArray(s.overrides) && s.overrides.length <= 256);
  const seen = new Set();
  for (const rule of s.overrides) {
    shape(rule, ['scope', 'key', 'preset']);
    check(rule.scope === 'scene' && id(rule.key) && ids.has(rule.preset) && !seen.has(rule.key), '只支持有效且不重复的场景尺寸覆盖');
    seen.add(rule.key);
  }
}
function validateEnvironment(env) {
  shape(env, ['version', 'dsh', 'browser']);
  check(env.version === 1, '项目环境版本无效');
  if (Object.hasOwn(env, 'dsh')) {
    shape(env.dsh, ['defaultEnabled', ...Object.keys(maxima)]);
    for (const [key, value] of Object.entries(env.dsh)) {
      check(key === 'defaultEnabled' ? typeof value === 'boolean' : Number.isInteger(value) && value >= 1 && value <= maxima[key], 'DSH 期望值类型或范围无效：' + key);
    }
  }
  if (Object.hasOwn(env, 'browser')) validateBrowser(env.browser);
  check(Buffer.byteLength(JSON.stringify(env)) <= LIMIT, '项目环境超过32 KiB');
  return env;
}
function safeParents(file) {
  for (let at = path.dirname(file); ; at = path.dirname(at)) {
    const stat = fs.lstatSync(at, { throwIfNoEntry: false });
    check(!stat || stat.isDirectory(), '目录位置存在链接或文件：' + at);
    if (at === path.dirname(at)) break;
  }
}
const environmentFile = project => path.resolve(project, '.devflow', 'environment.json');
function readEnvironment(project) {
  const file = environmentFile(project);
  safeParents(file);
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return { environment: { version: 1 }, revision: 'missing' };
  check(stat.isFile() && stat.nlink === 1 && stat.size <= 64 * 1024, '项目环境不是独立普通文件，可能为链接或文件过大');
  const bytes = fs.readFileSync(file);
  let environment;
  try { environment = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); }
  catch { check(false, '项目环境不是有效的 JSON'); }
  return { environment: validateEnvironment(environment), revision: createHash('sha256').update(bytes).digest('hex') };
}
function saveEnvironment(project, environment, revision) {
  const file = environmentFile(project), lock = file + '.lock', tmp = file + '.' + randomUUID() + '.tmp';
  const content = JSON.stringify(validateEnvironment(environment)) + '\n';
  safeParents(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.mkdirSync(lock); }
  catch (err) { if (err.code === 'EEXIST') check(false, '项目环境正在保存，请刷新后重试', 409); throw err; }
  try {
    check(readEnvironment(project).revision === revision, '项目环境已变化，请刷新后重试', 409);
    fs.writeFileSync(tmp, content, { flag: 'wx', mode: 0o600 });
    check(readEnvironment(project).revision === revision, '项目环境已变化，请刷新后重试', 409);
    fs.renameSync(tmp, file);
    return readEnvironment(project);
  } finally { fs.rmSync(tmp, { force: true }); fs.rmdirSync(lock); }
}
module.exports = { validateEnvironment, readEnvironment, saveEnvironment, safeParents, environmentFile };
