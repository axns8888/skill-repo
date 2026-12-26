import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { catalogApi, configApi, profileApi, ApiError } from '@/api/client';
import { validate as validateDoc } from '@/lib/config-engine';
import type { Catalog, CatalogKind, ConfigState, DshSettings, ProfileSummary, ModelConfig, TemplatePreview } from '@/types/config';

export const useConfigStore = defineStore('config', () => {
  const state = ref<ConfigState | null>(null);
  const doc = ref<ModelConfig | null>(null);
  const revision = ref('');
  const dirty = ref(false);
  const conflict = ref(false);
  const busy = ref(false);
  const profiles = ref<ProfileSummary[]>([]);
  const knownHosts = ref<string[]>([]);
  const knownProjects = ref<string[]>([]);
  const knownStates = ref<string[]>([]);
  const catalog = ref<Catalog>({ hosts: [], projects: [], states: [] });
  const status = ref({ text: '', kind: 'info' as 'info' | 'success' | 'warning' | 'error' });
  const dshSettings = ref<DshSettings | null>(null);

  const toast = (text: string, kind: 'info' | 'success' | 'warning' | 'error' = 'info') => { status.value = { text, kind }; };
  const activePreset = computed(() => doc.value?.active_preset ?? '');
  const models = computed(() => doc.value ? Object.entries(doc.value.models) : []);
  const scenarios = computed(() => doc.value ? Object.entries(doc.value.scenarios) : []);
  const presets = computed(() => doc.value ? Object.entries(doc.value.presets) : []);

  function applyState(next: ConfigState) {
    state.value = next;
    doc.value = next.doc;
    revision.value = next.revision;
    dirty.value = false;
    conflict.value = false;
    if (next.dshSettings) dshSettings.value = next.dshSettings;
  }
  async function load() {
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
  async function save(force = false) {
    if (!doc.value || (!dirty.value && !force)) return;
    busy.value = true;
    try { applyState(await configApi.save(doc.value, revision.value)); toast('模型配置已保存并自动备份旧版本', 'success'); }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast((e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function saveProject(settings: Record<string, unknown>) {
    if (!doc.value) return;
    busy.value = true;
    try { applyState(await configApi.saveProject(settings, revision.value, doc.value)); toast('开发配置与模型配置已保存', 'success'); }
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
      toast('DSH 期望值已保存；运行 axns-config-dsh-env-init 技能可检测差异并按需应用', 'success');
    }
    catch (e) { toast('保存 DSH 期望值失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function checkDshEnv() {
    try { const result = await configApi.checkDshEnv(); dshSettings.value = result; return result; }
    catch (e) { toast('检测 DSH 差异失败：' + (e as Error).message, 'error'); return null; }
  }
  async function applyDshEnv() {
    if (!dshSettings.value) return null;
    busy.value = true;
    try { const result = await configApi.applyDshEnv(dshSettings.value.revision); dshSettings.value = result;
      toast(result.unchanged ? 'DSH 配置与期望值一致，无需修改' : 'DSH 配置已按差异备份修改并复检；重启 DSH 后生效', 'success'); return result; }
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
    try { const result = await profileApi.list(filters); profiles.value = result.profiles;
      knownHosts.value = [...new Set([...result.hosts, ...catalog.value.hosts.map(x => x.id)])].sort();
      knownProjects.value = [...new Set([...result.projects, ...catalog.value.projects.map(x => x.id)])].sort();
      knownStates.value = [...new Set([...result.states, ...catalog.value.states.map(x => x.id)])].sort(); }
    catch (e) { toast('配置方案加载失败：' + (e as Error).message, 'error'); }
  }
  async function saveProfile(id: string, name: string, description: string, hosts: string[], projects: string[], states: string[]) {
    if (!doc.value) return;
    try { await profileApi.save(id, name, description, hosts, projects, states, doc.value); await loadProfiles(); toast('已保存配置方案 ' + name + '（' + id + '）', 'success'); }
    catch (e) { toast('保存配置方案失败：' + (e as Error).message, 'error'); }
  }
  async function updateProfileMeta(id: string, name: string, description: string, hosts: string[], projects: string[], states: string[]) {
    try { await profileApi.updateMeta(id, name, description, hosts, projects, states); await loadProfiles(); toast('已更新方案名称与标签，配置内容未改动', 'success'); return true; }
    catch (e) { toast('更新方案信息失败：' + (e as Error).message, 'error'); return false; }
  }
  async function applyProfile(id: string) {
    busy.value = true;
    try { applyState(await profileApi.apply(id, revision.value)); toast('已套用配置方案 ' + id + '，旧配置已自动备份', 'success'); }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast('套用配置方案失败：' + (e as Error).message, 'error'); }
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
  async function exportToProject(id: string, project: string, expectedRevision: string) {
    try {
      const result = await profileApi.exportToProject(id, project, expectedRevision, true);
      toast('已导出到项目模型表：' + result.target + (result.backed_up ? '（旧表已备份）' : ''), 'success');
      return true;
    } catch (e) { toast('导出到项目失败：' + (e as Error).message, 'error'); return false; }
  }
  async function importProfileFile(file: File) {
    try {
      if (file.size > 128 * 1024) throw Error('配置方案超过128 KiB');
      const profile = JSON.parse(await file.text());
      const id = String(profile?.id ?? ''), name = String(profile?.name ?? ''), description = String(profile?.description ?? '');
      const hosts = Array.isArray(profile?.hosts) ? profile.hosts.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id) || !name.trim() || !profile?.config) throw Error('配置方案缺少有效的编号、名称或配置');
      const projects = Array.isArray(profile?.projects) ? profile.projects.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      const states = Array.isArray(profile?.states) ? profile.states.map((v: unknown) => String(v ?? '').trim()).filter(Boolean) : [];
      await profileApi.save(id, name.trim(), description, hosts, projects, states, profile.config);
      await loadProfiles();
      toast('已导入配置方案 ' + name + '（' + id + '），点「套用」即可启用', 'success');
    } catch (e) { toast('导入配置方案失败：' + (e as Error).message, 'error'); }
  }
  function applyLive(next: ConfigState) { applyState(next); }
  return { state, doc, revision, dirty, conflict, busy, status, toast, activePreset, models, scenarios, presets, profiles, knownHosts, knownProjects, knownStates, catalog, dshSettings, loadProfiles, loadCatalog, saveCatalogItem, deleteCatalogItem, applyLive,
    load, mutate, replaceDraft, save, saveProject, reloadDshSettings, saveDshSettings, checkDshEnv, applyDshEnv, templatePreview, templateApply, templateRecord, restoreBackup, resetBaseline, liveSnapshot,
    saveProfile, updateProfileMeta, applyProfile, deleteProfile, exportProfile, exportToProject, importProfileFile };
});
