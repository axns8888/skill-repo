#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const filePath = () => path.resolve(process.env.DEVFLOW_VIEWPORT_FILE || path.join(os.homedir(), '.agents', 'devflow', 'browser-settings.json'));
const keyOf = value => process.platform === 'win32' ? value.toLowerCase() : value;
const normalize = (scope, key) => scope === 'project' ? keyOf(path.resolve(key)) : scope === 'host' ? key.toLowerCase() : key;
const validId = id => typeof id === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(id);
function validProfile(id) {
  if (validId(id)) return true;
  const parts = String(id).split('+');
  const [host, project, date, seq] = parts;
  if (parts.length !== 4 || !validId(host) || !validId(project) || !/^\d{8}$/.test(date) || !/^\d{4}$/.test(seq) || Number(seq) === 0) return false;
  const stamp = `${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6)}`;
  const parsed = new Date(stamp+'T00:00:00Z');
  return !date.startsWith('0000') && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === stamp;
}
const limit = 64 * 1024;
function defaults() {
  const presets = [['desktop','标准桌面',1920,1080],['wide','高清桌面',2560,1440],['laptop','笔记本',1366,768],
    ['office','办公屏',1440,900],['tablet','平板横屏',1024,768],['portrait','平板竖屏',768,1024],
    ['phone','手机竖屏',390,844],['android','安卓手机',360,800]].map(([id,name,width,height]) => ({id,name,width,height}));
  return { version:1, enabled:true, defaultPreset:'desktop', presets, matrix:['desktop','office','laptop'], overrides:[] };
}
function check(ok, message = '浏览器尺寸配置格式无效') { if (!ok) throw Error(message); }
function shape(obj, names) {
  check(obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => names.includes(k)));
}
function clean(s, max) { return typeof s === 'string' && s.length > 0 && s.length <= max && s === s.trim() && !/[\x00-\x1f]/.test(s); }
function checkSize(w,h) {
  check(Number.isInteger(w) && w >= 320 && w <= 7680 && Number.isInteger(h) && h >= 240 && h <= 4320, '宽度须为320–7680，高度须为240–4320的整数');
}
function validate(s) {
  shape(s, ['version','enabled','defaultPreset','presets','matrix','overrides']);
  check(s.version === 1 && typeof s.enabled === 'boolean');
  check(Array.isArray(s.presets) && s.presets.length > 0 && s.presets.length <= 64);
  const ids = new Set();
  for (const p of s.presets) {
    shape(p, ['id','name','width','height']);
    check(validId(p.id) && clean(p.name,64) && !ids.has(p.id), '预设编号重复或名称无效');
    checkSize(p.width,p.height); ids.add(p.id);
  }
  check(ids.has(s.defaultPreset), '默认尺寸不存在');
  check(Array.isArray(s.matrix) && s.matrix.every(id => ids.has(id)) && new Set(s.matrix).size === s.matrix.length, '验收组合存在重复或无效尺寸');
  check(Array.isArray(s.overrides) && s.overrides.length <= 256);
  const seen = new Set();
  for (const rule of s.overrides) {
    shape(rule, ['scope','key','preset']);
    check(['host','project','scene','profile'].includes(rule.scope) && clean(rule.key,1024) && ids.has(rule.preset), '覆盖规则不完整');
    if (rule.scope === 'project') check(path.isAbsolute(rule.key), '项目目录必须为绝对路径');
    const key = rule.scope + ':' + normalize(rule.scope,rule.key);
    check(!seen.has(key), '同一范围不能重复指定尺寸'); seen.add(key);
  }
  return s;
}
function source(file) {
  try {
    const stat = fs.lstatSync(file);
    check(stat.isFile() && stat.nlink === 1 && stat.size <= limit, '设置文件不是普通文件或过大');
    const bytes = fs.readFileSync(file);
    return { revision:hash(bytes), value:JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,'')) };
  } catch (e) { if (e.code === 'ENOENT') return { revision:'missing', value:null }; throw e; }
}
function publish(file, data, revision) {
  const bytes = JSON.stringify(data,null,2) + '\n';
  check(Buffer.byteLength(bytes) <= limit, '设置超过64 KiB');
  const dir = path.dirname(file); fs.mkdirSync(dir,{recursive:true});
  check(!fs.lstatSync(dir).isSymbolicLink(), '设置目录不可为链接');
  const tmp = file + '.' + randomUUID() + '.tmp', lock = file + '.lock';
  try { fs.mkdirSync(lock); } catch (e) { if (e.code === 'EEXIST') throw Object.assign(Error('配置被占用，请稍后重试'),{conflict:true}); throw e; }
  try {
    const before = source(file);
    if (revision !== undefined && before.revision !== revision) throw Object.assign(Error('配置已在其他窗口变更，请刷新'),{conflict:true});
    if (before.revision === hash(bytes)) return;
    fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
    fs.renameSync(tmp,file);
  } finally { fs.rmSync(tmp,{force:true}); fs.rmdirSync(lock); }
}
function binding(file, project) {
  return path.join(path.dirname(file), 'profile-' + hash(normalize('project',project)) + '.json');
}
function resolve(s, context) {
  validate(s);
  let id = s.defaultPreset, source = 'default';
  for (const scope of ['host','project','profile','scene']) {
    if (!context[scope]) continue;
    const hit = s.overrides.find(r => r.scope === scope && normalize(scope,r.key) === normalize(scope,context[scope]));
    if (hit) { id = hit.preset; source = scope; }
  }
  if (context.preset) { id = context.preset; source = 'task'; }
  let preset = s.presets.find(p => p.id === id);
  check(preset, '指定的尺寸预设不存在');
  if (context.width !== undefined || context.height !== undefined) {
    check(!context.preset, '预设和临时宽高只能指定一项');
    const width = Number(context.width), height = Number(context.height); checkSize(width,height);
    preset = { id:'temporary', name:'临时尺寸',width,height }; source = 'task';
  }
  return { source, preset };
}
function settings(opts = {}) {
  const file = filePath(), raw = source(file);
  const s = raw.revision === 'missing' ? defaults() : validate(raw.value);
  const project = opts.project ? path.resolve(opts.project) : '', host = os.hostname();
  const profile = opts.profile || (project ? source(binding(file,project)).value?.profile : '') || '';
  const scene = opts.scene || 'browser_operation';
  return { revision:raw.revision, file, host, project, profile, settings:s, defaults:defaults(),
    effective:resolve(s,{...opts,host,project,profile,scene}) };
}
function projectBrowser(project) {
  if (!project) return null;
  const root=path.resolve(project), folder=path.join(root,'.devflow');
  const stat=fs.lstatSync(folder,{throwIfNoEntry:false});
  if (!stat) return null;
  check(stat.isDirectory() && !stat.isSymbolicLink(), '项目环境目录异常');
  if (!fs.lstatSync(path.join(folder,'environment.json'),{throwIfNoEntry:false})) return null;
  const {readEnvironment} = require('../axns-devflow/scripts/lib/portable-environment.cjs');
  return readEnvironment(root).environment.browser ?? null;
}
function plan(opts = {}) {
  const projectSettings=projectBrowser(opts.project);
  const r=projectSettings ? {settings:projectSettings,effective:resolve(projectSettings,{...opts,scene:opts.scene||'browser_operation'})} : settings(opts);
  const s=r.settings;
  const explicit = r.effective.source === 'task';
  const targets = opts.matrix ? s.matrix.map(id => s.presets.find(p => p.id === id)) : [r.effective.preset];
  check(targets.length, '尚未选择多尺寸验收组合');
  return { enabled: s.enabled || explicit || !!opts.matrix, source:opts.matrix?'matrix':projectSettings && r.effective.source==='default'?'project':r.effective.source, targets,
    strategy:'new_isolated_window', measured:false, screenshot_max_width:0, zoom:'observe_only', device_scale:'observe_only' };
}
function main(argv) {
  const action = argv.shift(), opts = {};
  const allowed = {settings:[],save:['payload'],bind:[],plan:['matrix','width','height','preset'],serve:['matrix','width','height','preset','port']};
  check(Object.hasOwn(allowed,action),'用法：viewport.cjs settings|save|bind|plan|serve [--project 目录] [--scene 场景] [--profile 方案]');
  while (argv.length) {
    const arg = argv.shift(), name = arg.slice(2);
    check(arg.startsWith('--') && ['project','scene','profile',...allowed[action]].includes(name) && !Object.hasOwn(opts,name),'参数无效或重复：'+arg);
    opts[name] = name === 'matrix' ? true : argv.shift(); check(opts[name] && !String(opts[name]).startsWith('--'), '缺少参数值');
  }
  if (action === 'bind') {
    check(opts.project && path.isAbsolute(opts.project) && validProfile(opts.profile), '需要项目绝对路径与有效方案编号');
    publish(binding(filePath(),opts.project),{profile:opts.profile}); return { bound:true };
  }
  if (action === 'save') {
    const payload = JSON.parse(opts.payload); shape(payload,['revision','settings']);
    check(typeof payload.revision === 'string','缺少配置修订号');
    publish(filePath(),validate(payload.settings),payload.revision);
  }
  if (action === 'plan') return plan(opts);
  if (action === 'serve') {
    const selection = plan(opts);
    if (!selection.enabled) return { ...selection, reason:'disabled' };
    return require('./calibration.cjs').serve(selection,Number(opts.port ?? 0));
  }
  return settings(opts);
}
if (require.main === module) Promise.resolve().then(() => main(process.argv.slice(2)))
  .then(value => console.log(JSON.stringify(value))).catch(e => { console.error(e.message); process.exitCode = e.conflict ? 2 : 1; });
module.exports = { defaults, validate, resolve, settings, plan, main };
