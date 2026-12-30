<script setup lang="ts">
import { Check, Delete, Download, Edit, Plus, Promotion, Search, Upload } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import { computed, onMounted, ref, watch } from 'vue';
import type { ProfileSummary } from '@/types/config';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import SaveProfileDialog from '@/components/SaveProfileDialog.vue';
import ProfileLocation from '@/components/ProfileLocation.vue';
import { useRouter } from 'vue-router';
import { profileApi } from '@/api/client';

const store = useConfigStore();
const selected = ref('');
const editor = useJsonEditor(), router = useRouter();
const saver = ref<InstanceType<typeof SaveProfileDialog>>();
const lastSaved = ref<ProfileSummary | null>(null);
function saved(row: ProfileSummary) {
  lastSaved.value = row; selected.value = row.id;
  if (!filtered.value.some(p => p.id === row.id)) resetFilters();
}
async function editJson(row: ProfileSummary) {
  if (row.id.includes('+') && !store.scope) {
    if ((store.dirty || editor.unsaved) && !await confirmAction('切换版本范围？','切换将丢弃未保存的编辑，是否继续？','切换并打开')) return;
    const [host,project] = row.id.split('+');
    try { await store.switchScope({host,project}); editor.clear(); await store.openVersion(row.id); }
    catch(e) { store.toast((e as Error).message,'error');return; }
  }
  const scope = store.scope;
  if (store.scope && row.id !== store.versionId) {
    if (store.dirty || editor.unsaved) { if (!await confirmAction('切换方案？','将载入方案中的模型和环境设置，丢弃未保存修改。','确认切换')) return; }
    try {
      if (row.id.includes('+')) await store.openVersion(row.id);
      else { const {profile}=await profileApi.get(row.id);store.loadAsNew(profile.config,profile.environment); }
      editor.clear();
    } catch(e) { store.toast((e as Error).message,'error');return; }
  }
  if (editor.unsaved && !await confirmAction('替换编辑器内容？','尚未保存的 JSON 将被替换。需要保留时请先保存为方案。','继续打开')) return;
  try {
    const {profile, file, revision} = await profileApi.get(row.id);
    if (scope !== store.scope) return;
    if (!revision || !file) throw Error('缺少方案路径或修订号，请更新客户端并刷新');
    editor.bind({...row, environment:profile.environment, name:profile.name, description:profile.description, hosts:profile.hosts, projects:profile.projects, states:profile.states, file,revision}, JSON.stringify(profile.config,null,2));
    await router.push('/advanced');
  } catch (e) { store.toast('读取方案失败：'+(e as Error).message,'error'); }
}
// 仅在当前窗口会话保留筛选，项目范围互不借用，也不写入模型表。
const filterKey = 'devflow.profile.filters.v1:' + store.scopeId;
function readFilters() {
  try { const data=JSON.parse(sessionStorage.getItem(filterKey) || '{}');
    const value=(k:string,max:number)=>typeof data?.[k]==='string' && data[k].length<=max ? data[k] : '';
    return {keyword:value('keyword',256),hosts:value('hosts',64),projects:value('projects',64)};
  } catch { return {keyword:'',hosts:'',projects:''}; }
}
const initial = readFilters();
const keyword = ref(initial.keyword);
const filters = ref({ hosts: initial.hosts, projects: initial.projects });
watch([keyword,filters],()=>{
  try {if (!keyword.value && !filters.value.hosts && !filters.value.projects) sessionStorage.removeItem(filterKey);
    else if(keyword.value.length<=256)sessionStorage.setItem(filterKey,JSON.stringify({keyword:keyword.value,...filters.value}));
    else sessionStorage.removeItem(filterKey);
  } catch { /* 禁用会话存储时仅保留本页状态 */ }
},{deep:true,flush:'sync'});
const dimensions = computed(() => [
  { key: 'hosts', label: '主机', values: store.knownHosts },
  { key: 'projects', label: '项目', values: store.knownProjects },
] as const);
function formatTime(v?: string) { if (!v) return ''; const d = new Date(v); if (Number.isNaN(d.getTime())) return String(v).slice(0, 16); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
const isVersion = (row: ProfileSummary) => row.id.includes('+');
const filterFields = computed(() => store.scope ? [] : dimensions.value);
const library = computed(() => {
  const scope = store.scope;
  if (!scope) return store.profiles;
  const { host, project } = scope;
  const versions: ProfileSummary[] = [], legacy: ProfileSummary[] = [];
  for (const row of store.profiles) {
    if (isVersion(row)) {
      if (row.id.startsWith(`${host}+${project}+`) && row.hosts?.includes(host) && row.projects?.includes(project)) versions.push(row);
    } else if ((!row.hosts?.length || row.hosts.includes(host)) && (!row.projects?.length || row.projects.includes(project))) {
      legacy.push(row);
    }
  }
  versions.sort((a,b) => b.id.localeCompare(a.id));
  return [...versions, ...legacy];
});
const latest = computed(() => store.scope ? library.value.find(isVersion)?.id : undefined);
const activeId = computed(() => store.currentProfile?.id ?? '');
const activeRow = computed(() => activeId.value ? store.profiles.find(p => p.id === activeId.value) ?? null : null);
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return library.value.filter(row => {
    const values = [row.id, row.name, row.file, row.description, row.active_preset, ...dimensions.value.flatMap(d => row[d.key] ?? [])];
    if (q && !values.some(value => value?.toLowerCase().includes(q))) return false;
    return filterFields.value.every(({ key }) => {
      const value = filters.value[key];
      const tags = row[key] ?? [];
      return !value || !tags.length || (value !== '__generic__' && tags.includes(value));
    });
  });
});
function resetFilters() {
  keyword.value = '';
  filters.value = { hosts: '', projects: '' };
}
async function confirmAction(title: string, message: string, confirmButtonText: string) {
  return ElMessageBox.confirm(message, title, { type: 'warning', confirmButtonText, cancelButtonText: '取消' }).then(() => true, () => false);
}
async function loadDraft(row: ProfileSummary) {
  const scope = store.scope;
  if (!scope || store.busy) return;
  if ((store.dirty || editor.unsaved) && !await confirmAction('替换草稿和编辑器内容？', `载入 ${row.id}.json 将丢弃未保存的模型草稿和编辑器修改，不会写入本机配置。`, '载入草稿')) return;
  if (scope !== store.scope || store.busy) return;
  try {
    if (isVersion(row)) await store.openVersion(row.id);
    else {
      const { profile } = await profileApi.get(row.id);
      if (scope !== store.scope || store.busy) return;
      store.loadAsNew(profile.config,profile.environment);
    }
    if (scope !== store.scope) return;
    editor.clear();
    selected.value = row.id;
  } catch (e) { store.toast('载入失败：' + (e as Error).message, 'error'); }
}
async function apply(row: ProfileSummary) {
  if (store.scope) return;
  const warning = store.dirty ? '未保存的草稿将丢失。' : '';
  if (await confirmAction('应用配置方案', `应用「${row.name}」（${row.id}）只替换本机模型表并自动备份。环境参数请走“项目接入”。${warning}`, '确认应用')) {
    if (!store.scope) await store.applyProfile(row.id);
  }
}
const protectedRow = (row: ProfileSummary) => row.id === store.versionId || row.id === editor.profile?.id || row.id === store.currentProfile?.id || (store.scope && row.id === latest.value);
const isActive = (row: ProfileSummary) => row.id === activeId.value;
async function remove(row: ProfileSummary) {
  const scope = store.scope;
  if (protectedRow(row)) return;
  if (await confirmAction('删除配置方案', `确定删除「${row.name}」（${row.id}）？此操作无法撤销。`, '删除') && scope === store.scope && !protectedRow(row)) await store.deleteProfile(row.id);
}

