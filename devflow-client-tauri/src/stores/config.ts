import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { configApi, hostApi, ApiError } from '@/api/client';
import { validate as validateDoc } from '@/lib/config-engine';
import type { ConfigState, HostProfileSummary, ModelConfig, TemplatePreview } from '@/types/config';

export const useConfigStore = defineStore('config', () => {
  const state = ref<ConfigState | null>(null);
  const doc = ref<ModelConfig | null>(null);
  const revision = ref('');
  const dirty = ref(false);
  const conflict = ref(false);
  const busy = ref(false);
  const hosts = ref<HostProfileSummary[]>([]);
  const hostFilter = ref('');
  const status = ref({ text: '', kind: 'info' as 'info' | 'success' | 'warning' | 'error' });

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
  async function loadHosts() {
    try { hosts.value = (await hostApi.list()).hosts; }
    catch (e) { toast('主机档案加载失败：' + (e as Error).message, 'error'); }
  }
  async function saveHost(id: string, name: string, description: string) {
    if (!doc.value) return;
    try { await hostApi.save(id, name, description, doc.value); await loadHosts(); toast('已保存主机档案 ' + name + '（' + id + '）', 'success'); }
    catch (e) { toast('保存主机档案失败：' + (e as Error).message, 'error'); }
  }
  async function applyHost(id: string) {
    busy.value = true;
    try { applyState(await hostApi.apply(id, revision.value)); toast('已套用主机档案 ' + id + '，旧配置已自动备份', 'success'); }
    catch (e) { if (e instanceof ApiError && e.status === 409) conflict.value = true; toast('套用主机档案失败：' + (e as Error).message, 'error'); }
    finally { busy.value = false; }
  }
  async function deleteHost(id: string) {
    try { await hostApi.remove(id); await loadHosts(); toast('已删除主机档案 ' + id, 'success'); }
    catch (e) { toast('删除主机档案失败：' + (e as Error).message, 'error'); }
  }
  function applyLive(next: ConfigState) { applyState(next); }
  return { state, doc, revision, dirty, conflict, busy, status, toast, activePreset, models, scenarios, presets, hosts, hostFilter, applyLive,
    load, mutate, replaceDraft, save, saveProject, templatePreview, templateApply, templateRecord, restoreBackup, resetBaseline, liveSnapshot,
    loadHosts, saveHost, applyHost, deleteHost };
});
