'use strict';
// 交接只核对原始记录。绝不调用运行器 context、项目命令或获取执行权。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual: equal } = require('node:util');
const { absolute, relative, read, inspectProject, checkPublic, DeploymentError } = require('./deployment.cjs');
const { verifyProject } = require('./verify-project.cjs');
const { deliveryEvidence } = require('./delivery-evidence.cjs');
const skills = ['../../skills', '../../../skills'].map(dir => path.resolve(__dirname, dir))
  .find(dir => fs.existsSync(path.join(dir, 'axns-devflow/scripts/init-workflow.cjs')));
const lib = path.join(skills, 'axns-devflow-ext-autopilot/scripts/lib');
const core = require(path.join(lib, 'core.cjs'));
const units = require(path.join(lib, 'units.cjs'));
const catalog = require(path.join(lib, 'model-config.cjs'));
const policy = require(path.join(lib, 'launch-policy.cjs'));
const { safeParents } = require(path.join(skills, 'axns-devflow/scripts/lib/portable-environment.cjs'));
const ids = ['registration', 'authority', 'stage', 'evidence', 'version', 'config', 'route', 'stability'];
const configFiles = new Set(['AGENTS.md', '_plan/autopilot.json', '_plan/model-routing.json', 'model-routing.json',
  '.devflow/settings.json', '.devflow/environment.json', '_plan/prompts/project.md', '_plan/flow.md']);
const hash = value => createHash('sha256').update(value).digest('hex');
const digest = (...fields) => hash(JSON.stringify(fields));
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const commit = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value) && !/^0+$/.test(value);
const text = value => typeof value === 'string' && !!value.trim();
function ensure(ok) { if (!ok) throw Error('交接记录无法核实'); }
function time(value) {
  const ms = Date.parse(value);
  ensure(ms <= Date.now() && new Date(ms).toISOString() === value);
  return ms;
}

// 只读白名单文件；证据、窗口和锁仅查元数据。复读时也要能发现原先不存在的窗口。
function observe(root) {
  const checks = [];
  function watch(load) {
    const before = load();
    checks.push(() => ensure(equal(before, load())));
    return before;
  }
  function get(name, limit = 256 * 1024) {
    return watch(() => read(path.join(root, name), limit));
  }
  function json(name) {
    const raw = get(name);
    return raw === null ? null : core.object(JSON.parse(raw.replace(/^\uFEFF/, '')), '记录');
  }
  function meta(name, directory = false) {
    const file = path.join(root, name);
    return watch(() => {
      safeParents(file);
      const st = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!st) return null;
      ensure(directory ? st.isDirectory() : st.isFile() && st.nlink === 1);
      return { dev: st.dev, ino: st.ino, birth: st.birthtimeMs, size: st.size, modified: st.mtimeMs, changed: st.ctimeMs };
    });
  }
  function receipts(dir) {
    return watch(() => {
      const file = path.join(root, dir);
      safeParents(path.join(file, 'entry'));
      const handle = fs.opendirSync(file), names = [];
      try {
        for (let e; (e = handle.readSync());) {
          ensure(names.length < 128 && e.isFile() && /^[a-f0-9]{64}\.json$/.test(e.name));
          names.push(e.name.slice(0, 64));
        }
      } finally { handle.closeSync(); }
      return names.sort();
    });
  }
  return { get, json, meta, receipts, verify: () => checks.forEach(check => check()) };
}