const fileInput = ref<HTMLInputElement | null>(null);
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || store.scope) return;
  if (await confirmAction('导入方案', `将导入「${file.name}」。仅限普通方案，同编号普通方案会被覆盖，版本文件不可导入。`, '确认导入') && !store.scope) await store.importProfileFile(file);
}
const dialog = ref(false), saving = ref(false);
function makeForm(row?: ProfileSummary) {
  return {
    id: row?.id ?? '', name: row?.name ?? '', description: row?.description ?? '',
    hosts: [...(row?.hosts ?? [])], projects: [...(row?.projects ?? [])], states: [...(row?.states ?? [])]
  };
}
const form = ref(makeForm());
function normalizeTags(values: string[]) {
  return [...new Set(values.flatMap(value => value.split(/[,，]+/).map(part => part.trim())).filter(Boolean))];
}
function openForm(row: ProfileSummary) {
  if (store.scope || isVersion(row)) return;
  form.value = makeForm(row);
  dialog.value = true;
}
async function save() {
  if (store.scope || saving.value) return;
  const { id, name, description } = form.value;
  const hosts = normalizeTags(form.value.hosts);
  const projects = normalizeTags(form.value.projects);
  const states = form.value.states;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) return store.toast('编号需以小写字母开头，限 64 位小写字母、数字、下划线或连字符', 'error');
  if (!name.trim()) return store.toast('请填写方案名称', 'error');
  saving.value = true;
  try {
    if (!await store.updateProfileMeta(id, name.trim(), description.trim(), hosts, projects, states)) return;
    dialog.value = false;
    selected.value = id;
    if (!filtered.value.some(row => row.id === id)) resetFilters();
  } finally { saving.value = false; }
}

