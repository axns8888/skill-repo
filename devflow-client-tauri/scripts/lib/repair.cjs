'use strict';
// 恢复只接受项目内的两种标准模型表。项目声明仅参与复核，永远不进入写入清单。
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DeploymentError, absolute, relative, storage, read, inspectProject, repairTools } = require('./deployment.cjs');
const { readBytes, projectHeader, loadRecord, writeChange, withDeploymentLock, noPending,
  modelTable, validateSelection, maxModel, check, digest, inside, safeParents } = repairTools;
const targets = ['_plan/model-routing.json', 'model-routing.json'];
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });
const identifier = id => typeof id === 'string' && /^[a-f0-9]{64}$/.test(id);
const hash = value => digest(JSON.stringify(value));
const changed = '项目或备份已变化，请重新诊断并预览';
const legacyWarning = '旧备份无法证明所属项目，请单独确认来源。';
const invalid = '恢复来源不符合模型表要求，请检查结构、引用、敏感字段和大小限制';

function directory(dir) {
  safeParents(path.join(dir, 'placeholder'));
  return stat(dir) ? fs.readdirSync(dir) : [];
}

// 模型结构及有效路由沿用部署校验。另对照原生字节上限，避免恢复后无法再编辑或导出。
function sourceDocument(text) {
  try {
    check(typeof text === 'string' && Buffer.byteLength(text) <= maxModel);
    const doc = modelTable(text);
    validateSelection(doc);
    check(Buffer.byteLength(JSON.stringify(doc, null, 2) + '\n') <= maxModel);
    // 原样恢复文件时，不能让重复键藏入解析器已丢弃的内容。合法模型的数值字段均为整数。
    let fields = 0;
    for (const [token] of text.matchAll(/"(?:[^"\\]|\\.)*"|:|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
      if (token === ':') fields++;
      else if (!token.startsWith('"')) check(/^\d+$/.test(token));
    }
    function inspect(value, key) {
      if (typeof value === 'string') {
        const normalized = value.normalize('NFKC');
        check(value.isWellFormed() && !/(?:[a-z]:[\/\\]|\\\\|(?:^|[\s：=])\/[^\s/])/i.test(normalized));
        if (key === 'label' || key === 'description' || key === 'reasoning' || key === 'note') {
          check(Buffer.byteLength(value) <= (key === 'label' ? 128 : key === 'reasoning' ? 256 : 2000));
        }
      } else if (value && typeof value === 'object') {
        for (const [child, item] of Object.entries(value)) {
          if (!Array.isArray(value)) fields--;
          check(!['constructor', 'prototype', '__proto__'].includes(child));
          inspect(item, key === 'notes' ? 'note' : child);
        }
      }
    }
    inspect(doc);
    check(fields === 0);
    return doc;
  } catch { throw new DeploymentError(invalid); }
}

function snapshot(project) {
  const dir = storage(project);
  const legacy = path.resolve(dir, '../../backups');
  check(!inside(project, legacy) && !inside(legacy, project), '备份与项目目录不能重叠');
  const files = new Map();
  function get(name) {
    if (!files.has(name)) files.set(name, read(path.join(project, relative(name))));
    return files.get(name);
  }
  const { config, state, text, local } = projectHeader(get);
  check(!/^[ \t]+autopilot_config:/m.test(text) && (!state.enabled || state.config), '项目调度声明不明确，请先核实');
  const declared = config.model_config_file;
  check(declared === undefined || targets.includes(declared), '不支持共享或自定义路径的模型表');
  const raw = targets.map(name => readBytes(path.join(project, name)));
  const found = targets.filter((_, i) => raw[i] !== null);
  check(found.length <= 1 && (!declared || !found.length || declared === found[0]), '发现多份模型表或登记路径不一致，请先人工核实');
  const target = declared || found[0] || targets[0];
  const before = raw[targets.indexOf(target)];
  const currentHash = before === null ? '' : digest(before);
  for (const name of ['.devflow/environment.json', '_plan/prompts/project.md', '_plan/flow.md', '_plan/prompts/acceptance.json']) get(name);
  const original = stat(project);
  const revision = hash([project, original.dev, original.ino, target, currentHash, [...files]]);
  let status = 'missing';
  if (before !== null) {
    status = 'invalid';
    try {
      const source = before.toString('utf8');
      if (Buffer.from(source).equals(before)) {
        validateSelection(modelTable(source));
        status = 'valid';
      }
    } catch (error) { if (!(error instanceof DeploymentError)) throw error; }
  }
  function verify(expected = before) {
    const now = stat(project);
    check(now?.isDirectory() && now.dev === original.dev && now.ino === original.ino && storage(project) === dir, changed);
    for (const [name, value] of files) check(read(path.join(project, name)) === value, changed);
    for (const name of targets) {
      const bytes = readBytes(path.join(project, name));
      check(name !== target || expected === null ? bytes === null : bytes?.equals(expected), changed);
    }
  }
  function projected(after) {
    const result = inspectProject(name => name === target ? after : targets.includes(name) ? null : get(name));
    check(result.model === target && result.doc, changed);
    check(!local.model_association || local.model_association.preset === result.doc.active_preset, '恢复方案与已登记的项目关联预设不一致，请先人工核实');
    return result;
  }
  return { project, dir, legacy, target, before, currentHash, revision, state: status, config, verify, projected };
}

