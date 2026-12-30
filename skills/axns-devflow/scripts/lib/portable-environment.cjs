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
function validateEnvironment(env) {
  shape(env, ['version', 'dsh', 'browser']);
  check(env.version === 1, '项目环境版本无效');
  if (Object.hasOwn(env, 'dsh')) {
    shape(env.dsh, ['defaultEnabled', ...Object.keys(maxima)]);
    for (const [key, value] of Object.entries(env.dsh)) {
      check(key === 'defaultEnabled' ? typeof value === 'boolean' : Number.isInteger(value) && value >= 1 && value <= maxima[key], 'DSH 期望值类型或范围无效：' + key);
    }
  }
  // Legacy browser viewport settings are ignored; default viewport size is owned by dsh-control-windows.
  check(Buffer.byteLength(JSON.stringify(env)) <= LIMIT, '项目环境超过32 KiB');
  const cleaned = { ...env }; delete cleaned.browser;
  return cleaned;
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
  const cleaned = { ...environment }; delete cleaned.browser;
  const content = JSON.stringify(validateEnvironment(cleaned)) + '\n';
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