const exportDialog = ref(false), exportId = ref(''), exportProject = ref('');
const exportPreview = ref<Awaited<ReturnType<typeof profileApi.exportPreview>> | null>(null);
function openExport(id: string) { exportId.value = id; exportProject.value = store.state?.project ?? ''; exportPreview.value = null; exportDialog.value = true; }
const previewing = ref(false);
const exporting = ref(false);
watch(exportProject, () => { exportPreview.value = null; });
async function previewExport() {
  if (previewing.value || !exportProject.value.trim() || exporting.value) return;
  const project = exportProject.value.trim(), id = exportId.value;
  exportPreview.value = null;
  previewing.value = true;
  try {
    const preview = await profileApi.exportPreview(id, project);
    if (id === exportId.value && project === exportProject.value.trim()) exportPreview.value = preview;
  } catch (e) {
    store.toast('目标项目预览失败：' + (e as Error).message, 'error');
  } finally { previewing.value = false; }
}
async function confirmExport() {
  if (store.scope || !exportPreview.value || exporting.value) return;
  exporting.value = true;
  try {
    if (await store.exportToProject(exportId.value, exportProject.value.trim(), exportPreview.value.revision,exportPreview.value.environmentRevision,exportPreview.value.profile.revision)) exportDialog.value = false;
  } finally { exporting.value = false; }
}
watch(() => store.scope, () => {
  selected.value = ''; lastSaved.value = null;
  dialog.value = false; exportDialog.value = false;
});
onMounted(() => { void store.loadCatalog(); });
</script>