// 不依据心跳超时释放持权；即使指针消失，也检查残留窗口和运行中的阶段。
function guard(ctx, locked = false) {
  const { project, dir, config } = ctx;
  const busy = '存在活动任务、调度锁或未核实的执行状态，禁止修复';
  const git = stat(path.join(project, '.git'));
  check(!git || git.isDirectory(), '只支持版本库主检出目录，不跟随外部工作区');
  if (!git) {
    for (let at = path.dirname(project); at !== path.dirname(at); at = path.dirname(at)) {
      check(!stat(path.join(at, '.git')), '请选择版本库主检出目录');
    }
  }
  if (!locked) {
    noPending(dir);
    check(!stat(path.join(dir, '.lock')), '当前项目正在部署，请稍后重新诊断');
  }
  check(!config.execution?.enabled, '项目已开启自动执行，请先安全停用后再修复');
  check(!read(path.join(project, '_plan/.active_plan'))?.trim(), busy);
  check(!directory(path.join(project, '_plan/active')).some(name => /\.pointer$/i.test(name)), busy);
  for (const name of ['.git/axns-devflow.lock', '_plan/autopilot/.lock', '_plan/.lock', '.lock', ctx.target + '.lock']) {
    const file = path.join(project, name);
    safeParents(file);
    check(!stat(file), busy);
  }
  const runtime = path.join(project, '_plan/autopilot');
  const names = directory(runtime);
  check(names.length <= 1024, busy);
  for (const name of names) {
    const task = path.join(runtime, relative(name));
    const info = stat(task);
    if (info?.isFile()) { check(!/^(?:window|stage)\.json$|\.(?:pending|lock)$/i.test(name), busy); continue; }
    check(info?.isDirectory() && !stat(path.join(task, 'window.json')) && !stat(path.join(task, '.lock')), busy);
    const stage = read(path.join(task, 'stage.json'), 128 * 1024);
    if (stage !== null) {
      const data = JSON.parse(stage.replace(/^\uFEFF/, ''));
      check(data?.task_id === name && data.state === 'completed', busy);
    }
  }
}

