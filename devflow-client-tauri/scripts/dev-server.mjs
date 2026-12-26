import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse as parseDoc, validate as validateDoc, inspect as inspectDoc } from '../src/lib/config-engine.js';
import { preview as previewTemplate, apply as applyTemplate } from '../src/lib/template-engine.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'data');
const backupsDir = path.join(dataDir, 'backups');
const templateDir = path.join(dataDir, 'templates');
const oldHostsDir = path.join(dataDir, 'hosts');
const profilesDir = path.join(dataDir, 'profiles');
const working = path.join(dataDir, 'model-routing.json');
const baseline = path.join(dataDir, 'baseline.json');
const projectFile = path.join(dataDir, 'project-state.json');
const hash = text => createHash('sha256').update(text).digest('hex');
const REQUIRED = ['planning', 'implementation', 'simple_execution'];
fs.mkdirSync(backupsDir, { recursive: true });
fs.mkdirSync(profilesDir, { recursive: true });
const VALID_PROFILE = /^[a-z][a-z0-9_-]{0,63}$/;
const profileFile = id => { if (!VALID_PROFILE.test(id)) throw Error('方案编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符'); return path.join(profilesDir, id + '.json'); };
const profileSummary = p => ({ id: p.id, name: p.name, description: p.description, hosts: p.hosts ?? [], projects: p.projects ?? [], states: p.states ?? [], updated_at: p.updated_at, active_preset: p.config.active_preset, models_count: Object.keys(p.config.models).length, scenarios_count: Object.keys(p.config.scenarios).length, presets_count: Object.keys(p.config.presets).length });
const loadProfile = id => { const profile = JSON.parse(fs.readFileSync(profileFile(id), 'utf8')); if (profile.id !== id) throw Error('方案档案编号与文件名不一致'); validateDoc(profile.config); return profile; };
const validTags = (tags, label) => { if (!Array.isArray(tags) || tags.length > 32) throw Error(label + '标签列表无效'); const unique = new Set(); for (const raw of tags) { const h = String(raw ?? '').trim(); if (!h || h.length > 64 || /[,/\\]/.test(h)) throw Error(label + '标签无效'); unique.add(h); } return [...unique]; };
const matchTags = (filter, tags) => !filter || filter === '__generic__' ? (filter === '__generic__' ? !tags.length : true) : !tags.length || tags.includes(filter);
function exportTarget(project) {
  const raw = String(project ?? '');
  if (!raw || !fs.existsSync(raw) || !fs.statSync(raw).isDirectory()) throw Error('目标项目目录不存在');
  if (fs.lstatSync(raw).isSymbolicLink()) throw Error('目标项目目录不能是符号链接');
  const root = fs.realpathSync(raw);
  const agents = path.join(root, 'AGENTS.md');
  if (fs.existsSync(agents)) {
    const line = fs.readFileSync(agents, 'utf8').split(/\r?\n/).map(s => s.trim()).find(s => s.startsWith('autopilot_config:'));
    if (line) {
      const name = line.slice('autopilot_config:'.length).trim().replace(/^(['"])(.*)\1$/, '$2');
      const cfg = path.isAbsolute(name) ? name : path.join(root, name);
      if (fs.existsSync(cfg)) {
        const rawCfg = JSON.parse(fs.readFileSync(cfg, 'utf8'));
        if (rawCfg.model_config_file !== undefined) {
          const target = path.isAbsolute(rawCfg.model_config_file) ? path.normalize(rawCfg.model_config_file) : path.join(root, rawCfg.model_config_file);
          const parent = fs.realpathSync(path.dirname(target));
          const rel = path.relative(root, parent);
          if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('目标项目使用项目外共享模型表；客户端不写入共享或项目外文件');
          return path.join(parent, path.basename(target));
        }
      }
    }
  }
  const candidates = [path.join(root, '_plan/model-routing.json'), path.join(root, 'model-routing.json')].filter(f => fs.existsSync(f));
  if (candidates.length > 1) throw Error('目标项目存在两份模型表，请先明确指定');
  return candidates[0] ?? path.join(root, '_plan/model-routing.json');
}
function targetRevision(file) { return fs.existsSync(file) ? hash(fs.readFileSync(file)) : 'missing'; }
function migrateHosts() {
  if (!fs.existsSync(oldHostsDir)) return;
  for (const name of fs.readdirSync(oldHostsDir).filter(n => n.endsWith('.json'))) {
    const id = name.slice(0, -5);
    if (!VALID_PROFILE.test(id) || fs.existsSync(profileFile(id))) continue;
    const old = JSON.parse(fs.readFileSync(path.join(oldHostsDir, name), 'utf8'));
    validateDoc(old.config);
    writeJson(profileFile(id), { id, name: old.name ?? id, description: old.description ?? '', hosts: [id], projects: [], states: [], updated_at: old.updated_at ?? new Date().toISOString(), config: old.config });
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
  return { file: s.file, project: p.project ?? root, source: p.source ?? 'project', shared: !!p.shared,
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
const templateDoc = source => JSON.parse(fs.readFileSync(path.join(templateDir, source === 'generic' ? 'generic.json' : 'personal.json'), 'utf8'));
const templatePreview = (doc, source = 'personal') => {
  const project = readJson(projectFile, {});
  const meta = { version: '1.0.0-rc.13', revision: hash(JSON.stringify(templateDoc(source))), stateRevision: 'missing', lastSync: null };
  const sync = project.templateSync ?? {};
  if (sync.source === source) {
    meta.lastSync = { source: sync.source, revision: sync.adopted_revision, updated_at: sync.updated_at };
    const baseFile = path.join(templateDir, source + '-baseline.json');
    if (fs.existsSync(baseFile)) { meta.stateRevision = hash(fs.readFileSync(baseFile, 'utf8')); meta.baseline = JSON.parse(fs.readFileSync(baseFile, 'utf8')); }
  }
  return previewTemplate(doc, templateDoc(source), source, meta.baseline ?? null, meta);
};
async function body(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) throw Error('请求过大'); chunks.push(chunk); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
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
    const p = url.pathname, payload = await body(req);
    if (p === '/health') return send(200, { status: 'ok', service: 'devflow-client-tauri', revision: state().revision });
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
        const autopilot = { ...(project.autopilot ?? {}), declared, executionEnabled: execution, worktreeEnabled: worktree, orcaAddonEnabled: !!s.orcaAddonEnabled, taskWorkspace: worktree ? 'worktree' : 'single' };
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
      const autopilot = { ...(project.autopilot ?? {}), declared, executionEnabled: execution, worktreeEnabled: worktree, orcaAddonEnabled: !!s.orcaAddonEnabled, taskWorkspace: worktree ? 'worktree' : 'single' };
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
      return send(200, commit(state().doc, { templateSync: { source: src, label: src === 'personal' ? '常用模板' : '通用模板', version: '1.0.0-rc.13', revision: rev, adopted_revision: rev, updated_at: new Date().toISOString(), update_available: false }, templateUpdate: null }));
    }
    if (p === '/api/backups' && req.method === 'GET') return send(200, { backups: listBackups() });
    if (p === '/api/backups/restore' && req.method === 'POST') {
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
      writeJson(catalogFile, catalog); return send(200, { catalog });
    }
    if (p === '/api/profiles' && req.method === 'GET') {
      const all = fs.readdirSync(profilesDir).filter(n => n.endsWith('.json')).map(n => loadProfile(n.slice(0, -5)));
      const hosts = [...new Set(all.flatMap(x => x.hosts ?? []))].sort();
      const projects = [...new Set(all.flatMap(x => x.projects ?? []))].sort();
      const states = [...new Set(all.flatMap(x => x.states ?? []))].sort();
      const hf = url.searchParams.get('host')?.trim() ?? '', pf = url.searchParams.get('project')?.trim() ?? '', sf = url.searchParams.get('state')?.trim() ?? '';
      const filtered = all.filter(x => matchTags(hf, x.hosts ?? []) && matchTags(pf, x.projects ?? []) && matchTags(sf, x.states ?? []));
      return send(200, { profiles: filtered.map(profileSummary).sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)) || a.id.localeCompare(b.id)), hosts, projects, states });
    }
    if (p === '/api/profiles/get' && req.method === 'POST') return send(200, { profile: loadProfile(String(payload.name ?? '')) });
    if (p === '/api/profiles/save' && req.method === 'PUT') {
      const id = String(payload.id ?? ''), name = String(payload.name ?? '').trim(), description = String(payload.description ?? '');
      const file = profileFile(id), hosts = validTags(payload.hosts ?? [], '主机'), projects = validTags(payload.projects ?? [], '项目'), states = validTags(payload.states ?? [], '状态');
      if (!name || name.length > 128) throw Error('方案名称无效');
      if (description.length > 500) throw Error('方案说明不能超过500字');
      const config = payload.config ?? state().doc; validateDoc(config);
      const profile = { id, name, description, hosts, projects, states, updated_at: new Date().toISOString(), config };
      writeJson(file, profile); return send(200, { profile: profileSummary(profile) });
    }
    if (p === '/api/profiles/meta' && req.method === 'PUT') {
      const id = String(payload.id ?? ''), name = String(payload.name ?? '').trim(), description = String(payload.description ?? '');
      const profile = loadProfile(id);
      if (!name || name.length > 128) throw Error('方案名称无效');
      if (description.length > 500) throw Error('方案说明不能超过500字');
      const updated = { ...profile, name, description,
        hosts: validTags(payload.hosts ?? [], '主机'),
        projects: validTags(payload.projects ?? [], '项目'),
        states: validTags(payload.states ?? [], '状态'),
        updated_at: new Date().toISOString() };
      writeJson(profileFile(id), updated);
      return send(200, { profile: profileSummary(updated) });
    }
    if (p === '/api/profiles/apply' && req.method === 'POST') {
      const profile = loadProfile(payload.id), cur = state();
      if (payload.revision && cur.revision !== payload.revision) return send(409, { error: 'CONFLICT: 当前配置已被其他窗口修改，请重新加载后再套用方案' });
      return send(200, commit(profile.config));
    }
    if (p === '/api/profiles/export-preview' && req.method === 'POST') {
      const profile = loadProfile(String(payload.id ?? '')), target = exportTarget(payload.project);
      return send(200, { target, exists: fs.existsSync(target), revision: targetRevision(target), profile: profileSummary(profile) });
    }
    if (p === '/api/profiles/export-to-project' && req.method === 'POST') {
      if (!payload.confirm) throw Error('导出到项目需要明确确认目标路径与覆盖操作');
      const profile = loadProfile(String(payload.id ?? '')), target = exportTarget(payload.project);
      const current = targetRevision(target);
      if (payload.revision && current !== payload.revision) return send(409, { error: 'CONFLICT: 目标项目模型表已变化，请重新预览后再导出' });
      if (fs.existsSync(target)) {
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        fs.writeFileSync(path.join(backupsDir, 'project-' + stamp + '-' + current.slice(0, 8) + '.json'), fs.readFileSync(target));
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = target + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(profile.config, null, 2) + '\n'); fs.renameSync(tmp, target);
      return send(200, { target, revision: targetRevision(target), backed_up: fs.existsSync(target) });
    }
    if (p === '/api/profiles/delete' && req.method === 'POST') {
      const file = profileFile(String(payload.name ?? ''));
      if (!fs.existsSync(file)) throw Error('方案档案不存在');
      fs.unlinkSync(file); return send(200, { ok: true });
    }
    return send(404, { error: '没有此操作：' + p });
  } catch (error) { send(400, { error: error.message || String(error) }); }
});
const port = Number(process.env.PORT || 51922);
server.listen(port, '127.0.0.1', () => console.log('devflow-client-tauri REST API on http://127.0.0.1:' + port));
