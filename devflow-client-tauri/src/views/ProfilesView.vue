<script setup lang="ts">
import { VideoPlay, Edit, Download, Promotion, Delete } from '@element-plus/icons-vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
import { profileApi } from '@/api/client';
const store = useConfigStore();
const form = ref({ id: '', name: '', description: '', hosts: '', projects: '', states: '' });
const fileInput = ref<HTMLInputElement | null>(null);
const exportDialog = ref(false), exportId = ref(''), exportProject = ref('');
const exportPreview = ref<{ target: string; exists: boolean; revision: string } | null>(null);
const editDialog = ref(false), editId = ref('');
const editForm = ref({ name: '', description: '', hosts: '', projects: '', states: '' });
const hostSelect = ref(''), projectSelect = ref(''), stateSelect = ref(''), keyword = ref('');
function splitTags(text: string): string[] { return text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean); }
const joinTags = (tags?: string[]) => (tags ?? []).join(', ');
function formatTime(v?: string) { if (!v) return ''; const d = new Date(v); if (Number.isNaN(d.getTime())) return String(v).slice(0, 16); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return store.profiles.filter(p => (!q || [p.id, p.name, p.description, p.active_preset, ...(p.hosts ?? []), ...(p.projects ?? []), ...(p.states ?? [])].some(v => String(v ?? '').toLowerCase().includes(q)))
    && (!hostSelect.value || hostSelect.value === '__generic__' ? (hostSelect.value === '__generic__' ? !(p.hosts ?? []).length : true) : !(p.hosts ?? []).length || (p.hosts ?? []).includes(hostSelect.value))
    && (!projectSelect.value || projectSelect.value === '__generic__' ? (projectSelect.value === '__generic__' ? !(p.projects ?? []).length : true) : !(p.projects ?? []).length || (p.projects ?? []).includes(projectSelect.value))
    && (!stateSelect.value || stateSelect.value === '__generic__' ? (stateSelect.value === '__generic__' ? !(p.states ?? []).length : true) : !(p.states ?? []).length || (p.states ?? []).includes(stateSelect.value)));
});
function triggerImport() { fileInput.value?.click(); }
function openEdit(row: any) {
  editId.value = row.id;
  editForm.value = { name: row.name ?? '', description: row.description ?? '', hosts: joinTags(row.hosts), projects: joinTags(row.projects), states: joinTags(row.states) };
  editDialog.value = true;
}
async function saveEdit() {
  const f = editForm.value;
  if (!f.name.trim()) { store.toast('请填写方案名称', 'error'); return; }
  const ok = await store.updateProfileMeta(editId.value, f.name.trim(), f.description.trim(), splitTags(f.hosts), splitTags(f.projects), splitTags(f.states));
  if (ok) editDialog.value = false;
}
function openExport(id: string) { exportId.value = id; exportProject.value = store.state?.project ?? ''; exportPreview.value = null; exportDialog.value = true; }
async function previewExport() { try { exportPreview.value = await profileApi.exportPreview(exportId.value, exportProject.value.trim()); } catch (e) { exportPreview.value = null; store.toast('目标项目预览失败：' + (e as Error).message, 'error'); } }
async function confirmExport() { if (!exportPreview.value) return; const ok = await store.exportToProject(exportId.value, exportProject.value.trim(), exportPreview.value.revision); if (ok) exportDialog.value = false; }
async function saveCurrent() {
  const f = form.value;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(f.id)) { store.toast('方案编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符', 'error'); return; }
  if (!f.name.trim()) { store.toast('请填写方案名称', 'error'); return; }
  await store.saveProfile(f.id, f.name.trim(), f.description.trim(), splitTags(f.hosts), splitTags(f.projects), splitTags(f.states));
  form.value = { id: '', name: '', description: '', hosts: '', projects: '', states: '' };
}
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement;
  if (input.files?.[0]) await store.importProfileFile(input.files[0]);
  input.value = '';
}
onMounted(() => { void store.loadCatalog(); });
watch([hostSelect, projectSelect, stateSelect], () => { void store.loadProfiles({ host: hostSelect.value || undefined, project: projectSelect.value || undefined, state: stateSelect.value || undefined }); });
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>配置方案</span><span class="tk-note">一份方案可绑定多台主机、多个项目与状态；留空即通用</span></div></template>
    <div class="tk-toolbar">
      <el-select v-model="hostSelect" placeholder="按主机筛选" clearable style="width:190px"><el-option label="全部主机" value="" /><el-option label="通用（不限主机）" value="__generic__" /><el-option v-for="h in store.knownHosts" :key="h" :label="h" :value="h" /></el-select>
      <el-select v-model="projectSelect" placeholder="按项目筛选" clearable style="width:190px"><el-option label="全部项目" value="" /><el-option label="通用（不限项目）" value="__generic__" /><el-option v-for="p in store.knownProjects" :key="p" :label="p" :value="p" /></el-select>
      <el-select v-model="stateSelect" placeholder="按状态筛选" clearable style="width:190px"><el-option label="全部状态" value="" /><el-option label="通用（不限状态）" value="__generic__" /><el-option v-for="s in store.knownStates" :key="s" :label="s" :value="s" /></el-select>
      <el-input v-model="keyword" placeholder="按编号、名称、说明筛选" clearable style="width:230px" />
      <el-button size="small" @click="triggerImport">导入方案 JSON</el-button>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImport" />
      <span class="spacer" />
      <span class="tk-note">共 {{ filtered.length }} / {{ store.profiles.length }} 份方案</span>
    </div>
    <el-table class="tk-data-table" :data="filtered" border size="small" row-key="id">
      <el-table-column label="方案编号" width="160"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="名称与说明" min-width="230"><template #default="{ row }"><div class="tk-stack-cell"><strong>{{ row.name }}</strong><small>{{ row.description }}</small></div></template></el-table-column>
      <el-table-column label="适用主机 / 项目 / 状态" width="270"><template #default="{ row }"><div class="tk-tag-row"><el-tag v-for="h in (row.hosts ?? [])" :key="'h' + h" size="small" type="primary" plain>{{ h }}</el-tag><el-tag v-for="p in (row.projects ?? [])" :key="'p' + p" size="small" type="success" plain>{{ p }}</el-tag><el-tag v-for="s in (row.states ?? [])" :key="'s' + s" size="small" type="warning" plain>{{ s }}</el-tag><span v-if="!(row.hosts ?? []).length && !(row.projects ?? []).length && !(row.states ?? []).length" class="tk-note">通用（不限）</span></div></template></el-table-column>
      <el-table-column label="活动方案" width="130"><template #default="{ row }"><code>{{ row.active_preset }}</code></template></el-table-column>
      <el-table-column label="规模" width="125"><template #default="{ row }">{{ row.models_count }} / {{ row.scenarios_count }}</template></el-table-column>
      <el-table-column label="更新时间" width="165"><template #default="{ row }">{{ formatTime(row.updated_at) }}</template></el-table-column>
      <el-table-column label="操作" width="220" class-name="tk-action-column" label-class-name="tk-action-column"><template #default="{ row }"><div class="tk-table-actions"><el-tooltip content="套用方案" placement="top"><el-button class="tk-table-action--run" :icon="VideoPlay" :disabled="store.busy" @click="store.applyProfile(row.id)" /></el-tooltip><el-tooltip content="编辑" placement="top"><el-button class="tk-table-action--edit" :icon="Edit" @click="openEdit(row)" /></el-tooltip><el-tooltip content="导出 JSON" placement="top"><el-button class="tk-table-action--view" :icon="Download" @click="store.exportProfile(row.id)" /></el-tooltip><el-tooltip content="导出到项目" placement="top"><el-button class="tk-table-action--ops" :icon="Promotion" @click="openExport(row.id)" /></el-tooltip><el-popconfirm title="删除该配置方案？" @confirm="store.deleteProfile(row.id)"><template #reference><el-tooltip content="删除" placement="top"><el-button class="tk-table-action--del" :icon="Delete" /></el-tooltip></template></el-popconfirm></div></template></el-table-column>
    </el-table>
    <div class="tk-add" style="border-top:0">
      <span>另存当前草稿为方案</span>
      <el-input v-model="form.id" placeholder="方案编号" style="width:150px" />
      <el-input v-model="form.name" placeholder="方案名称" style="width:150px" />
      <el-select multiple filterable allow-create default-first-option :model-value="splitTags(form.hosts)" @change="v => form.hosts = v.join(', ')" placeholder="主机标签" style="width:165px"><el-option v-for="h in store.knownHosts" :key="h" :label="h" :value="h" /></el-select>
      <el-select multiple filterable allow-create default-first-option :model-value="splitTags(form.projects)" @change="v => form.projects = v.join(', ')" placeholder="项目标签" style="width:165px"><el-option v-for="p in store.knownProjects" :key="p" :label="p" :value="p" /></el-select>
      <el-select multiple filterable allow-create default-first-option :model-value="splitTags(form.states)" @change="v => form.states = v.join(', ')" placeholder="状态标签" style="width:150px"><el-option v-for="s in store.knownStates" :key="s" :label="s" :value="s" /></el-select>
      <el-input v-model="form.description" placeholder="用途说明" style="width:180px" />
      <el-button type="primary" :disabled="store.busy || !store.doc" @click="saveCurrent">保存方案</el-button>
    </div>
  </el-card>
  <el-dialog v-model="editDialog" title="编辑方案名称与标签" width="640px">
    <p class="tk-note">仅更新名称、说明与适用标签；配置内容保持不变。</p>
    <div class="tk-form-grid">
      <label class="tk-form-item"><span>方案名称</span><el-input v-model="editForm.name" maxlength="128" /></label>
      <label class="tk-form-item"><span>说明</span><el-input v-model="editForm.description" maxlength="500" /></label>
      <label class="tk-form-item"><span>主机标签（逗号分隔）</span><el-select multiple filterable allow-create default-first-option :model-value="splitTags(editForm.hosts)" @change="v => editForm.hosts = v.join(', ')" placeholder="主机标签，可多选或新建" style="width:100%"><el-option v-for="h in store.knownHosts" :key="h" :label="h" :value="h" /></el-select></label>
      <label class="tk-form-item"><span>项目标签（逗号分隔）</span><el-select multiple filterable allow-create default-first-option :model-value="splitTags(editForm.projects)" @change="v => editForm.projects = v.join(', ')" placeholder="项目标签，可多选或新建" style="width:100%"><el-option v-for="p in store.knownProjects" :key="p" :label="p" :value="p" /></el-select></label>
      <label class="tk-form-item wide"><span>状态标签（逗号分隔）</span><el-select multiple filterable allow-create default-first-option :model-value="splitTags(editForm.states)" @change="v => editForm.states = v.join(', ')" placeholder="状态标签，可多选或新建" style="width:100%"><el-option v-for="s in store.knownStates" :key="s" :label="s" :value="s" /></el-select></label>
    </div>
    <template #footer><el-button @click="editDialog = false">取消</el-button><el-button type="primary" @click="saveEdit">保存修改</el-button></template>
  </el-dialog>
  <el-dialog v-model="exportDialog" title="导出配置方案到指定项目" width="620px">
    <p class="tk-note">输入目标项目的绝对路径；客户端按项目现有模型表规则定位目标文件，仅写入该路径，覆盖前自动备份旧表。</p>
    <el-input v-model="exportProject" placeholder="目标项目根目录绝对路径" style="margin-bottom:12px" />
    <el-button size="small" @click="previewExport">预览目标文件</el-button>
    <div v-if="exportPreview" style="margin-top:12px">
      <p><strong>目标文件：</strong><code>{{ exportPreview.target }}</code></p>
      <p class="tk-note">{{ exportPreview.exists ? '目标模型表已存在，覆盖前将自动备份到客户端备份目录。' : '目标项目尚无模型表，将新建该文件。' }}</p>
    </div>
    <template #footer><el-button @click="exportDialog = false">取消</el-button><el-button type="primary" :disabled="!exportPreview" @click="confirmExport">确认写入</el-button></template>
  </el-dialog>
</template>