// 不跟随外部 gitdir、符号引用或配置指定的任意路径。只支持本地分支和直接提交。
function currentHead(files, root, taskId, worktree) {
  ensure(files.meta('.git', true));
  let name = '.git/HEAD';
  if (worktree) {
    const link = `.worktrees/${taskId}/.git`;
    const target = files.get(link, 4096)?.trim().match(/^gitdir: (.+)$/)?.[1];
    ensure(target && !/^[\\/]{2}/.test(target));
    const admin = path.resolve(root, path.dirname(link), target);
    const leaf = relative(path.basename(admin));
    ensure(/^[a-zA-Z0-9_-]+$/.test(leaf) && admin === path.join(root, '.git/worktrees', leaf));
    const base = `.git/worktrees/${leaf}`;
    const back = files.get(`${base}/gitdir`, 4096)?.trim();
    ensure(back && path.resolve(admin, back) === path.join(root, link) && files.get(`${base}/commondir`, 32)?.trim() === '../..');
    name = `${base}/HEAD`;
  }
  ensure(!files.meta(`${name}.lock`) && !files.meta(path.posix.join(path.posix.dirname(name), 'index.lock')));
  const head = files.get(name, 1024)?.trim();
  if (!worktree && commit(head)) return head;
  ensure(head?.startsWith('ref: refs/heads/'));
  const ref = relative(head.slice(5));
  ensure(/^[a-zA-Z0-9_./-]+$/.test(ref) && !ref.includes('..') && ref.split('/').every(p => !p.startsWith('.') && !/\.lock$/i.test(p)));
  ensure((!worktree || ref === `refs/heads/task/${taskId}`) && !files.meta(`.git/${ref}.lock`) && !files.meta('.git/packed-refs.lock'));
  const loose = files.get(`.git/${ref}`, 128);
  if (loose !== null) { ensure(commit(loose.trim())); return loose.trim(); }
  const packed = files.get('.git/packed-refs', 2 * 1024 * 1024)?.split(/\r?\n/).filter(line => line.endsWith(' ' + ref));
  ensure(packed?.length === 1);
  const id = packed[0].split(' ')[0];
  ensure(commit(id) && packed[0] === id + ' ' + ref);
  return id;
}

// 已完成阶段复用交付核验；同阶段让渡尚未完成，须另核对预留、让渡和下一短单。
function yielded(files, dir, records, receipt, stage) {
  // 让渡回执是历史事实。prepare 可以合法改选下一短单，不能强行恢复旧暂停项。
  const previous=units.validate(receipt.next_unit);
  const next=units.validate(stage.next_unit);
  ensure(stage.next_unit_stage === stage.stage);
  if (!equal(previous,next)) {
    // 特意重选的短单仍需核对磁盘原件和摘要，不能只看修改时间。
    const saved=files.json(`${records}/${relative(next.file)}`);
    units.validate({...next,spec:saved});
  }
  const events = new Map();
  for (const name of [`${dir}/events.jsonl`, `${records}/autopilot-events.jsonl`]) {
    const rows = (files.get(name) ?? '').split(/\r?\n/).filter(Boolean);
    ensure(rows.length <= 1000);
    for (const row of rows) {
      const event = JSON.parse(row);
      if (!['reserved', 'yield', 'complete', 'fail', 'interrupted'].includes(event.action)) continue;
      ensure(hex(event.dispatch_id) && (!Object.hasOwn(event, 'task_id') || event.task_id === stage.task_id));
      const pair = events.get(event.dispatch_id) ?? {};
      const key = event.action === 'reserved' ? 'start' : 'end';
      ensure(!pair[key]);
      pair[key] = event;
      events.set(event.dispatch_id, pair);
    }
  }
  ensure(equal([...events.keys()].sort(), files.receipts(`${dir}/receipts`)));
  const chain = [];
  for (const [dispatch, { start, end }] of events) {
    const r = dispatch === receipt.dispatch_id ? receipt : files.json(`${dir}/receipts/${dispatch}.json`);
    ensure(start && end && r?.task_id === stage.task_id && r.dispatch_id === dispatch && text(r.owner) &&
      r.owner === start.owner && r.owner === end.owner && start.stage === r.stage && core.STAGES.includes(r.stage) &&
      ['command', 'session'].includes(start.adapter) && (end.action === 'interrupted' || end.stage === r.stage) &&
      r.outcome === (end.action === 'interrupted' ? 'interrupt' : end.action) && r.evidence === end.evidence);
    const from = time(start.at), until = time(r.at);
    ensure(from <= time(end.at) && time(end.at) <= until);
    if (r.outcome === 'yield') ensure(end.next_unit === units.validate(r.next_unit).file);
    chain.push({ from, until, dispatch });
  }
  chain.sort((a, b) => a.from - b.from || a.until - b.until);
  ensure(chain.at(-1)?.dispatch === receipt.dispatch_id && chain.every((item, i) => !i || chain[i - 1].until <= item.from));
}