<template>
  <section class="df-page profiles">
    <header class="df-heading">
      <div><h1>配置方案</h1><p v-if="store.scope">载入只替换草稿。可覆盖保存或另存为新版本，不改写本机配置。</p><p v-else>编辑 JSON 不会切换配置。只有确认应用方案后，才会替换当前配置。</p></div>
      <div class="df-actions">
        <el-button v-if="!store.scope" :icon="Upload" @click="fileInput?.click()">导入方案</el-button>
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImport" />
        <el-button :type="editor.hasBuffer ? 'default' : 'primary'" :icon="Plus" :disabled="store.busy || !store.doc" @click="saver?.open('draft')">{{store.scope ? '保存草稿版本' : '保存模型草稿为方案'}}</el-button>
        <el-button v-if="editor.hasBuffer" type="primary" icon="Document" @click="saver?.open('editor',editor.profile ?? undefined)">保存编辑器 JSON</el-button>
      </div>
    </header>
    <SaveProfileDialog ref="saver" @saved="saved"/>
    <section class="df-panel active-profile">
      <div class="library-heading"><strong>当前应用</strong><span>{{ store.scope ? '当前范围的已加载版本' : '当前本机配置关联的方案' }}</span></div>
      <template v-if="activeRow">
        <div class="active-body">
          <span class="badge" aria-hidden="true">{{ activeRow.name.slice(0,1) }}</span>
          <div class="active-main"><strong>{{ activeRow.name }}</strong><code>{{ activeRow.id }}</code><span>{{ activeRow.description || '暂无说明' }}</span></div>
          <div class="active-stats"><span>活动预设 <b>{{ activeRow.active_preset || '未指定' }}</b></span><span>模型 <b>{{ activeRow.models_count }}</b></span><span>场景 <b>{{ activeRow.scenarios_count }}</b></span><span v-if="activeRow.updated_at">更新于 {{ formatTime(activeRow.updated_at) }}</span></div>
          <div class="df-actions">
            <el-button v-if="!store.scope" type="primary" :icon="Promotion" :disabled="store.busy" @click="apply(activeRow)">重新应用</el-button>
            <el-button :icon="Edit" :disabled="store.busy" @click="editJson(activeRow)">编辑 JSON</el-button>
          </div>
        </div>
        <p v-if="store.currentProfile && !store.currentProfile.exact" class="hint">当前配置与该方案内容有差异，点「重新应用」或保存更新以同步。</p>
        <ProfileLocation :path="activeRow.file || ''" :id="activeRow.id"/>
      </template>
      <div v-else class="active-empty"><strong>未关联配置方案</strong><span>当前配置来自本机草稿或历史文件。从下方方案库确认应用，或先保存为方案后再关联。</span><el-button type="primary" :icon="Plus" :disabled="store.busy || !store.doc" @click="saver?.open('draft')">{{store.scope ? '保存草稿版本' : '保存模型草稿为方案'}}</el-button></div>
    </section>
    <div class="df-panel directory-card">
      <div class="library-heading"><strong>方案文件夹</strong><el-button text icon="Refresh" @click="store.loadProfiles()">刷新文件</el-button></div>
      <ProfileLocation :path="store.profileDir"/>
      <div v-if="editor.hasBuffer" class="draft-line"><span>{{editor.unsaved?'尚未落盘的 JSON 已保留':('编辑器：'+editor.profile?.name)}}</span><el-button link type="primary" @click="router.push('/advanced')">返回编辑器</el-button></div>
      <template v-if="lastSaved && store.profiles.some(p=>p.id===lastSaved?.id)"><strong>刚刚保存 · {{lastSaved.name}}</strong><ProfileLocation :path="lastSaved.file || ''" :id="lastSaved.id"/></template>
    </div>
    <div class="df-panel filters" :class="{ scoped: store.scope }">
      <el-input v-model="keyword" clearable :prefix-icon="Search" aria-label="搜索方案" placeholder="搜索名称、文件名、路径或标签" />
      <el-select v-for="d in filterFields" :key="d.key" v-model="filters[d.key]" filterable clearable :aria-label="`筛选${d.label}`" :placeholder="`全部${d.label}`">
        <el-option :label="`不限${d.label}的方案`" value="__generic__" />
        <el-option v-for="value in d.values" :key="value" :label="value" :value="value" />
      </el-select>
      <el-button text @click="resetFilters">重置</el-button>
    </div>
    <div class="library-heading"><strong>方案库 · {{ filtered.length }} / {{ library.length }}</strong><span>筛选结果包含通用方案</span></div>
    <div v-if="filtered.length" class="library">
      <article v-for="row in filtered" :key="row.id" class="df-panel profile" :class="{ selected: row.id === selected, active: isActive(row) }">
        <button type="button" class="pick" :aria-pressed="row.id === selected" @click="selected = row.id === selected ? '' : row.id">
          <span class="title"><span class="badge" aria-hidden="true">{{ row.name.slice(0,1) }}</span><strong>{{ row.name }}</strong><span v-if="row.id === activeId" class="indicator is-active"><el-icon><Check /></el-icon>当前应用</span><span v-else class="indicator"><el-icon v-if="row.id === selected"><Check /></el-icon>{{ row.id === selected ? '已选中' : '选择' }}</span></span>
          <span v-if="isVersion(row)" class="version-info">
            <el-tag size="small" :type="row.id === latest ? 'success' : 'info'">{{row.id === latest ? '最新版本' : store.scope ? '历史版本' : '版本'}}</el-tag>
            <el-tag v-if="row.id === store.versionId" size="small">当前版本</el-tag>
            <span v-if="!store.scope">请切换到对应主机和项目后再保存</span>
          </span>
          <span v-else-if="store.scope" class="version-info">普通方案 · 载入后仅可另存为新版本</span>
          <code :title="row.id">{{ row.id }}</code>
          <span class="version-info" v-if="row.hasDsh || row.hasBrowser"><el-tag v-if="row.hasDsh" size="small">DSH 期望值</el-tag> <el-tag v-if="row.hasBrowser" type="success" size="small">浏览器设置</el-tag></span>
          <span class="description">{{ row.description || '暂无说明' }}</span>
          <span class="stats"><span>模型 <b>{{ row.models_count }}</b></span><span>场景 <b>{{ row.scenarios_count }}</b></span><span>预设 <b>{{ row.presets_count }}</b></span></span>
          <span class="attribute"><span>活动预设</span><span>{{ row.active_preset || '未指定' }}</span></span>
          <span v-if="dimensions.every(d => !row[d.key]?.length)" class="attribute"><span>适用范围</span><span>通用方案</span></span>
          <span v-for="d in dimensions.filter(dim => row[dim.key]?.length)" :key="d.key" class="attribute"><span>{{ d.label }}</span><span>{{ row[d.key]?.join('、') || '不限' }}</span></span>
        </button>
        <ProfileLocation :path="row.file || ''" :id="row.id" :compact="selected !== row.id"/>
        <div class="footer">
          <span v-if="row.updated_at">更新于 {{ formatTime(row.updated_at) }}</span>
          <div class="df-actions">
            <el-button v-if="store.scope" type="primary" :plain="selected !== row.id" :disabled="store.busy" @click="loadDraft(row)">载入草稿</el-button>
            <el-button v-else type="primary" :plain="selected !== row.id" :disabled="store.busy" @click="apply(row)">{{ isActive(row) ? '重新应用' : '应用方案' }}</el-button>
            <el-button :icon="Edit" :disabled="store.busy" @click="editJson(row)">编辑 JSON</el-button>
            <el-dropdown trigger="click" placement="bottom-end">
              <el-button>更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item icon="Promotion" @click="router.push({path:'/deploy',query:{profile:row.id}})">项目接入</el-dropdown-item>
                  <el-dropdown-item v-if="!store.scope && !isVersion(row)" :icon="Edit" @click="openForm(row)">编辑名称与标签</el-dropdown-item>
                  <el-dropdown-item v-if="!store.scope && !isVersion(row) && editor.hasBuffer" icon="Document" @click="saver?.open('editor', row)">用编辑器 JSON 更新本方案</el-dropdown-item>
                  <el-dropdown-item :icon="Download" @click="store.exportProfile(row.id)">导出文件（JSON）</el-dropdown-item>
                  <el-dropdown-item v-if="!store.scope" :icon="Promotion" @click="openExport(row.id)">仅导出配置文件</el-dropdown-item>
                  <el-dropdown-item v-if="!protectedRow(row)" divided :icon="Delete" style="color: var(--el-color-danger)" @click="remove(row)">删除方案</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>
      </article>
    </div>
    <el-empty v-else class="df-panel" :description="library.length ? '未找到匹配的方案' : store.scope ? '当前范围暂无方案，可保存草稿为首个版本' : `还没有配置方案，可导入文件或另存当前草稿`">
      <el-button v-if="library.length" @click="resetFilters">清空筛选</el-button>
    </el-empty>
    <el-dialog v-model="dialog" title="编辑方案信息" width="560px" top="5vh" :close-on-click-modal="false">
      <p class="hint">只修改名称和标签，不改变配置内容。</p>
      <el-form label-position="top" :disabled="saving" @submit.prevent="save">
        <el-form-item label="方案编号" required><el-input v-model="form.id" maxlength="64" placeholder="以小写字母开头，例如 office-dev" disabled /></el-form-item>
        <el-form-item label="方案名称" required><el-input v-model="form.name" maxlength="128" /></el-form-item>
        <el-form-item label="用途说明"><el-input v-model="form.description" type="textarea" :rows="2" maxlength="500" /></el-form-item>
        <el-form-item v-for="d in dimensions" :key="d.key" :label="`适用${d.label}`">
          <el-select v-model="form[d.key]" multiple filterable allow-create default-first-option placeholder="可多选或输入新标签，留空不限">
            <el-option v-for="value in d.values" :key="value" :label="value" :value="value" />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer><el-button @click="dialog = false">取消</el-button><el-button type="primary" :loading="saving" :disabled="store.busy" @click="save">保存修改</el-button></template>
    </el-dialog>
    <el-dialog v-model="exportDialog" title="导出方案到项目" width="580px">
      <p class="hint">只导出模型表与附带的环境文件，不建立项目关联。完整初始化或更新请用“项目接入”。</p>
      <el-input v-model="exportProject" aria-label="目标项目根目录" placeholder="目标项目根目录绝对路径" :disabled="exporting" @keyup.enter="previewExport" />
      <div v-if="exportPreview" class="target">
        <strong>{{ exportPreview.exists ? '将备份并覆盖' : '将新建' }}</strong><code>{{ exportPreview.target }}</code>
        <template v-if="exportPreview.environmentTarget"><strong>{{exportPreview.environmentExists?'将备份并覆盖项目环境':'将新建项目环境'}}</strong><code>{{exportPreview.environmentTarget}}</code></template>
      </div>
      <template #footer>
        <el-button @click="exportDialog = false">取消</el-button>
        <el-button :loading="previewing" :disabled="!exportProject.trim() || exporting" @click="previewExport">预览目标文件</el-button>
        <el-button type="primary" :loading="exporting" :disabled="!exportPreview" @click="confirmExport">确认写入</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.filters.scoped { grid-template-columns: minmax(0, 1fr) auto; }