// 仅从当前项目签名的部署记录和客户端创建的两类旧项目备份取值。
// 旧版摘要前缀只用来发现损坏，不能证明归属；调用方不能传文件名。
const desktop = /^project-model-(\d{8})-(\d{6})-\d{9}-([a-f0-9]{8})\.json$/;
const development = /^project-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.json$/;
function sources(ctx, wanted) {
  const { dir, legacy, target, project } = ctx;
  const entries = [], warnings = [];
  let selected, skipped = false;
  function add(origin, file, side, text, label, reload) {
    if (text === null) return;
    const config = sourceDocument(text);
    const sourceHash = digest(text);
    const id = hash([project, target, origin, file, side, sourceHash]);
    entries.push({ id, origin, label: label || '旧备份 · ' + id.slice(0, 8),
      preset: config.active_preset, models: Object.keys(config.models).length });
    if (id === wanted) selected = { config, text, id, origin, sourceHash, verify: () => check(reload() === text, changed) };
  }
  function scan(base, accepts, visit) {
    // 部署文件名是摘要，不代表时间；限制读取量时优先保留近期备份。
    const names = directory(base).filter(accepts).map(file => {
      const info = stat(path.join(base, file));
      return { file, info };
    }).sort((a, b) => (b.info?.mtimeMs || 0) - (a.info?.mtimeMs || 0));
    if (names.length > 100) skipped = true;
    let budget = 64 * 1024 * 1024;
    for (const { file, info } of names.slice(0, 100)) {
      try {
        check(info?.isFile() && info.nlink === 1 && info.size <= budget);
        budget -= info.size;
        visit(file);
      } catch { skipped = true; }
    }
  }
  scan(dir, file => /^[a-f0-9]{64}\.json$/.test(file), file => {
    const load = () => loadRecord(dir, file.slice(0, -5), project);
    const { time, kind, changes } = load();
    check(typeof time === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) && new Date(time).toISOString() === time);
    const index = changes.findIndex(row => row.name === target);
    if (index < 0) return;
    for (const side of ['before', 'after']) {
      try {
        const label = (kind === 'apply' ? '部署' : '回滚') + (side === 'before' ? '前' : '后') + ' · ' + time;
        add('history', file, side, changes[index][side], label, () => load().changes[index][side]);
      } catch { skipped = true; }
    }
  });
  entries.sort((a, b) => b.label.slice(-24).localeCompare(a.label.slice(-24)));
  scan(legacy, file => desktop.test(file) || development.test(file), file => {
    const reload = () => read(path.join(legacy, file), maxModel);
    const text = reload(), match = desktop.exec(file);
    if (match) {
      const [, day, clock, prefix] = match;
      const stamp = day.replace(/^(....)(..)(..)$/, '$1-$2-$3') + 'T' + clock.replace(/^(..)(..)(..)$/, '$1:$2:$3') + '.000Z';
      check(new Date(stamp).toISOString() === stamp && digest(text).startsWith(prefix));
    }
    add('legacy', file, '', text, '', reload);
  });
  if (skipped) warnings.push('部分备份无法验证或超出读取限制，已跳过。');
  if (entries.some(row => row.origin === 'legacy')) warnings.push(legacyWarning);
  return { entries, warnings, selected };
}

function select(ctx, req) {
  check(Object.hasOwn(req, 'sourceId') !== Object.hasOwn(req, 'config'), '请只选择一种模型表来源');
  if (Object.hasOwn(req, 'sourceId')) {
    check(identifier(req.sourceId), '请重新选择备份');
    const { selected } = sources(ctx, req.sourceId);
    check(selected, changed);
    return selected;
  }
  check(req.action !== 'repairDraft', '载入候选只接受备份编号');
  const text = JSON.stringify(req.config, null, 2) + '\n';
  return { origin: 'config', config: sourceDocument(text), text, sourceHash: digest(text), verify() {} };
}

function preview(ctx, source) {
  const { target, revision: baseRevision, state } = ctx;
  check(state !== 'valid', '当前模型表有效，不允许使用修复覆盖');
  const next = ctx.projected(source.text);
  const warnings = [state === 'missing' ? '将新建缺失的模型表，先记录缺失状态。' : '将替换损坏的模型表，先独立备份原始内容。'];
  if (source.origin === 'legacy') warnings.push(legacyWarning);
  if (!next.info.associate) warnings.push('模型关联尚未启用，本次修复不会改变项目设置。');
  const { config, sourceHash } = source;
  const revision = hash(['repair', baseRevision, source.origin, source.id, sourceHash]);
  return { revision, target, sourceHash, warnings, preset: config.active_preset, models: Object.keys(config.models).length };
}