function routeDigest(cfg, r) {
  const launch = r.launch_snapshot, actual = policy.model(r.effective_route), proof = r.route_evidence;
  const declared = policy.model(launch.route);
  ensure(actual.executor && r.route_status === 'route_verified' && proof?.source === 'platform_session_header' &&
    proof.verified === true && ['executor', 'provider', 'model', 'reasoning'].every(k => (actual[k] ?? null) === (proof[k] ?? null)) &&
    policy.routeMatches(declared, actual));
  // 不用下一短单的配置反推上次派发；短单只有明确留存的场景才能重新解析。
  const unit = r.route_source === 'unit' ? { launch: { scenario: launch.scenario } } : null;
  const expected = policy.resolve(cfg, r.task_id, r.stage, unit);
  ensure(expected.model && expected.route_source === r.route_source && expected.scenario === launch.scenario &&
    equal(expected.model, declared));
  return digest('route', r.route_source, launch.scenario, actual.executor, actual.provider, actual.model, actual.reasoning);
}

function run(input) {
  let root, taskId;
  try {
    ensure(input?.action === 'handoffCheck' && Object.keys(input).every(k => ['action', 'project', 'taskId'].includes(k)));
    taskId = core.id(input.taskId);
    checkPublic(taskId);
    ensure(!input.project.split(/[\\/]/).includes('..'));
    root = fs.realpathSync(absolute(input.project, true));
  } catch { throw new DeploymentError('交接预检需要本地主目录和已登记的工单编号。'); }
  const files = observe(root), dir = `_plan/autopilot/${taskId}`;
  const summary = { schema: 'devflow.handoff.v1', checkedAt: new Date().toISOString(), task: digest('task', taskId),
    location: digest('location', root), config: null, head: null, snapshot: null, receipt: null, route: null, nextUnit:null,
    stage: 'unknown', state: 'unknown', mode: 'unknown', blocks: [] };
  const levels = {};
  // 每组独立降级，绝不把用户数据或异常原文带回界面。未观察到的项一律阻断。
  function check(id, fn) {
    try { levels[id] = fn() || 'ok'; } catch { levels[id] = 'block'; }
  }
  let records, stage, receipt, verification, cfg;
  // 不能因为回执已存在而忽略半写窗口，更不能为读取状态而打开其中的提示词。
  const inactive = () => !files.meta(`${dir}/window.json`) && !files.meta('_plan/autopilot/.lock') && !files.meta('.git/axns-devflow.lock');
  check('registration', () => {
    const state = core.agents(files.get('AGENTS.md'));
    summary.mode = state.taskWorkspace;
    const active = files.get('_plan/.active_plan', 1024)?.trim();
    const pointer = files.json(`_plan/active/${taskId}.pointer`);
    ensure(!files.meta(`_plan/archive/${taskId}.pointer`));
    const prefix = state.worktree ? `.worktrees/${taskId}/` : '';
    records = `${prefix}_plan/process/${taskId}`;
    const loc = files.meta(prefix, true);
    ensure(loc);
    summary.location = digest('location', root, prefix, loc.dev, loc.ino, loc.birth);
    if (state.worktree) {
      ensure(!active && pointer?.task_id === taskId && pointer.branch === `task/${taskId}` &&
        pointer.worktree === path.join(root, '.worktrees', taskId) && pointer.status === 'claimed' &&
        pointer.holds_claims === true && equal(pointer.depends_on, []) && equal(pointer, files.json(`${records}/parallel.json`)));
    } else ensure(!pointer && active === taskId);
    ensure(files.meta(records, true));
  });
  check('stage', () => {
    const s = files.json(`${dir}/stage.json`);
    ensure(s?.task_id === taskId && core.STAGES.includes(s.stage) && text(s.owner) &&
      ['ready', 'running', 'completed', 'failed'].includes(s.state));
    const updated = time(s.updated_at);
    summary.stage = s.stage; summary.state = s.state;
    stage = s;
    ensure(s.attempts === undefined || (Number.isSafeInteger(s.attempts) && s.attempts >= 0));
    ensure(['ready', 'completed'].includes(s.state) && s.stage !== 'P5' && !s.rebase_at &&
      Date.now() - updated <= 24 * 60 * 60 * 1000 && (s.stage !== 'P0' || s.state !== 'completed' || s.user_confirmed === true));
  });
  check('evidence', () => {
    ensure(levels.registration === 'ok' && hex(stage?.last_dispatch_id));
    const r = files.json(`${dir}/receipts/${stage.last_dispatch_id}.json`);
    ensure(r?.task_id === taskId && r.stage === stage.stage && r.owner === stage.owner && r.at === stage.updated_at &&
      r.dispatch_id === stage.last_dispatch_id && text(r.session_id) && r.session_id === stage.last_session_id &&
      r.evidence === stage.evidence && hex(r.worktree_snapshot) && (r.head === null || commit(r.head)) &&
      (stage.state === 'completed' ? r.outcome === 'complete' && r.head === stage.completed_head &&
        r.worktree_snapshot === stage.completed_worktree : stage.state === 'ready' && r.outcome === 'yield'));
    receipt = r;
    summary.snapshot = digest('snapshot', r.worktree_snapshot);
    summary.receipt = digest('receipt', r.dispatch_id, r.at, r.outcome, r.head, r.worktree_snapshot, r.next_unit?.sha256);
    function proof(name) {
      const info = files.meta(`${records}/${relative(name)}`);
      ensure(info?.size > 0 && Math.floor(info.modified) <= time(r.at));
    }
    proof(r.evidence);
    if (stage.next_unit) {
      const next=units.validate(stage.next_unit);
      units.validate({...next,spec:files.json(`${records}/${relative(next.file)}`)});
      summary.nextUnit = digest('next-unit', next.file, next.sha256);
      if (r.outcome!=='yield' || equal(r.next_unit,next)) proof(next.file);
    }
    if (r.outcome==='yield') proof(units.validate(r.next_unit).file);
    if (r.outcome === 'yield') yielded(files, dir, records, r, stage);
    else {
      // 交付核验只在已确认是标准配置入口后运行，防止自定义路径诱导读取无关文件。
      ensure(inactive() && standardModel(files));
      const facts = deliveryEvidence({ project: root, taskId });
      ensure(facts.taskId === taskId && facts.status === '阶段已完成' && facts.elapsedMinutes !== null);
    }
  });
  check('version', () => {
    ensure(summary.mode !== 'unknown');
    const current = currentHead(files, root, taskId, summary.mode === 'worktree');
    summary.head = digest('head', current);
    ensure(current === receipt?.head);
    return 'warn'; // 只核对提交与记录的快照，绝不声称未提交改动相同。
  });
  check('config', () => {
    ensure(standardModel(files));
    const { local, model, doc, config, state } = inspectProject(name => {
      ensure(configFiles.has(name));
      return files.get(name);
    });
    const sha = hash(files.get(model));
    summary.config = digest('config', model, sha, state.taskWorkspace, state.branch, files.get('_plan/autopilot.json'),
      files.get('.devflow/settings.json'), files.get('.devflow/environment.json'), files.get('_plan/prompts/acceptance.json'));
    cfg = core.config(config, catalog.compile(doc));
    ensure(inactive() && standardModel(files));
    verification = verifyProject({ project: root, taskId });
    const assoc = local.model_association, launch = receipt?.launch_snapshot;
    ensure(verification.state === 'loaded' && verification.task?.id === taskId && verification.task.stage === stage?.stage &&
      verification.task.status === stage.state && verification.configHash === sha && launch?.config_sha256 === sha &&
      launch.preset === verification.preset && (!assoc || (assoc.preset === launch.preset && assoc.workspace_mode === summary.mode)));
  });
  check('route', () => {
    ensure(levels.config === 'ok' && (receipt.outcome === 'yield' || verification.task.effective));
    summary.route = routeDigest(cfg, receipt);
  });
  check('authority', () => {
    ensure(inactive());
    const pause = files.json(`${dir}/progress-pause.json`), policy = files.json(`${dir}/progress-policy.json`);
    ensure((!pause || (pause.task_id === taskId && Array.isArray(pause.items) && pause.items.length<=128)) && !files.meta(`${dir}/loop-guard.json`));
    const paused=new Set((pause?.items ?? []).map(item=>{ensure(text(item?.item_id));return item.item_id;}));
    ensure(!policy || (policy.task_id === taskId && typeof policy.required === 'boolean'));
    ensure(levels.registration === 'ok' && levels.evidence === 'ok' && levels.stage === 'ok' && cfg &&
      (stage.attempts ?? 0) < cfg.max_attempts && verification?.task?.id === taskId);
    // 清单只核对身份与关联项，不遍历或打开清单指向的输入文件。
    const manifest = files.json(`${records}/execution-plan.json`);
    const changedNext=receipt.outcome==='yield' && !equal(receipt.next_unit,stage.next_unit);
    if (policy?.required || cfg.execution.require_progress_manifest || changedNext || paused.size) ensure(manifest);
    if (manifest) {
      ensure(manifest.version === 1 && manifest.task_id === taskId && Array.isArray(manifest.units) &&
        manifest.units.length > 0 && manifest.units.length <= 128);
      const items = new Map();
      for (const item of manifest.units) {
        ensure(text(item.id) && !items.has(item.id));
        items.set(item.id, relative(item.file));
      }
      ensure(items.has(receipt.unit_id));
      if (stage.next_unit) ensure(items.get(stage.next_unit.spec.id) === stage.next_unit.file);
    }
    if(paused.size) {
      // 只允许排除与当前选中项无关的暂停；最终领取仍由运行器判断全部门禁。
      const list = files.json(`${records}/delivery-items.json`);
      ensure(stage.state==='ready' && text(stage.next_unit?.spec?.id) && list?.version===1 && list.task_id===taskId && Array.isArray(list.items) && list.items.length<=128);
      const byId=new Map();
      for(const row of list.items){
        ensure(text(row?.id) && !byId.has(row.id) && Array.isArray(row.unit_ids) && row.unit_ids.every(text) && Array.isArray(row.depends_on ?? []) && (row.depends_on ?? []).every(text));
        byId.set(row.id,row);
      }
      for(const id of paused)ensure(byId.has(id));
      const next=list.items.filter(row=>row.unit_ids.includes(stage.next_unit.spec.id));
      ensure(next.length);
      const visiting=new Set(),done=new Set();
      function checkPause(id){
        if(done.has(id))return;
        ensure(byId.has(id) && !paused.has(id) && !visiting.has(id));
        visiting.add(id);for(const dep of byId.get(id).depends_on ?? [])checkPause(dep);visiting.delete(id);done.add(id);
      }
      for(const row of next)checkPause(row.id);
      return 'warn';
    }
    if(changedNext)return 'warn';
  });
  check('stability', () => {
    if (verification) ensure(inactive() && standardModel(files) && equal(verification, verifyProject({ project: root, taskId })));
    files.verify();
  });
  const checks = ids.map(id => ({ id, level: levels[id] }));
  summary.blocks = ids.filter(id => levels[id] === 'block');
  return { blocked: !!summary.blocks.length, checks, summary };
}

function standardModel(files) {
  const config = files.json('_plan/autopilot.json');
  return config && [undefined, '_plan/model-routing.json', 'model-routing.json'].includes(config.model_config_file);
}
module.exports = { run };
