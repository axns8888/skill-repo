import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { catalogApi, configApi, profileApi, ApiError } from '@/api/client';
import { validate as validateDoc } from '@/lib/config-engine';
import type { Catalog, CatalogKind, ConfigState, DshSettings, ProfileSummary, PortableEnvironment, ModelConfig, TemplatePreview } from '@/types/config';

export const useConfigStore = defineStore('config', () => {
  const state = ref<ConfigState | null>(null);
  const doc = ref<ModelConfig | null>(null);
  const revision = ref('');
  const dirty = ref(false);
  const conflict = ref(false);
  const busy = ref(false);
  type Scope = {host:string;project:string};
  const scope = ref<Scope|null>(null);
  const versionId = ref(''), versionRevision = ref('');
  const appliedProfile = ref('');
  // 仅在内存保留原同步基线；不把用户项目快照写入全局存储。
  type DraftSnapshot = {config:ModelConfig; environment?:PortableEnvironment};
  const projectOrigin = ref<{project:string; projectRevision:string; base:DraftSnapshot} | null>(null);
  const cloneSnapshot = (value:DraftSnapshot):DraftSnapshot => JSON.parse(JSON.stringify(value));
  const portableDraft = computed(()=>!!scope.value || !!projectOrigin.value);
  const scopeId = computed(()=>scope.value ? `${scope.value.host}+${scope.value.project}` : '@local');
  function importProjectDraft(config:ModelConfig, env:PortableEnvironment|undefined, project:string, projectRevision:string, original?:DraftSnapshot) {
    if (busy.value || !project || !/^[a-f0-9]{64}$/.test(projectRevision)) throw Error('项目读取已失效，请刷新');
    validateDoc(config);
    const snapshot=JSON.parse(JSON.stringify({config,env:env??{version:1}}));
    doc.value=snapshot.config; environment.value=snapshot.env;
    versionId.value=''; versionRevision.value=''; conflict.value=false; dirty.value=true;
    projectOrigin.value={project,projectRevision,base:cloneSnapshot(original ?? {config,environment:env})};
  }
  function acknowledgeProject(project:string, projectRevision:string, actual:DraftSnapshot) {
    if (projectOrigin.value?.project!==project || !/^[a-f0-9]{64}$/.test(projectRevision)) return;
    projectOrigin.value={project,projectRevision,base:cloneSnapshot(actual)}; dirty.value=false;
  }
  const environment=ref<PortableEnvironment>({version:1});
  function setEnvironmentPart<K extends "dsh"|"browser">(key:K, value?:PortableEnvironment[K]) {
    if (!portableDraft.value || busy.value) throw Error('请在版本或项目工作区编辑，或等待操作完成');
    const next={...environment.value};
    if (value===undefined) delete next[key]; else next[key]=JSON.parse(JSON.stringify(value));
    if (new TextEncoder().encode(JSON.stringify(next)).length>32768) throw Error('环境设置超过32 KiB');
    environment.value=next; dirty.value=true;
  }
  const scopeKey = 'devflow.scope.v1';
  const profileDir = ref('');
  const profiles = ref<ProfileSummary[]>([]);
  const knownHosts = ref<string[]>([]);
  const knownProjects = ref<string[]>([]);
  const knownStates = ref<string[]>([]);
  const catalog = ref<Catalog>({ hosts: [], projects: [], states: [] });
  const status = ref({ text: '', kind: 'info' as 'info' | 'success' | 'warning' | 'error' });
  const dshSettings = ref<DshSettings | null>(null);

  const toast = (text: string, kind: 'info' | 'success' | 'warning' | 'error' = 'info') => { status.value = { text, kind }; };
  const activePreset = computed(() => doc.value?.active_preset ?? '');
  const currentProfile = computed(() => {
    const latest = profiles.value.slice().sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))[0]?.id ?? '';
    const id = scope.value ? versionId.value : (appliedProfile.value || latest);
    if (!id) return null;
    const row = profiles.value.find(p => p.id === id);
    return { id, name: row?.name || id, exact: scope.value ? !dirty.value : appliedProfile.value === id };
  });
  const models = computed(() => doc.value ? Object.entries(doc.value.models) : []);
  const scenarios = computed(() => doc.value ? Object.entries(doc.value.scenarios) : []);
  const presets = computed(() => doc.value ? Object.entries(doc.value.presets) : []);

  function applyState(next: ConfigState) {
    projectOrigin.value=null;
    appliedProfile.value = next.appliedProfile ?? '';
    state.value = next;
    doc.value = next.doc;
    revision.value = next.revision;
    dirty.value = false;
    conflict.value = false;
    if (next.dshSettings) dshSettings.value = next.dshSettings;
  }
  async function switchScope(next:Scope|null) {
    if (busy.value) throw Error('正在处理，请稍后再切换');
    busy.value = true;
    try {
      const local = await configApi.load();
      let snapshot = local.doc, id = '', digest = '', env:PortableEnvironment={version:1};
      if (next) {
        if (!catalog.value.hosts.some(h=>h.id===next.host) || !catalog.value.projects.some(p=>p.id===next.project)) throw Error('请先建立主机与项目档案');
        const list = await profileApi.list();
        const prefix = next.host + '+' + next.project + '+';
        const ids = list.profiles.map(p=>p.id).filter(k=>k.startsWith(prefix) && /^\d{8}\+\d{4}$/.test(k.slice(prefix.length))).sort();
        id = ids.at(-1) || '';
    if (id) { const item = await profileApi.get(id); snapshot = item.profile.config; env=item.profile.environment ?? {version:1}; digest = item.revision; validateDoc(snapshot); }
    profiles.value = list.profiles; profileDir.value = list.directory;
  }
  applyState(local); if (next) appliedProfile.value = '';
  environment.value=env; doc.value = snapshot; versionId.value = id; versionRevision.value = digest;
      scope.value = next ? {...next} : null;
      try { if(next) localStorage.setItem(scopeKey,JSON.stringify(next)); else localStorage.removeItem(scopeKey); }
      catch { toast('当前切换已生效，但无法记住选择', 'warning'); }
    } finally { busy.value = false; }
  }
  async function restoreScope() {
    try {
      const stored = localStorage.getItem(scopeKey);
      if (stored && !busy.value && !dirty.value) await switchScope(JSON.parse(stored));
    } catch(e) { toast('无法恢复上次范围，当前为本机工作副本：' + (e as Error).message, 'warning'); }
  }
  function selectVersion(row:ProfileSummary, model:ModelConfig) {
    if (!scope.value || !row.id.startsWith(scope.value.host+'+'+scope.value.project+'+')) throw Error('版本与当前主机和项目不匹配');
    validateDoc(model); doc.value = model; dirty.value = false; conflict.value = false;
    appliedProfile.value = '';
    if (row.environment) environment.value=JSON.parse(JSON.stringify(row.environment));
    versionId.value = row.id; versionRevision.value = row.revision || '';
  }
  function loadAsNew(model:ModelConfig,env?:PortableEnvironment) {
    projectOrigin.value=null;
    appliedProfile.value = '';
    environment.value=env ?? {version:1};
    validateDoc(model);versionId.value='';versionRevision.value='';replaceDraft(model);
  }
  async function openVersion(id:string) {
    if (busy.value) throw Error('正在操作，请稍后再试');
    busy.value=true;
    try {const {profile,revision:hash} = await profileApi.get(id); selectVersion({...profile,environment:profile.environment??{version:1},revision:hash},profile.config);projectOrigin.value=null;}
    finally {busy.value=false;}
  }
  async function overwriteVersion(model:ModelConfig,id:string,hash:string,name?:string,description?:string,states?:string[]) {
    const range=scope.value;
    if (!range || busy.value || !hash || hash==='missing' || !id.startsWith(range.host+'+'+range.project+'+')) throw Error('不是当前范围内已加载的版本');
    validateDoc(model);busy.value=true;
    try {
      const result=await profileApi.get(id);
      if (hash!==result.revision) throw Error('此文件已被其他窗口修改，请另存为新版本，或重新载入后再编辑');
      const old=result.profile;
      const saved=await profileApi.save(id,name??old.name,description??old.description,[range.host],[range.project],states??old.states,model,hash,environment.value);
      await loadProfiles();return saved.profile;
    } finally { busy.value=false; }
  }
  async function saveVersion(model:ModelConfig, name='', description='', states:string[] = []) {
    const range = scope.value;
    if (!range || busy.value) throw Error('请先选择主机和项目，或等待操作完成');
    validateDoc(model); busy.value = true;
    try {
      const result = await profileApi.version(range.host,range.project,name || `${range.host} · ${range.project}`.slice(0,96),description,states,model,environment.value);
      await loadProfiles();
      return result.profile;
    } finally { busy.value = false; }
  }
  async function load() {
    if (scope.value) { try { await switchScope(scope.value); } catch(e) { toast((e as Error).message,'error'); } return; }
    busy.value = true;
    try { applyState(await configApi.load()); toast('已加载配置：' + state.value?.inspection.models_count + ' 模型 / ' + state.value?.inspection.scenarios_count + ' 场景 / ' + state.value?.inspection.presets_count + ' 方案', 'success'); }
    catch (e) { toast('加载失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  function mutate(fn: (d: ModelConfig) => ModelConfig) {
    if (!doc.value) return;
    try { const next = fn(doc.value); validateDoc(next); doc.value = next; dirty.value = true; conflict.value = false; }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  function replaceDraft(next: ModelConfig) {
    try { validateDoc(next); doc.value = next; dirty.value = true; conflict.value = false; }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  // Desktop saves return only model fields. Reload the full project before refreshing dependent forms.
  async function acceptSaved(receipt: ConfigState, message: string) {
    try {
      const next = receipt.inspection && receipt.autopilot ? receipt : await configApi.load();
      if (next.revision !== receipt.revision) {
        conflict.value = true;
        toast('保存后检测到其他窗口的修改。已保留当前草稿，请导出后重新加载。', 'warning');
        return;
      }
      applyState(next); toast(message, 'success');
    } catch {
      conflict.value = true;
      toast('写入已完成，但读取最新项目失败。请先重新加载，不要重复保存。', 'warning');
    }
  }
  async function save(force = false, overwrite = false) {
    if (busy.value || conflict.value || !doc.value || (!dirty.value && !force)) return;
    if (projectOrigin.value && !scope.value) return toast('请在项目接入页应用，或另存为方案','warning');
    if (scope.value) {
      try {
        const snapshot=doc.value; const created=overwrite ? await overwriteVersion(snapshot,versionId.value,versionRevision.value) : await saveVersion(snapshot);
        if (doc.value===snapshot) selectVersion(created,snapshot);
        toast(`${overwrite?'已覆盖保存':'已保存新版本'} ${created.id}.json，未替换本机模型表`,'success');
      } catch(e) {toast((e as Error).message,'error');}
      return;
    }
    busy.value = true;
    try { await acceptSaved(await configApi.save(doc.value, revision.value), '本机模型表已保存并备份，未部署到项目'); }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast((e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function saveProject(settings: Record<string, unknown>) {
    if (portableDraft.value) return toast('项目草稿不写本机开发设置，请前往项目接入。','warning');
    if (!doc.value) return;
    busy.value = true;
    try { await acceptSaved(await configApi.saveProject(settings, revision.value, doc.value), '开发配置与模型已保存到本机副本，未部署到项目'); }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast((e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function reloadDshSettings() {
    try { dshSettings.value = await configApi.dshSettings(); }
    catch (e) { toast('DSH 设置加载失败：' + (e as Error).message, 'error'); }
  }
  async function saveDshSettings(expected: Record<string, number | boolean>) {
    if (!dshSettings.value) return;
    busy.value = true;
    try {
      dshSettings.value = await configApi.saveDshSettings(dshSettings.value.desiredRevision, expected);
      toast('期望值已保存。点击“检测差异”可预览本机变更。', 'success');
    }
    catch (e) { toast('保存 DSH 期望值失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function checkDshEnv() {
    try { const result = await configApi.checkDshEnv(); dshSettings.value = result; return result; }
    catch (e) { toast('检测 DSH 差异失败：' + (e as Error).message, 'error'); return null; }
  }
  async function applyDshEnv() {
    const preview = dshSettings.value;
    if (!preview?.changes?.length || busy.value) return null;
    busy.value = true;
    try {
      const result = await configApi.applyDshEnv(preview.revision, preview.desiredRevision);
      dshSettings.value = result;
      if (result.changes.length) toast('写入后仍有差异，请重新核对配置。', 'warning');
      else toast(result.status === 'updated' ? '已备份、修改并复检配置，重启 DSH 后生效。' : '配置与期望值一致，无需修改。', 'success');
      return result;
    }
    catch (e) { toast('应用 DSH 配置失败：' + (e as Error).message, 'error'); return null; }
    finally { busy.value = false; }
  }
  async function templatePreview(source: string): Promise<TemplatePreview | null> {
    if (!doc.value) return null;
    try { return await configApi.templatePreview(doc.value, source); }
    catch (e) { toast('模板检查失败：' + (e as Error).message, 'error'); return null; }
  }
  async function templateApply(preview: TemplatePreview, keys: string[]) {
    if (!doc.value) return;
    try { const result = await configApi.templateApply(doc.value, preview.template.source, keys, preview.template.revision); doc.value = result.doc; dirty.value = true; toast('模板变化已应用到草稿，请点击保存', 'success'); }
    catch (e) { toast((e as Error).message, 'error'); }
  }
  async function templateRecord(source: string) { applyState(await configApi.templateRecord(source)); toast('已记录模板同步基线', 'success'); }
  async function restoreBackup(name: string) { applyState(await configApi.restoreBackup(name)); toast('已恢复备份 ' + name, 'success'); }
  async function resetBaseline() { applyState(await configApi.resetBaseline()); toast('已恢复初始基线', 'success'); }
  async function liveSnapshot(url: string, liveToken: string) { applyState(await configApi.liveSnapshot(url, liveToken)); toast('已读取 19321 当前配置与项目状态（只读）', 'success'); }
  async function loadProfiles(filters?: { host?: string; project?: string; state?: string }) {
    try { const result = await profileApi.list(filters); profiles.value = result.profiles; profileDir.value = result.directory ?? '';
      knownHosts.value = [...new Set([...result.hosts, ...catalog.value.hosts.map(x => x.id)])].sort();
      knownProjects.value = [...new Set([...result.projects, ...catalog.value.projects.map(x => x.id)])].sort();
      knownStates.value = [...new Set([...result.states, ...catalog.value.states.map(x => x.id)])].sort(); }
    catch (e) { toast('配置方案加载失败：' + (e as Error).message, 'error'); }
  }
  async function updateProfileMeta(id: string, name: string, description: string, hosts: string[], projects: string[], states: string[]) {
    try { await profileApi.updateMeta(id, name, description, hosts, projects, states); await loadProfiles(); toast('已更新方案名称与标签，配置内容未改动', 'success'); return true; }
    catch (e) { toast('更新方案信息失败：' + (e as Error).message, 'error'); return false; }
  }
  async function applyProfile(id: string) {
    if (scope.value) return toast('请在本机工作副本中明确应用方案','warning');
    busy.value = true;
    try {
      const next = await profileApi.apply(id, revision.value);
      applyState(next);
      toast('已套用配置方案 ' + id + '，旧配置已自动备份', 'success');
    }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast('套用配置方案失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function updateCurrentProfile() {
    const id = currentProfile.value?.id;
    if (scope.value || !id || busy.value || conflict.value || !doc.value) return;
    const row = profiles.value.find(p => p.id === id);
    if (!row?.revision) return toast('请先刷新方案列表再更新', 'warning');
    busy.value = true;
    try {
      await profileApi.save(id, row.name, row.description, row.hosts, row.projects, row.states, doc.value, row.revision, environment.value);
      await loadProfiles();
      applyState(await profileApi.apply(id, ''));
      toast('已更新配置方案「' + row.name + '」', 'success');
    } catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast('更新配置方案失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function deleteProfile(id: string) {
    try { await profileApi.remove(id); await loadProfiles(); toast('已删除配置方案 ' + id, 'success'); }
    catch (e) { toast('删除配置方案失败：' + (e as Error).message, 'error'); }
  }
  async function exportProfile(id: string) {
    try {
      const { profile } = await profileApi.get(id);
      const blob = new Blob([JSON.stringify(profile, null, 2) + '\n'], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = profile.id + '.json'; a.click();
      URL.revokeObjectURL(url);
      toast('已导出配置方案 ' + id + '，可复制到目标主机导入', 'success');
    } catch (e) { toast('导出配置方案失败：' + (e as Error).message, 'error'); }
  }
  async function loadCatalog() { try { catalog.value = (await catalogApi.load()).catalog; await loadProfiles(); } catch (e) { toast('基础档案加载失败：' + (e as Error).message, 'error'); } }
  async function saveCatalogItem(kind: CatalogKind, id: string, name: string, description: string) {
    try { catalog.value = (await catalogApi.save(kind, id, name.trim(), description.trim())).catalog; await loadProfiles(); toast('已保存基础档案 ' + name, 'success'); return true; }
    catch (e) { toast('保存基础档案失败：' + (e as Error).message, 'error'); return false; }
  }
  async function deleteCatalogItem(kind: CatalogKind, id: string) {
    try { catalog.value = (await catalogApi.remove(kind, id)).catalog; await loadProfiles(); toast('已删除基础档案 ' + id, 'success'); }
    catch (e) { toast('删除基础档案失败：' + (e as Error).message, 'error'); }
  }
  async function exportToProject(id: string, project: string, expectedRevision: string,environmentRevision?:string,profileRevision?:string) {
    try {
      const result = await profileApi.exportToProject(id, project, expectedRevision, true,environmentRevision,profileRevision);
      toast('已导出到项目模型表：' + result.target + (result.backed_up ? '（旧表已备份）' : ''), 'success');
      return true;
    } catch (e) { toast('导出到项目失败：' + (e as Error).message, 'error'); return false; }
  }
  async function importProfileFile(file: File) {
    try {
      if (file.size > 192 * 1024) throw Error('配置方案超过192 KiB');
      const profile = JSON.parse(await file.text());
      const id = String(profile?.id ?? ''), name = String(profile?.name ?? ''), description = String(profile?.description ?? '');
      const hosts = Array.isArray(profile?.hosts) ? profile.hosts.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || !name.trim() || !profile?.config) throw Error('配置方案缺少有效的编号、名称或配置');
      const projects = Array.isArray(profile?.projects) ? profile.projects.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      const states = Array.isArray(profile?.states) ? profile.states.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      await profileApi.save(id, name.trim(), description, hosts, projects, states, profile.config, undefined, profile.environment);
      await loadProfiles();
      toast('已导入配置方案 ' + name + '（' + id + '），点「套用」即可启用', 'success');
    } catch (e) { toast('导入配置方案失败：' + (e as Error).message, 'error'); }
  }
  function applyLive(next: ConfigState) { applyState(next); }
  return { projectOrigin,portableDraft,scopeId,importProjectDraft,acknowledgeProject,environment,setEnvironmentPart,scope,loadAsNew,versionId,versionRevision,appliedProfile,currentProfile,selectVersion,openVersion,overwriteVersion,switchScope,restoreScope,saveVersion,state, doc, revision, dirty, conflict, busy, status, toast, activePreset, models, scenarios, presets, profileDir, profiles, knownHosts, knownProjects, knownStates, catalog, dshSettings, loadProfiles, loadCatalog, saveCatalogItem, deleteCatalogItem, applyLive,
    load, mutate, replaceDraft, save, saveProject, reloadDshSettings, saveDshSettings, checkDshEnv, applyDshEnv, templatePreview, templateApply, templateRecord, restoreBackup, resetBaseline, liveSnapshot,
    updateProfileMeta, applyProfile, updateCurrentProfile, deleteProfile, exportProfile, exportToProject, importProfileFile };
});
