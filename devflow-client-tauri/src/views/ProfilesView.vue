<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
import { profileApi } from '@/api/client';
const store = useConfigStore();
const form = ref({ id: '', name: '', description: '', hosts: '', projects: '', states: '' });
const fileInput = ref<HTMLInputElement | null>(null);
const exportDialog = ref(false);
const exportId = ref('');
const exportProject = ref('');
const exportPreview = ref<{ target: string; exists: boolean; revision: string } | null>(null);
function triggerImport() { fileInput.value?.click(); }
function openExport(id: string) { exportId.value = id; exportProject.value = store.state?.project ?? ''; exportPreview.value = null; exportDialog.value = true; }
async function previewExport() { try { exportPreview.value = await profileApi.exportPreview(exportId.value, exportProject.value.trim()); } catch (e) { exportPreview.value = null; store.toast('目标项目预览失败：' + (e as Error).message, 'error'); } }
async function confirmExport() { if (!exportPreview.value) return; const ok = await store.exportToProject(exportId.value, exportProject.value.trim(), exportPreview.value.revision); if (ok) exportDialog.value = false; }
const hostSelect = ref('');
const projectSelect = ref('');
const stateSelect = ref('');
const keyword = ref('');
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return store.profiles.filter(p => (!q || [p.id, p.name, p.description, p.active_preset, ...(p.hosts ?? [])].some(v => String(v ?? '').toLowerCase().includes(q)))
    && (!hostSelect.value || hostSelect.value === '__generic__' ? (hostSelect.value === '__generic__' ? !(p.hosts ?? []).length : true) : !(p.hosts ?? []).length || (p.hosts ?? []).includes(hostSelect.value)));
});
function splitHosts(text: string): string[] {
  return text.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean);
}
async function saveCurrent() {
  const f = form.value;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(f.id)) { store.toast('方案编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符', 'error'); return; }
  if (!f.name.trim()) { store.toast('请填写方案名称', 'error'); return; }
  await store.saveProfile(f.id, f.name.trim(), f.description.trim(), splitHosts(f.hosts), splitHosts(f.projects), splitHosts(f.states));
  form.value = { id: '', name: '', description: '', hosts: '', projects: '', states: '' };
}
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await store.importProfileFile(file);
  input.value = '';
}
onMounted(() => { void store.loadProfiles(); });
watch([hostSelect, projectSelect, stateSelect], () => { void store.loadProfiles({ host: hostSelect.value || undefined, project: projectSelect.value || undefined, state: stateSelect.value || undefined }); });
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>配置方案</span><span>一份方案可绑定多台主机，一台主机可保存多份方案；也可保存不绑定主机的通用方案</span></div></template>
    <el-alert type="info" show-icon :closable="false" title="方案档案独立于现役模型配置表；套用前自动备份当前配置，不会自动切换。" style="margin-bottom:14px" />
    <div class="tk-toolbar">
      <el-select v-model="hostSelect" placeholder="按主机筛选" clearable style="width:240px">
        <el-option label="全部方案" value="" />
        <el-option label="通用方案（未绑定主机）" value="__generic__" />
        <el-option v-for="h in store.knownHosts" :key="h" :label="h" :value="h" />
      </el-select>
      <el-select v-model="projectSelect" placeholder="按项目筛选" clearable style="width:210px"><el-option label="全部项目" value="" /><el-option label="通用（不限项目）" value="__generic__" /><el-option v-for="p in store.knownProjects" :key="p" :label="p" :value="p" /></el-select>
      <el-select v-model="stateSelect" placeholder="按状态筛选" clearable style="width:210px"><el-option label="全部状态" value="" /><el-option label="通用（不限状态）" value="__generic__" /><el-option v-for="s in store.knownStates" :key="s" :label="s" :value="s" /></el-select>
      <el-input v-model="keyword" placeholder="按编号、名称、说明筛选" clearable style="width:240px" />
      <el-button size="small" @click="triggerImport">导入方案 JSON</el-button>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImport" />
      <span class="tk-note">共 {{ filtered.length }} / {{ store.profiles.length }} 份方案</span>
    </div>
    <el-table :data="filtered" border size="small" row-key="id">
      <el-table-column label="方案编号" width="170"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="方案名称" width="180"><template #default="{ row }">{{ row.name }}</template></el-table-column>
      <el-table-column label="适用主机 / 项目 / 状态" width="280"><template #default="{ row }"><div><el-tag v-for="h in (row.hosts ?? [])" :key="'h' + h" size="small" type="primary" plain style="margin-right:4px">{{ h }}</el-tag><el-tag v-for="p in (row.projects ?? [])" :key="'p' + p" size="small" type="success" plain style="margin-right:4px">{{ p }}</el-tag><el-tag v-for="s in (row.states ?? [])" :key="'s' + s" size="small" type="warning" plain style="margin-right:4px">{{ s }}</el-tag><span v-if="!(row.hosts ?? []).length && !(row.projects ?? []).length && !(row.states ?? []).length" class="tk-note">通用（不限）</span></div></template></el-table-column>
      <el-table-column label="说明" min-width="220"><template #default="{ row }"><span class="tk-note">{{ row.description }}</span></template></el-table-column>
      <el-table-column label="活动方案" width="140"><template #default="{ row }"><code>{{ row.active_preset }}</code></template></el-table-column>
      <el-table-column label="规模" width="140"><template #default="{ row }">{{ row.models_count }} 模型 / {{ row.scenarios_count }} 场景</template></el-table-column>
      <el-table-column label="更新时间" width="180"><template #default="{ row }">{{ row.updated_at }}</template></el-table-column>
      <el-table-column label="操作" width="240"><template #default="{ row }"><div class="tk-actions"><el-button size="small" type="primary" plain :disabled="store.busy" @click="store.applyProfile(row.id)">套用</el-button><el-button size="small" plain @click="store.exportProfile(row.id)">导出</el-button><el-button size="small" plain @click="openExport(row.id)">导出到项目</el-button><el-popconfirm title="删除该配置方案？" @confirm="store.deleteProfile(row.id)"><template #reference><el-button size="small" type="danger" plain>删除</el-button></template></el-popconfirm></div></template></el-table-column>
    </el-table>
    <div class="tk-add" style="border-top:0">
      <span>另存当前草稿为方案</span>
      <el-input v-model="form.id" placeholder="方案编号，例如 office-fast" style="width:180px" />
      <el-input v-model="form.name" placeholder="方案名称" style="width:160px" />
      <el-input v-model="form.hosts" placeholder="主机标签，逗号分隔" style="width:190px" />
      <el-input v-model="form.projects" placeholder="项目标签，逗号分隔" style="width:190px" />
      <el-input v-model="form.states" placeholder="状态标签，逗号分隔" style="width:190px" />
      <el-input v-model="form.description" placeholder="用途说明" style="width:200px" />
      <el-button type="primary" :disabled="store.busy || !store.doc" @click="saveCurrent">保存配置方案</el-button>
    </div>
  </el-card>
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