.version-info { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0; color:var(--df-muted); font-size:13px; }
.active-profile { padding: 16px 18px; margin-bottom: 16px; border-color: var(--el-color-primary-light-7); background: var(--df-tint); }
.active-profile .library-heading { margin-bottom: 12px; }
.active-profile .library-heading span { color: var(--df-muted); }
.active-body { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.active-main { display: grid; gap: 3px; min-width: 180px; flex: 1 1 220px; }
.active-main strong { font-size: 17px; }
.active-main code, .active-main span { font-size: 13px; color: var(--df-muted); }
.active-stats { display: flex; gap: 14px; flex-wrap: wrap; font-size: 13px; color: var(--df-muted); }
.active-stats b { color: var(--df-ink); }
.active-empty { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 13px; color: var(--df-muted); }
.active-empty strong { color: var(--df-ink); font-size: 15px; }
.indicator.is-active { background: var(--df-good-bg); color: var(--df-good); }
.directory-card{display:grid;gap:10px;padding:12px 18px;grid-template-columns:minmax(0,1fr)}.directory-card .library-heading,.draft-line{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0}.draft-line{font-size:13px;color:var(--df-accent)}.profile :deep(.location:not(.compact)){margin:0 14px 12px}
.profiles { color: var(--df-ink); container-type: inline-size; }
.filters { display: grid; grid-template-columns: minmax(210px, 1.65fr) repeat(2, minmax(0, 1fr)) auto; align-items: center; gap: 10px; padding: 16px; }
.library-heading, .title, .indicator, .stats, .footer { display: flex; align-items: center; gap: 10px; }
.library-heading { margin-bottom: -6px; }
.library-heading strong { font-size: 16px; color: var(--df-ink); }
.library { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 320px), 1fr)); gap: 14px; align-items: stretch; }
.profile {display:flex;flex-direction:column;min-width: 0; transition: border-color .15s; }
.profile.active { border-color: var(--df-accent); background: var(--df-tint); }
.profile:hover { border-color: var(--df-accent); }
.profile.selected { border-color: var(--df-accent); box-shadow: 0 0 0 1px var(--df-accent); }
.pick { display: block; width: 100%; padding: 14px 16px; color: inherit; text-align: left; cursor: pointer; background: transparent; border: 0; border-radius: inherit; font: inherit; overflow-wrap: anywhere; }
.pick:focus-visible { outline: 2px solid var(--df-accent); outline-offset: -3px; }
.title { justify-content: space-between; margin-bottom: 5px; }
.badge {display:grid;place-items:center;width:34px;height:34px;border-radius:10px;background:var(--df-tint);color:var(--df-accent);font-weight:700;flex:none;} .profile:nth-child(3n+2) .badge {background:var(--df-good-bg);color:var(--df-good);} .profile:nth-child(3n) .badge{background:var(--df-violet-bg);color:var(--df-violet);} .title strong {flex:1;min-width:0;font-size: 17px; line-height: 24px; }
.library-heading, .indicator, .stats, .attribute, code, .footer, .hint { font-size: 13px; color: var(--df-muted); }
.indicator { flex-shrink: 0; gap: 4px; padding: 4px 9px; border-radius: 6px; background: var(--df-soft); }
.selected .indicator { background: var(--df-tint); color: var(--df-accent); }
.pick code, .description { display: block; }
.description { margin: 6px 0 10px; line-height: 20px; color: var(--df-muted); white-space: pre-wrap; }
.stats { padding: 10px 12px; border-radius: 8px; background: var(--df-soft); justify-content: space-between; margin-bottom: 10px; }
.selected .stats{background:var(--df-surface)}.stats b { margin-left: 3px; font-size: 16px; color: var(--df-ink); }
.attribute { display: grid; grid-template-columns: 68px minmax(0, 1fr); line-height: 24px; }
.attribute span:last-child { color: var(--df-ink); }
.profile:not(.selected) :is(.title strong, .pick code, .description, .attribute span:last-child) { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.footer {margin-top:auto; flex-wrap: wrap; justify-content: space-between; border-top: 1px solid var(--df-line); padding: 10px 14px; }
.footer > span { user-select: none; }
.footer .df-actions { margin-left: auto; }
.footer .el-button { margin: 0; padding-inline: 12px; }
.hint { margin: 0 0 20px; line-height: 1.6; }
.target { display: grid; gap: 8px; padding: 16px; margin-top: 16px; background: var(--df-soft); border-radius: 8px; overflow-wrap: anywhere; }
</style>
