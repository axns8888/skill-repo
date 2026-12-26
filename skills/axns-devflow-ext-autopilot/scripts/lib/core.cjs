#!/usr/bin/env node
'use strict';
// Read-only advice. A platform adapter must reserve windows and perform authorized actions.
const fs = require('node:fs');
const humanAcceptance = require('./acceptance.cjs');
const launchPolicy = require('./launch-policy.cjs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const STAGES = ['P0', 'P1', 'P2', 'P3', 'P4', 'P5'];
const STATES = ['ready', 'running', 'completed', 'failed'];
function fail(message) { throw new Error(message); }
function transient(code, message) { const error = new Error(message); error.code = code; throw error; }
function object(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} 必须为对象`);
  return value;
}
function keys(value, allowed, label) {
  object(value, label);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${label}.${key} 未知字段`);
}
function positive(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) fail(`${label} 必须为正整数`);
  return value;
}
function boolean(value, fallback, label) {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') fail(`${label} 必须为布尔值`);
  return value;
}
function id(value) {
  if (typeof value !== 'string' || value.length > 80 || !/^(?:\d{8}-[a-z0-9][a-z0-9-]{0,55}|\d{6}-[A-Z]\d{2,4}-[a-z0-9]+(?:-[a-z0-9]+){0,15})$/.test(value)) fail(`无效 task-id：${value}`);
  return value;
}
function relativePath(relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) || relative.includes('\\') ||
      relative.split('/').some(x => !x || x === '.' || x === '..') || relative.includes(':')) fail(`无效相对路径：${relative}`);
  return relative;
}
function safe(root, relative) {
  relativePath(relative);
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    try { if (fs.lstatSync(current).isSymbolicLink()) fail(`路径含链接：${current}`); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  return current;
}
function git(root, args, optional = false, raw = false) {
  const r = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.error) { if (optional && r.error.code === 'ENOENT') return null; throw r.error; }
  if (r.status !== 0) { if (optional) return null; fail(`git ${args[0]}: ${r.stderr.trim()}`); }
  return raw ? r.stdout : r.stdout.trimEnd();
}
// Re-read the observed files/directories before emitting any advice. This detects changes
// during a read, but cannot replace an adapter's atomic reservation immediately before action.
function observer() {
  const observed = new Map();
  function text(file) {
    let value;
    try { value = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; value = null; }
    observed.set(file, { directory: false, value }); return value;
  }
  function names(dir) {
    let value;
    try { value = fs.readdirSync(dir).sort(); } catch (e) { if (e.code !== 'ENOENT') throw e; value = null; }
    observed.set(dir, { directory: true, value: JSON.stringify(value) }); return value || [];
  }
  function json(file) {
    const value = text(file); if (value === null) return null;
    try { return object(JSON.parse(value.replace(/^\uFEFF/, '')), file); }
    catch (e) { fail(`JSON 无效 ${file}：${e.message}`); }
  }
  function verify() {
    for (const [file, entry] of observed) {
      let value;
      try { value = entry.directory ? JSON.stringify(fs.readdirSync(file).sort()) : fs.readFileSync(file, 'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; value = entry.directory ? 'null' : null; }
      if (value !== entry.value) transient('AXNS_OBSERVATION_CHANGED', `读取期间状态改变，请重新判定：${file}`);
    }
  }
  return { text, names, json, verify };
}
function agents(text) {
  text = (text || '').replace(/^\uFEFF/, '');
  for (const key of ['extensions', 'autopilot_config', 'lock_timeout_minutes', 'task_workspace']) {
    if ((text.match(new RegExp(`^${key}:`, 'gm')) || []).length > 1) fail(`AGENTS.md 重复字段：${key}`);
  }
  const inline = text.match(/^extensions:\s*\[([^\]\r\n]*)\]\s*$/m);
  const block = text.match(/^extensions:\s*\r?\n((?:[ \t]+-[^\r\n]*\r?\n?)+)/m);
  const unquote = s => s.trim().replace(/^(['"])(.*)\1$/, '$2');
  const list = inline ? inline[1].split(',').map(unquote) : block ? block[1].trim().split(/\r?\n/).map(s => unquote(s.replace(/^\s*-\s*/, ''))) : [];
  const worktreeDeclared = list.includes('worktree');
  const taskWorkspaceMatch = text.match(/^task_workspace:[ \t]*(single|worktree)[ \t]*$/m);
  if (/^task_workspace:/m.test(text) && !taskWorkspaceMatch) fail('AGENTS.md task_workspace 必须为 single 或 worktree');
  const taskWorkspace = taskWorkspaceMatch?.[1] ?? 'single';
  if (taskWorkspace === 'worktree' && !worktreeDeclared) fail('AGENTS.md task_workspace: worktree 需要 extensions 包含 worktree');
  return { enabled: list.includes('autopilot'), worktreeDeclared, worktree: worktreeDeclared && taskWorkspace === 'worktree', taskWorkspace,
    config: unquote(text.match(/^autopilot_config:[ \t]*(.+?)\s*$/m)?.[1] || ''),
    timeout: positive(Number(text.match(/^lock_timeout_minutes:[ \t]*(\d+)[ \t]*$/m)?.[1] || 120), 'lock_timeout_minutes') };
}
function config(raw, catalog = null) {
  keys(raw, ['version', 'slots', 'capabilities', 'tiers', 'models', 'model_config_file', 'launch', 'stage_markers', 'stage_cap_minutes', 'max_attempts', 'execution'], 'config');
  if (raw.version !== 1) fail('config.version 必须为 1');
  const capabilities = raw.capabilities ?? {};
  keys(capabilities, ['advance', 'switch_model', 'open_window', 'finish_task'], 'capabilities');
  const caps = {};
  for (const name of ['advance', 'switch_model', 'open_window', 'finish_task']) {
    const item = capabilities[name] ?? {};
    keys(item, ['enabled', ...(name === 'advance' ? ['max_stage'] : name === 'open_window' ? ['only_registered'] : [])], `capabilities.${name}`);
    caps[name] = { enabled: boolean(item.enabled, true, `${name}.enabled`) };
    if (name === 'advance') {
      caps[name].max_stage = item.max_stage ?? 'P4';
      if (!STAGES.slice(0, 5).includes(caps[name].max_stage)) fail('advance.max_stage 必须为 P0–P4');
    }
    if (name === 'open_window') {
      if (!boolean(item.only_registered, true, 'open_window.only_registered')) fail('open_window.only_registered 必须为 true；不得绕过登记');
      caps[name].only_registered = true;
    }
  }
  if (catalog && (raw.models !== undefined || raw.tiers !== undefined)) fail('model_config_file 与内联 models/tiers 不可同时配置；模型选择集中到独立文件');
  const models = object(catalog?.models ?? raw.models ?? {}, 'models');
  for (const [tier, route] of Object.entries(models)) launchPolicy.model(route, `models.${tier}`);
  const tiers = object(catalog?.tiers ?? raw.tiers ?? {}, 'tiers');
  for (const [stage, tier] of Object.entries(tiers)) {
    if (![...STAGES, 'conductor'].includes(stage) || typeof tier !== 'string' || !tier.trim()) fail(`tiers.${stage} 无效`);
    if (Object.keys(models).length && !Object.hasOwn(models, tier)) fail(`tiers.${stage} 指向不存在的档位：${tier}`);
  }
  const markers = object(raw.stage_markers ?? { P1: ['plan.md'], P4: ['acceptance.md'] }, 'stage_markers');
  for (const [stage, paths] of Object.entries(markers)) {
    if (!STAGES.includes(stage) || !Array.isArray(paths) || paths.some(p => typeof p !== 'string')) fail(`stage_markers.${stage} 无效`);
    paths.forEach(relativePath);
  }
  const execution = raw.execution ?? {};
  keys(execution, ['enabled', 'adapter', 'command', 'timeout_seconds', 'require_units', 'require_progress_manifest'], 'execution');
  const adapter = execution.adapter ?? 'session';
  if (!['session', 'command'].includes(adapter)) fail('execution.adapter 必须为 session 或 command');
  // 核心门禁：默认且显式禁止 Orca 路线；仅当用户单独启用附加项并设置开关时才放行。
  const orcaBridge = (execution.command?.args ?? []).some(arg => typeof arg === 'string' && /orca-bridge\.cjs|orca-controller\.cjs/i.test(arg));
  if (orcaBridge && process.env.AXNS_ORCA_BRIDGE_OPT_IN !== '1') fail('核心技能禁止 Orca 路线；如需启用请单独启用 axns-devflow-ext-orca-bridge 附加项并设置 AXNS_ORCA_BRIDGE_OPT_IN=1');
  let command = null;
  if (execution.command !== undefined) {
    keys(execution.command, ['file', 'args'], 'execution.command');
    command = execution.command;
    if (typeof command.file !== 'string' || !command.file.trim() || !Array.isArray(command.args) ||
        command.args.some(v => typeof v !== 'string')) fail('execution.command 需要 file 字符串及 args 字符串数组');
  }
  if (adapter === 'command' && !command) fail('command 适配器需要 execution.command');
  const requireUnits = boolean(execution.require_units, false, 'execution.require_units');
  return { execution: { enabled: boolean(execution.enabled, false, 'execution.enabled'), adapter, command,
    require_units: requireUnits,
    require_progress_manifest: boolean(execution.require_progress_manifest, false, 'execution.require_progress_manifest'),
    timeout_seconds: positive(execution.timeout_seconds ?? 30, 'execution.timeout_seconds') },
    slots: positive(raw.slots ?? 2, 'slots'), caps, models, tiers,
    launch: launchPolicy.config(raw.launch ?? {}, models, id, catalog?.scenarios), markers,
    ...(catalog ? { scenarios: catalog.scenarios, stage_scenarios: catalog.stage_scenarios, catalog_default: catalog.catalog_default,
      ...(catalog.dsh_children ? { dsh_children: catalog.dsh_children } : {}),
      model_catalog: { file: catalog.file, sha256: catalog.sha256, preset: catalog.preset } } : {}),
    stage_cap_minutes: positive(raw.stage_cap_minutes ?? 30, 'stage_cap_minutes'), max_attempts: positive(raw.max_attempts ?? 3, 'max_attempts') };
}
function timestamp(value, label, now) {
  const ms = typeof value === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms) || ms > now) fail(`${label} 必须为不晚于当前时间的 ISO 时间（含时区）`);
  return ms;
}
// Bind completion to staged, unstaged and untracked contents without requiring a commit.
// Runtime files are outside task worktrees, and explicitly excluded in single-task mode.
function worktreeState(root, primary) {
  const hash = createHash('sha256');
  for (const args of [
    ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--cached', 'HEAD', '--'],
    ['diff', '--no-ext-diff', '--no-textconv', '--binary', '--'],
  ]) hash.update(git(root, args, false, true)).update('\0');
  const names = git(root, ['ls-files', '--others', '--exclude-standard', '-z'], false, true).split('\0').filter(Boolean).sort();
  for (const name of names) {
    if (root === primary && name.startsWith('_plan/autopilot/')) continue;
    const file = path.resolve(root, name);
    if (path.relative(root, file).startsWith('..')) fail(`Git 路径越界：${name}`);
    // Source symlinks are fingerprinted by link target, never followed.
    hash.update(name).update('\0');
    const stat = fs.lstatSync(file);
    hash.update(String(stat.mode)).update('\0');
    hash.update(stat.isSymbolicLink() ? fs.readlinkSync(file) : fs.readFileSync(file)).update('\0');
  }
  return hash.digest('hex');
}
// Non-Git projects have no ignore contract: fingerprint every entry except runner state.
// Stream file bytes and never traverse source symlinks.
function directoryState(root) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(64 * 1024);
  function walk(dir, prefix) {
    for (const name of fs.readdirSync(dir).sort()) {
      const relative = prefix ? prefix + '/' + name : name;
      if (relative === '_plan/autopilot') continue;
      const file = path.join(dir, name), stat = fs.lstatSync(file);
      const type = stat.isSymbolicLink() ? 'link' : stat.isDirectory() ? 'directory' : stat.isFile() ? 'file' : null;
      if (!type) fail('非 Git 快照不支持特殊文件：' + relative);
      hash.update(JSON.stringify([relative, type, stat.mode])).update('\0');
      if (type === 'link') hash.update(JSON.stringify(fs.readlinkSync(file))).update('\0');
      else if (type === 'directory') walk(file, relative);
      else {
        hash.update(String(stat.size)).update('\0');
        const fd = fs.openSync(file, 'r');
        try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, count)); }
        finally { fs.closeSync(fd); }
        hash.update('\0');
      }
    }
  }
  walk(root, ''); return hash.digest('hex');
}
function projectState(root, primary, usesGit) {
  return usesGit ? worktreeState(root, primary) : directoryState(root);
}
function locate(project) {
  const requested = fs.realpathSync(project);
  const top = git(requested, ['rev-parse', '--show-toplevel'], true);
  let root = requested, common = null;
  if (top) {
    const listing = git(requested, ['worktree', 'list', '--porcelain', '-z']);
    const first = listing.split('\0').find(s => s.startsWith('worktree '));
    if (!first || listing.split('\0').includes('bare')) fail('需要非 bare 仓库');
    root = fs.realpathSync(first.slice(9));
    common = fs.realpathSync(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
  }
  return { root, common };
}
function context(project, lockToken = null) {
  const { root, common } = locate(project);
  const read = observer(); const settings = agents(read.text(safe(root, 'AGENTS.md')));
  if (!settings.enabled) return { root, enabled: false, read };
  if (settings.worktreeDeclared && !settings.worktree) {
    const activeWorktreeTasks = read.names(safe(root, '_plan/active')).filter(name => name.endsWith('.pointer'));
    // A default-policy change applies to new tasks only. Existing registered tasks keep
    // their recorded worktree until their lifecycle closes.
    if (activeWorktreeTasks.length) settings.worktree = true;
  }
  if (!settings.config) fail('AGENTS.md 必须显式指定 autopilot_config');
  const cfgPath = safe(root, settings.config), raw = read.json(cfgPath);
  let catalog = null;
  const projectSettings=read.json(safe(root,'.devflow/settings.json'));
  if(projectSettings!==null){
    if(projectSettings.version!==1||!Object.hasOwn(projectSettings,'model_association'))fail('项目模型关联配置无效');
    const association=projectSettings.model_association;
    if(association!==null&&(!association||!['single','worktree'].includes(association.workspace_mode)||typeof association.preset!=='string'))fail('项目模型关联配置无效');
  }
  const useCatalog=projectSettings?.model_association!==null;
  let modelFile = useCatalog ? raw?.model_config_file : undefined;
  // Project tables are defaults only when no explicit or legacy inline routes exist.
  if (useCatalog && modelFile === undefined && raw && raw.models === undefined && raw.tiers === undefined) {
    const candidates = ['_plan/model-routing.json', 'model-routing.json'].filter(name => {
      const file = safe(root, name);
      if (fs.existsSync(file) && fs.statSync(file).size > 128 * 1024) fail('模型配置文件超过128 KiB');
      return read.text(file) !== null;
    });
    if (candidates.length > 1) fail('发现两份模型表；请明确设置 model_config_file');
    modelFile = candidates[0];
  }
  if (modelFile !== undefined) {
    const name = modelFile;
    if (typeof name !== 'string' || !name.trim() || name.length > 4096 || /[\r\n\0]/.test(name)) fail('model_config_file 需要明确文件路径');
    const file = path.isAbsolute(name) ? path.normalize(name) : safe(root, name);
    const loader = require('./model-config.cjs');
    if (fs.existsSync(file) && fs.statSync(file).size > loader.MAX_BYTES) fail('模型配置文件超过128 KiB');
    const source = read.text(file);
    const doc = loader.parse(source);
    catalog = { ...loader.compile(doc), file, sha256: createHash('sha256').update(source).digest('hex') };
  }
  const cfg = config(raw, catalog);
  const acceptancePath = safe(root, humanAcceptance.CONFIG);
  const acceptancePolicy = humanAcceptance.parse(read.text(acceptancePath));
  const runtime = safe(root, '_plan/autopilot');
  const lock = common ? path.join(common, 'axns-devflow.lock') : safe(root, '_plan/autopilot/.lock');
  function unlocked() {
    if (!fs.existsSync(lock)) {
      if (lockToken) fail('协调锁丢失');
      return;
    }
    if (lockToken) {
      const owner = JSON.parse(fs.readFileSync(path.join(lock, 'owner.json'), 'utf8'));
      if (owner.token === lockToken) return;
    }
    transient('AXNS_COORDINATION_BUSY', '协调锁被占用：' + lock + '；保留现场，稍后重新判定');
  }
  unlocked();
  if (settings.worktreeDeclared && !settings.worktree) {
    const active = read.names(safe(root, '_plan/active')).filter(name => name.endsWith('.pointer'));
    if (active.length) fail('AGENTS.md task_workspace: single 与现存 worktree 活动任务冲突；将 task_workspace 临时设为 worktree 后再接续或结案');
  }
  if (settings.worktree && !common) fail('worktree 模式需要 Git 仓库');
  if (settings.worktree && read.text(safe(root, '_plan/.active_plan'))?.trim()) fail('存在非空单任务指针，请先完成或迁移');
  const recordList = archived => {
    const rel = `_plan/${archived ? 'archive' : 'active'}`;
    return read.names(safe(root, rel)).filter(n => n.endsWith('.pointer')).map(n => {
      const taskId = id(n.slice(0, -8)); const data = read.json(safe(root, `${rel}/${n}`));
      if (!data || data.task_id !== taskId) fail(`指针身份不符：${n}`);
      if (!['claimed', 'blocked', 'escalated', 'finishing', 'completed'].includes(data.status) ||
          typeof data.holds_claims !== 'boolean' || !Array.isArray(data.depends_on)) fail(`指针字段无效：${n}`);
      data.depends_on.forEach(id); return data;
    });
  };
  const archived = settings.worktree ? recordList(true) : [];
  let tasks;
  if (settings.worktree) tasks = recordList(false);
  else {
    const active = read.text(safe(root, '_plan/.active_plan'))?.trim();
    tasks = active ? [{ task_id: id(active), status: 'claimed', holds_claims: true, depends_on: [], worktree: root }] : [];
  }
  const now = Date.now();
  const detailed = tasks.map(task => {
    const taskId = task.task_id;
    let taskRoot = root;
    const cleanup = archived.find(a => a.task_id === taskId && ['finishing', 'completed'].includes(a.status) && a.cleanup && a.accepted_head);
    if (cleanup) {
      if (cleanup.worktree !== task.worktree || cleanup.branch !== task.branch || cleanup.created_at !== task.created_at) fail('收尾归档身份不一致');
      return { task, taskRoot: root, head: cleanup.accepted_head, cleanup_resume: true, cleanup,
        stage: read.json(safe(root, '_plan/autopilot/' + taskId + '/stage.json')),
        window: read.json(safe(root, '_plan/autopilot/' + taskId + '/window.json')), deps: [], marker_hits: [] };
    }
    if (settings.worktree) {
      const expected = safe(root, `.worktrees/${taskId}`);
      if (task.worktree !== expected || task.branch !== `task/${taskId}`) fail(`任务路径或分支身份不符：${taskId}`);
      taskRoot = fs.realpathSync(expected);
      const metadata = read.json(safe(taskRoot, `_plan/process/${taskId}/parallel.json`));
      if (JSON.stringify(metadata) !== JSON.stringify(task)) fail(`指针与 parallel.json 不一致：${taskId}`);
      if (git(taskRoot, ['branch', '--show-current']) !== task.branch) fail(`当前分支不符：${taskId}`);
    }
    const head = common ? git(taskRoot, ['rev-parse', 'HEAD']) : null;
    const worktreeSnapshot = projectState(taskRoot, root, !!common);
    const stage = read.json(safe(root, `_plan/autopilot/${taskId}/stage.json`));
    if (stage) {
      if (stage.task_id !== taskId || !STAGES.includes(stage.stage) || !STATES.includes(stage.state) ||
          typeof stage.owner !== 'string' || !stage.owner.trim()) fail(`stage.json 身份、阶段、state 或 owner 无效：${taskId}`);
      timestamp(stage.updated_at, `${taskId}.updated_at`, now);
      if (stage.next_unit !== undefined) {
        require('./units.cjs').validate(stage.next_unit);
        if (!STAGES.slice(0, 5).includes(stage.next_unit_stage)) fail('next_unit_stage 无效');
      }
      if (stage.attempts !== undefined && (!Number.isSafeInteger(stage.attempts) || stage.attempts < 0)) fail(`stage.attempts 无效：${taskId}`);
    }
    const window = read.json(safe(root, `_plan/autopilot/${taskId}/window.json`));
    if (window) {
      if (window.task_id !== taskId || typeof window.owner !== 'string' || !window.owner.trim() ||
          typeof window.dispatch_id !== 'string' || !window.dispatch_id.trim() || !STAGES.includes(window.stage)) fail(`window.json 无效：${taskId}`);
      timestamp(window.opened_at, `${taskId}.opened_at`, now);
      timestamp(window.heartbeat_at, `${taskId}.heartbeat_at`, now);
      if (window.request?.work_unit) {
        const units = require('./units.cjs'); units.validate(window.request.work_unit);
        if (window.acknowledged_at) {
          timestamp(window.acknowledged_at, `${taskId}.acknowledged_at`, now);
          if (typeof window.session_id !== 'string' || !window.session_id.trim()) fail('接管记录缺少 session_id');
        }
        units.integer(window.steps ?? 0, 'window.steps');
        if (window.remaining_tokens != null) units.integer(window.remaining_tokens, 'window.remaining_tokens');
        if (window.rotation_reasons !== undefined && (!Array.isArray(window.rotation_reasons) ||
            window.rotation_reasons.some(v => !['step_budget', 'time_budget', 'context_reserve'].includes(v)))) fail('window.rotation_reasons 无效');
      }
    }
    const markerHits = [];
    for (const [name, files] of Object.entries(cfg.markers)) {
      if (files.some(file => { const target = safe(taskRoot, `_plan/process/${taskId}/${file}`); return fs.existsSync(target); })) markerHits.push(name);
    }
    const deps = task.depends_on.filter(dep => !archived.some(x => x.task_id === dep && x.status === 'completed'));
    const waiting = task.waiting_since ? timestamp(task.waiting_since, `${taskId}.waiting_since`, now) : null;
    return { task, taskRoot, head, worktreeSnapshot, stage, window, marker_hits: markerHits, deps,
      wait_exceeded: waiting !== null && now - waiting > settings.timeout * 60000 };
  });
  return { root, common, enabled: true, settings, cfg, cfgPath, catalog, acceptancePath, acceptancePolicy, runtime, detailed, now, read, unlocked };
}
function decide(d, ctx, busy) {
  const { task, stage, window } = d; const { cfg } = ctx;
  const base = { task_id: task.task_id, task_root: d.taskRoot, stage: stage?.stage ?? null, stage_state: stage?.state ?? null,
    stage_source: stage ? 'declared' : 'missing',
    human_acceptance: humanAcceptance.status(ctx.acceptancePolicy, stage?.human_acceptance, d.head) };
  const hold = (reason, attention = false, extra = {}) => {
    const human = attention && ['needs_human_decision', 'awaiting_human_acceptance', 'p0_confirmation_pending'].includes(reason);
    return { ...base, action: 'hold', reason, needs_human: human, recovery_required: attention && !human, blocks_batch: false, ...extra };
  };
  let recombine = false;
  if (d.cleanup_resume && !window && task.status === 'claimed') {
    if (!cfg.caps.finish_task.enabled) return hold('finish_disabled');
    return { ...base, action: 'finish', reason: 'cleanup_resume', needs_human: false, accepted_head: d.head };
  }
  if (task.status === 'escalated') return hold('needs_human_decision', true);
  if (d.wait_exceeded) return hold('wait_timeout', true);
  if (window) {
    const age = (ctx.now - Date.parse(window.heartbeat_at)) / 60000;
    const budget = window.request?.work_unit ? require('./units.cjs').progress(window, ctx.now) : null;
    return hold(age >= cfg.stage_cap_minutes ? 'window_stalled' : budget?.rotation_required ? 'window_rotation_due' : 'window_active',
      age >= cfg.stage_cap_minutes || !!budget?.rotation_required, budget ? { budget, takeover_confirmed: !!window.acknowledged_at } : {});
  }
  const health = require('./progress.cjs').health(ctx, d);
  if (health.required && health.status !== 'available') return hold(health.reason, true, { unit_gate: true });
  if (task.status === 'blocked') return hold('blocked_by_claim');
  if (task.status === 'completed') return hold('already_completed');
  if (task.status !== 'claimed' || !task.holds_claims) return hold('claims_missing', true);
  if (d.deps.length) return hold('dependency_pending', false, { depends_on: d.deps });
  if (!stage) return hold('stage_missing', true, { marker_hits: d.marker_hits });
  if (stage.stage === 'P5') return hold('needs_human_decision', true);
  if ((stage.attempts ?? 0) >= cfg.max_attempts) return hold('attempt_limit', true);
  if (stage.state === 'failed') return hold('stage_failed', true);
  if (stage.state === 'running') return hold('window_state_missing', true);
  if (stage.state === 'ready' && stage.next_unit && stage.last_dispatch_id) {
    if (!/^[a-f0-9]{64}$/.test(stage.last_dispatch_id)) fail('交接 dispatch_id 无效');
    const receipt = ctx.read.json(safe(ctx.root, `_plan/autopilot/${task.task_id}/receipts/${stage.last_dispatch_id}.json`));
    if (!receipt || receipt.task_id !== task.task_id || receipt.dispatch_id !== stage.last_dispatch_id ||
        receipt.owner !== stage.owner || !['yield', 'complete'].includes(receipt.outcome)) return hold('handoff_receipt_invalid', true);
    if (receipt.head !== d.head) return hold('handoff_head_changed', true);
    if (receipt.worktree_snapshot !== d.worktreeSnapshot &&
        !(stage.rebase_dispatch_id === stage.last_dispatch_id && stage.rebase_from_snapshot === receipt.worktree_snapshot &&
          stage.rebase_to_snapshot === d.worktreeSnapshot && stage.rebase_reason && stage.rebase_evidence &&
          stage.rebase_by && stage.rebase_at)) return hold('handoff_worktree_changed', true);
    if (!receipt.evidence || !ctx.read.text(safe(d.taskRoot, `_plan/process/${task.task_id}/${relativePath(receipt.evidence)}`))?.trim())
      return hold('handoff_evidence_missing', true);
  }
  if (stage.state === 'completed') {
    if (stage.stage !== 'P0' && (!stage.evidence || typeof stage.evidence !== 'string' ||
        !ctx.read.text(safe(d.taskRoot, `_plan/process/${task.task_id}/${stage.evidence}`))?.trim())) return hold('stage_evidence_missing', true);
    if (d.head && stage.completed_head !== d.head) return hold('stage_head_changed', true);
    if (stage.completed_worktree !== d.worktreeSnapshot) return hold('stage_worktree_changed', true);
  }
  if (stage.stage === 'P4' && stage.state === 'completed') {
    if (!cfg.caps.finish_task.enabled) return hold('finish_disabled');
    if (!ctx.settings.worktree) return hold('finish_requires_worktree');
    const acceptance = stage.acceptance;
    if (!acceptance || acceptance.result !== 'passed' || acceptance.accepted_head !== d.head ||
        !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(acceptance.accepted_head)) return hold('technical_acceptance_invalid', true);
    if (ctx.acceptancePolicy.blocking && base.human_acceptance !== 'passed')
      return hold('awaiting_human_acceptance', true, { blocks_batch: false });
    const file = `_plan/process/${task.task_id}/acceptance.md`;
    const text = ctx.read.text(safe(d.taskRoot, file));
    const committed = git(d.taskRoot, ['show', `${d.head}:${file}`], true);
    if (!text?.trim() || committed === null || committed !== text.trimEnd()) return hold('acceptance_not_committed', true);
    if (git(d.taskRoot, ['status', '--porcelain', '--untracked-files=all', '--ignored=matching'])) return hold('worktree_dirty', true);
    if (!task.integration_branch) return hold('integration_missing', true);
    const integrationRef = 'refs/heads/' + task.integration_branch;
    if (git(ctx.root, ['merge-base', '--is-ancestor', d.head, integrationRef], true) === null &&
        git(ctx.root, ['merge-base', '--is-ancestor', integrationRef, d.head], true) === null) recombine = true;
    if (!recombine) return { ...base, action: 'finish', reason: 'acceptance_recorded', needs_human: false, accepted_head: d.head,
      ...(base.human_acceptance === 'passed' ? { human_accepted_by: stage.human_acceptance.accepted_by } : {}) };
  }
  const next = recombine ? 'P4' : stage.state === 'ready' ? stage.stage : STAGES[STAGES.indexOf(stage.stage) + 1];
  if (stage.stage === 'P0' && stage.state === 'completed' && stage.user_confirmed !== true) return hold('p0_confirmation_pending', true);
  if (!next || next === 'P5') return hold('no_next_stage');
  if (STAGES.indexOf(next) > STAGES.indexOf(cfg.caps.advance.max_stage)) return hold('stage_cap');
  if (!cfg.caps.advance.enabled) return hold('advance_disabled');
  if (!cfg.caps.open_window.enabled) return hold('open_window_disabled');
  if (busy >= (ctx.settings.worktree ? cfg.slots : 1)) return hold('slots_full');
  if (cfg.execution.require_units && (!stage.next_unit || stage.next_unit_stage !== next))
    return hold('work_unit_required', true, { next_stage: next });
  const selected = launchPolicy.resolve(cfg, task.task_id, next, stage.next_unit_stage === next ? stage.next_unit?.spec : null);
  return { ...base, action: 'advance', reason: recombine ? 'integration_advanced' : stage.state === 'ready' ? 'stage_ready' : 'next_stage', needs_human: false,
    next_stage: next, ...selected };
}
function verify(ctx) {
  ctx.read.verify();
  if (!ctx.enabled) return;
  ctx.unlocked();
  for (const d of ctx.detailed) if (!d.cleanup_resume && ((d.head && git(d.taskRoot, ['rev-parse', 'HEAD']) !== d.head) ||
      projectState(d.taskRoot, ctx.root, !!ctx.common) !== d.worktreeSnapshot)) transient('AXNS_OBSERVATION_CHANGED', '读取期间 HEAD 或工作区内容改变，请重新判定');
}
function evaluate(ctx, command = 'decide') {
  if (!ctx.enabled) return { code: 0, result: { enabled: false, primary_root: ctx.root, decisions: [], reason: 'autopilot_disabled' } };
  if (command === 'status') return { code: 0, result: {
    enabled: true, primary_root: ctx.root, config: ctx.cfgPath, runtime_root: ctx.runtime,
    worktree_ext: ctx.settings.worktree, slots: ctx.settings.worktree ? ctx.cfg.slots : 1, capabilities: ctx.cfg.caps, acceptance_config: ctx.acceptancePath, human_acceptance: ctx.acceptancePolicy,
    execution: ctx.cfg.execution,
    tasks: ctx.detailed.map(d => ({ task_id: d.task.task_id, task_root: d.taskRoot, status: d.task.status, held: d.task.holds_claims,
      head: d.head, worktree_snapshot: d.worktreeSnapshot, stage: d.stage, window: d.window, marker_hits: d.marker_hits,
      human_acceptance: humanAcceptance.status(ctx.acceptancePolicy, d.stage?.human_acceptance, d.head),
      depends_on: d.deps, wait_exceeded: d.wait_exceeded })) } };
  let busy = ctx.detailed.filter(d => d.window).length;
  const decisions = [...ctx.detailed].sort((a, b) => a.task.task_id < b.task.task_id ? -1 : 1).map(d => {
    let decided = decide(d, ctx, busy);
    const progressLib = require('./progress.cjs');
    // Check the selected unit before budgeting slots or minting a dispatch ID.
    if (!d.cleanup_resume && decided.action !== 'hold') {
      const unit = d.stage?.next_unit_stage === decided.next_stage ? d.stage?.next_unit?.spec.id : null;
      const reason = progressLib.gate(ctx, d, unit, decided.action);
      if (reason) {
        const { task_id, task_root, stage, stage_state, stage_source, human_acceptance, next_stage } = decided;
        decided = { task_id, task_root, stage, stage_state, stage_source, human_acceptance, next_stage,
          action: 'hold', reason, needs_human: false, blocks_batch: false, recovery_required: true, unit_gate: true };
      }
    }
    const composed = progressLib.compose(ctx, d, decided);
    const value = { ...decided, dispatch_allowed: decided.action !== 'hold' && (d.cleanup_resume || composed.dispatch_allowed) === true,
      progress: { health: composed.health.status, health_required: composed.health.required,
        progress_text: composed.delivery.progress_text, progress_percent: composed.delivery.progress_percent,
        status_counts: composed.delivery.counts, updated_at: composed.delivery.updated_at,
        next_action: composed.next_action,
        blockers: composed.blockers.map(b => ({ code: b.code, text: b.text, recovery: b.recovery })),
        last_success_step: composed.last_success_step, source_version: composed.source_version },
      ...(composed.snapshot_guidance ? { snapshot_guidance: composed.snapshot_guidance } : {}),
      ...(composed.health.recovery_draft ? { recovery_draft: composed.health.recovery_draft } : {}) };
    if (value.action === 'advance') busy++;
    if (value.action !== 'hold') value.dispatch_id = createHash('sha256').update(JSON.stringify({ task: d.task, head: d.head,
      worktree_snapshot: d.worktreeSnapshot, stage: d.stage, action: value.action, next_stage: value.next_stage, acceptance_policy: ctx.acceptancePolicy, cfg: ctx.cfg })).digest('hex');
    return value;
  });
  const human = decisions.filter(v => v.needs_human).length;
  const blockingHuman = decisions.filter(v => v.needs_human && v.blocks_batch !== false).length;
  const actions = decisions.filter(v => v.action !== 'hold').length;
  const attention = decisions.some(v => v.recovery_required || v.needs_human && v.reason !== 'awaiting_human_acceptance');
  return { code: !actions && attention ? 2 : 0, result: { enabled: true, human_acceptance: ctx.acceptancePolicy, slots: ctx.settings.worktree ? ctx.cfg.slots : 1,
    action_count: decisions.filter(v => v.action !== 'hold').length, needs_human_count: human, recovery_count: decisions.filter(v => v.recovery_required).length, blocking_human_count: blockingHuman, decisions } };
}
module.exports = { STAGES, fail, transient, object, keys, id, safe, relativePath, git, observer, locate, context, verify, evaluate, worktreeState, projectState, agents, config };
