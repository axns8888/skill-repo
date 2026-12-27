<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import { configApi, profileApi } from '@/api/client';
import { portableBrowser, portableDsh, describeEnvironment } from '@/lib/portable-settings.js';
import type { PortableEnvironment, ProfileSummary } from '@/types/config';
import { parse } from '@/lib/config-engine.js';
const emit = defineEmits<{ saved: [profile: ProfileSummary] }>();
const store = useConfigStore(), editor = useJsonEditor();
const visible = ref(false), saving = ref(false), error = ref('');
const includeDsh=ref(false), includeBrowser=ref(false);
async function captureEnvironment():Promise<PortableEnvironment | undefined> {
  if (store.projectOrigin && (source.value==='draft' || !editor.profile)) return JSON.parse(JSON.stringify(store.environment));
  const inherited = target.value?.id ?? (source.value==='editor' ? editor.profile?.id : null);
  const env:PortableEnvironment = inherited ? (await profileApi.get(inherited)).profile.environment ?? {version:1} : {version:1};
  if (includeDsh.value) {
    const dsh=portableDsh((await configApi.dshSettings()).expected);
    if (!Object.keys(dsh).length) throw Error('请先在 DSH 设置中保存期望值，或取消附带。');
    env.dsh=dsh;
  }
  if (includeBrowser.value) env.browser=portableBrowser((await configApi.browserSettings()).settings);
  return env.browser || env.dsh ? env : undefined;
}
const source = ref<'editor' | 'draft'>('editor');
const input = computed(() => source.value === 'editor' ? editor.raw : JSON.stringify(store.doc, null, 2));
const checked = computed(() => {
  try { return { doc: parse(input.value), message: '' }; }
  catch (e) { return { doc: null, message: (e as Error).message }; }
});
const target = ref<ProfileSummary | null>(null);
const mode = ref<'create' | 'update'>('create');
const dims = computed(() => [{key:'hosts',label:'主机', options:store.knownHosts},{key:'projects',label:'项目',options:store.knownProjects}] as const);
const editable = computed(() => store.profiles.filter(p => !p.id.includes('+')));
const fields = computed(() => store.scope ? [] : dims.value);
watch(() => store.scope, () => { visible.value = false; });
function tags(values: string[]) {
  return [...new Set(values.flatMap(s => s.split(/[,，]/)).map(s => s.trim()).filter(Boolean))];
}
function initial(row?: ProfileSummary) {
  const preset = String(checked.value.doc?.active_preset ?? 'profile').replace(/[^a-z0-9_-]/g, '').slice(0, 24);
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth()+1, now.getDate(), now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join('');
  if (store.scope) {
    const { host, project } = store.scope;
    const prefix = `${host}+${project}+${stamp.slice(0, 8)}+`;
    const last = store.profiles.reduce((n,p) => p.id.startsWith(prefix) ? Math.max(n,Number(p.id.slice(prefix.length)) || 0) : n, 0);
    const id = prefix + String(last+1).padStart(4,'0');
    return { id, name: row?.name || `${host} · ${project}`.slice(0, 128), description: row?.description ?? '', hosts: [host], projects: [project], states: [...(row?.states ?? [])] };
  }
  const id = row?.id ?? `p-${preset}-${stamp}-${crypto.randomUUID().slice(0, 6)}`;
  return { id, name:row?.name ?? '', description:row?.description ?? '', hosts:[...(row?.hosts ?? [])], projects:[...(row?.projects ?? [])], states:[...(row?.states ?? [])] };
}
const form = ref(initial());
// 以载入内容时的修订号为准；刷新方案列表不应解除并发保护。
const opened = ref<{id: string; revision: string} | null>(null);
const overwrite = computed(() => store.scope && mode.value === 'update' ? opened.value : null);
const fileId = computed(() => overwrite.value?.id ?? form.value.id);
const filename = computed(() => store.profileDir && fileId.value ? store.profileDir + (store.profileDir.includes('\\') ? '\\' : '/') + fileId.value + '.json' : '');
function select(row?: ProfileSummary) {
  error.value = ''; target.value = row ?? null; form.value = initial(row);
  if (!store.scope && !row && mode.value === 'update') form.value.id = '';
}
function open(from: 'editor' | 'draft', row?: ProfileSummary) {
  if (saving.value) return;
  if (from === 'editor' && editor.profile?.id.includes('+') && (!store.scope || !editor.profile.id.startsWith(`${store.scope.host}+${store.scope.project}+`))) {
    store.toast(`请切换到版本对应的主机和项目再保存：${editor.profile.id}`, 'warning');
    return;
  }
  includeDsh.value=false; includeBrowser.value=false;
  source.value = from;
  opened.value = null;
  if (store.scope) {
    const bound = from === 'editor' ? editor.profile : null;
    const id = bound ? bound.id : store.versionId;
    const revision = bound ? bound.revision : store.versionRevision;
    if (id.startsWith(`${store.scope.host}+${store.scope.project}+`) && revision) {
      opened.value = { id, revision };
    }
    row = bound ?? store.profiles.find(p => p.id === id);
  }
  mode.value = (store.scope ? opened.value : row) ? 'update' : 'create';
  select(row);
  visible.value = true;
  if (!store.profileDir) void store.loadProfiles();
}
defineExpose({open});
async function save() {
  if (!visible.value || saving.value || !checked.value.doc) return;
  const {id, name, description, hosts, projects, states} = form.value;
  if (!name.trim()) { error.value = '请填写方案名称'; return; }
  const scope = store.scope;
  const text = input.value, doc = checked.value.doc;
  if (scope) {
    saving.value = true; error.value = '';
    try {
      const existing = overwrite.value;
      const draft = JSON.stringify(store.doc);
      const replacesDraft = source.value === 'editor' && store.dirty && draft !== JSON.stringify(doc);
      if (existing || replacesDraft) {
        const action = existing ? '覆盖保存' : '另存为新版本';
        const message = existing ? `将替换 ${existing.id}.json 的配置、名称和标签，不生成新版本。` : '';
        const loss = replacesDraft ? '保存后将用编辑器内容替换尚未保存的模型草稿。若要保留草稿，请取消并先保存草稿。' : '';
        try {
          await ElMessageBox.confirm(message + loss, `确认${action}？`, {
            type: 'warning', confirmButtonText: action, cancelButtonText: '取消', closeOnClickModal: false
          });
        } catch { return; }
        if (!visible.value || scope !== store.scope) return;
        if (text !== input.value || draft !== JSON.stringify(store.doc)) throw Error('内容已变化，请重新核对后保存。');
      }
      const profile = existing
        ? await store.overwriteVersion(doc, existing.id, existing.revision, name.trim(), description.trim(), states)
        : await store.saveVersion(doc, name.trim(), description.trim(), states);
      if (scope !== store.scope) return;
      const changed = draft !== JSON.stringify(store.doc);
      if (!changed) store.selectVersion(profile, doc);
      if (source.value === 'editor' && editor.raw === text) editor.bind(profile, text);
      visible.value = false;
      emit('saved', profile);
      const result = `${existing ? '已覆盖保存' : '已保存新版本'} ${profile.id}.json。`;
      if (changed) store.toast(result + '保存期间模型草稿已变化，保留现有草稿。', 'warning');
      else store.toast(result, 'success');
    } catch (e) { error.value = (e as Error).message || '版本保存失败'; }
    finally { saving.value = false; }
    return;
  }
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) { error.value = '文件编号以小写字母开头，仅允许小写字母、数字、下划线和连字符。'; return; }
  const existing = target.value;
  if (mode.value === 'update' && (!existing?.revision || existing.id !== id)) { error.value = '请重新选择要更新的方案'; return; }
  if (!existing && store.profiles.some(p => p.id === id)) { error.value = '此编号已经存在，请切换至更新已有方案，或使用新编号。'; return; }
  saving.value = true; error.value = '';
  try {
    if (existing) {
      try { await ElMessageBox.confirm(`将替换「${existing.name}」的方案内容及标签，不会应用到当前项目。`, '确认更新方案？', {type:'warning',confirmButtonText:'更新方案',cancelButtonText:'取消'}); } catch { return; }
    }
    if (!visible.value || store.scope) return;
    const env=await captureEnvironment();
    if (!visible.value || store.scope) return;
    const {profile} = await profileApi.save(id,name.trim(),description.trim(),tags(hosts),tags(projects),states,doc,existing?.revision ?? 'missing',env);
    if (store.scope) return;
    if (source.value === 'editor' && editor.raw === text) editor.bind(profile, text);
    visible.value = false;
    await store.loadProfiles();
    emit('saved', profile); store.toast(`已保存「${profile.name}」，未更改当前生效配置。`, 'success');
  } catch (e) { error.value = (e as Error).message || '方案保存失败'; } finally { saving.value = false; }
}
</script>
<template>
  <el-dialog v-model="visible" :title="store.scope ? '保存项目版本' : '保存为配置方案'" width="620px" append-to-body :close-on-click-modal="false" :close-on-press-escape="!saving" :show-close="!saving">
    <el-form label-position="top" :disabled="saving" @submit.prevent="save">
      <div class="from-json">
        <el-icon><Document/></el-icon><strong>{{source === 'editor'?'编辑器源码':'模型草稿'}}</strong>
        <span v-if="checked.doc">{{Object.keys(checked.doc.models).length}} 个模型 · {{Object.keys(checked.doc.scenarios).length}} 个场景</span>
      </div>
      <div class="environment-box" v-if="store.scope || (store.projectOrigin && (source==='draft' || !editor.profile))">随方案保存：{{describeEnvironment(store.environment)}}</div>
      <div class="environment-box" v-else>
        <strong>从本机附带设置</strong><div><el-checkbox v-model="includeDsh">DSH 期望值</el-checkbox><el-checkbox v-model="includeBrowser">浏览器设置</el-checkbox></div>
        <small>不含账号、密钥和本机路径。覆盖原方案时，未勾选的设置保持不变。</small>
      </div>
      <el-alert v-if="checked.message" :title="checked.message" type="error" :closable="false"/>
      <template v-if="store.scope">
        <el-radio-group v-if="opened" v-model="mode" class="save-mode" aria-label="保存方式">
          <el-radio-button value="update">覆盖保存</el-radio-button>
          <el-radio-button value="create">另存为新版本</el-radio-button>
        </el-radio-group>
        <p class="version-note">{{store.scope.host}} / {{store.scope.project}} · {{overwrite ? '覆盖原文件，保留文件名。' : '每日从 0001 起编号，保留原文件。'}}</p>
      </template>
      <el-radio-group v-else v-model="mode" class="save-mode" @change="select()">
        <el-radio-button value="create">新建独立方案</el-radio-button><el-radio-button value="update" :disabled="!editable.length">更新已有方案</el-radio-button>
      </el-radio-group>
      <el-form-item v-if="!store.scope && mode==='update'" label="目标方案" required><el-select filterable :model-value="target?.id" placeholder="选择要更新的档案" @change="id => select(editable.find(p => p.id === id))"><el-option v-for="p in editable" :key="p.id" :value="p.id" :label="p.name+' · '+p.id"/></el-select></el-form-item>
      <el-form-item label="方案名称" required><el-input v-model="form.name" maxlength="128" placeholder="例如：办公室工作站 · 日常开发" /></el-form-item>
      <div v-if="fields.length" class="tags"><el-form-item v-for="d in fields" :key="d.key" :label="d.label"><el-select v-model="form[d.key]" multiple filterable allow-create default-first-option collapse-tags collapse-tags-tooltip placeholder="不限，可输入"><el-option v-for="v in d.options" :key="v" :label="v" :value="v"/></el-select></el-form-item></div>
      <el-form-item label="用途说明"><el-input v-model="form.description" maxlength="500" placeholder="可选"/></el-form-item>
      <details v-if="!store.scope && mode==='create'"><summary>自定义文件编号（默认自动生成）</summary><el-input v-model.trim="form.id" maxlength="64" aria-label="方案文件编号"/></details>
      <div v-if="filename || store.scope" class="save-path"><span>{{store.scope && !overwrite ? '预计位置' : '保存位置'}}</span><code>{{filename || fileId + '.json'}}</code></div>
      <el-alert v-if="error" type="error" :title="error" :closable="false"/>
    </el-form>
    <template #footer><el-button :disabled="saving" @click="visible=false">取消</el-button><el-button type="primary" icon="Check" :loading="saving" :disabled="!checked.doc || !form.name.trim() || !form.id" @click="save">{{store.scope ? (overwrite ? '覆盖保存' : '保存为新版本') : target?'更新方案':'保存方案'}}</el-button></template>
  </el-dialog>
</template>
<style scoped>
.environment-box{padding:10px 14px;margin-top:10px;background:var(--df-soft);border-radius:9px;color:var(--df-muted);font-size:13px}.environment-box small{font-size:12px}
.version-note{overflow-wrap:anywhere;color:var(--df-muted);line-height:1.6}
.from-json,.save-path{display:flex;align-items:center;gap:10px;padding:12px 14px;border-radius:10px;background:var(--df-tint);color:var(--df-accent)}.from-json span{margin-left:auto;font-size:13px;}.save-mode{margin:16px 0}.tags{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.tags>*{min-width:0}.save-path{margin:12px 0;background:var(--df-soft);color:var(--df-muted);font-size:13px}.save-path span{flex:none}.save-path code{overflow-wrap:anywhere;user-select:text}summary{font-size:13px;color:var(--df-accent);cursor:pointer;margin-bottom:8px}
</style>