// 应急备份与部署历史隔离，损坏内容按字节保存，不解析、不导出、不进入回滚清单。
function apply(ctx, source) {
  const { project, target, before, dir } = ctx;
  const after = Buffer.from(source.text), file = path.join(project, target);
  return withDeploymentLock(dir, verifyLock => {
    function verify(expected, pending) {
      verifyLock(pending);
      guard(ctx, true);
      source.verify();
      ctx.verify(expected);
    }
    verify(before);
    const id = 'repair-' + randomUUID();
    const backup = id + (before === null ? '.missing' : '.bak'), pending = id + '.pending';
    const copy = path.join(dir, backup), marker = path.join(dir, pending);
    const previous = before ?? Buffer.from(JSON.stringify({ version: 1, target, missing: true }));
    const record = JSON.stringify({ version: 1, target, backup, before: ctx.currentHash, after: source.sourceHash });
    const options = { flag: 'wx', mode: 0o600, flush: true };
    fs.writeFileSync(copy, previous, options);
    function verifyBackup() {
      check(readBytes(copy)?.equals(previous), '应急备份校验失败，请核实本机存储');
    }
    verifyBackup();
    verifyLock();
    fs.writeFileSync(marker, record, options);
    function checkMarker() {
      check(read(marker, 1024) === record, '应急备份记录已变化，请人工核实');
    }
    const created = new Set();
    let staged;
    try {
      checkMarker();
      verify(before, pending);
      writeChange(project, { name: target, before, after }, created, identity => {
        staged = identity;
        verifyBackup();
        checkMarker();
        verify(before, pending);
      });
      verify(after, pending);
      const actual = read(file, maxModel);
      check(actual === source.text && digest(actual) === source.sourceHash, changed);
      ctx.projected(actual);
      verifyBackup();
      verify(after, pending);
      checkMarker();
      fs.unlinkSync(marker);
      return { verified: true, target, backup, sourceHash: source.sourceHash };
    } catch (error) {
      try {
        // 仅回退自己已发布且仍未被别人改动的文件。无法证明身份时保留待核实标记。
        safeParents(file);
        const actual = stat(file);
        if (actual && actual.dev === staged?.dev && actual.ino === staged?.ino) {
          writeChange(project, { name: target, before: after, after: before }, created);
        }
        const restored = readBytes(file);
        check(before === null ? restored === null : restored?.equals(before));
        for (const folder of created) {
          safeParents(path.join(folder, 'placeholder'));
          if (stat(folder) && !fs.readdirSync(folder).length) fs.rmdirSync(folder);
        }
        checkMarker();
        fs.unlinkSync(marker);
      } catch { throw new DeploymentError('未能核实还原结果，已保留应急备份，请人工核实，禁止重复写入'); }
      throw error;
    }
  });
}

function repair(req) {
  const fields = {
    repairList: [],
    repairDraft: ['baseRevision', 'sourceId', 'confirm', 'confirmLegacy'],
    repairPreview: ['baseRevision', 'sourceId', 'config'],
    repairApply: ['baseRevision', 'sourceId', 'config', 'revision', 'confirm', 'confirmLegacy'],
  };
  check(typeof req?.action === 'string' && Object.hasOwn(fields, req.action) &&
    Object.keys(req).every(k => ['action', 'project', ...fields[req.action]].includes(k)),
    '修复请求包含不支持的操作或字段');
  check(typeof req.project === 'string' && !req.project.split(/[\\/]/).some(part => /[. ]$/.test(part)), '项目目录不安全');
  const project = fs.realpathSync(absolute(req.project, true));
  const ctx = snapshot(project);
  if (req.action === 'repairList') {
    const { entries, warnings } = sources(ctx);
    try { guard(ctx); } catch { warnings.push('当前项目存在未完成的操作、自动执行或任务占用，不能修复。'); }
    ctx.verify();
    const { target, revision, state, currentHash } = ctx;
    return { target, revision, state, currentHash, warnings, sources: entries };
  }
  check(req.baseRevision === ctx.revision, changed);
  const source = select(ctx, req);
  source.verify();
  ctx.verify();
  if (req.action !== 'repairPreview') {
    check(req.confirm === true, '请先核对并明确确认');
    check(source.origin !== 'legacy' || req.confirmLegacy === true, legacyWarning);
  }
  if (req.action === 'repairDraft') {
    check(ctx.state === 'valid', '当前模型表缺失或损坏，请先预览修复');
    return { target: ctx.target, sourceHash: source.sourceHash, config: source.config };
  }
  guard(ctx);
  const result = preview(ctx, source);
  if (req.action === 'repairPreview') return result;
  check(req.revision === result.revision, changed);
  return apply(ctx, source);
}

function run(req) {
  try { return repair(req); }
  catch (error) {
    if (error instanceof DeploymentError) throw error;
    throw new DeploymentError('无法安全恢复，请检查项目声明、目录、备份和文件权限');
  }
}

module.exports = { run };
