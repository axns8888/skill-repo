<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
const store = useConfigStore();
const form = ref({ id: '', name: '', description: '', hosts: '' });
const fileInput = ref<HTMLInputElement | null>(null);
function triggerImport() { fileInput.value?.click(); }
const hostSelect = ref('');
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
  await store.saveProfile(f.id, f.name.trim(), f.description.trim(), splitHosts(f.hosts));
  form.value = { id: '', name: '', description: '', hosts: '' };
}
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await store.importProfileFile(file);
  input.value = '';
}
onMounted(() => { void store.loadProfiles(); });
watch(hostSelect, () => { void store.loadProfiles(hostSelect.value || undefined); });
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
      <el-input v-model="keyword" placeholder="按编号、名称、说明筛选" clearable style="width:300px" />
      <el-button size="small" @click="triggerImport">导入方案 JSON</el-button>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImport" />
      <span class="tk-note">共 {{ filtered.length }} / {{ store.profiles.length }} 份方案</span>
    </div>
    <el-table :data="filtered" border size="small" row-key="id">
      <el-table-column label="方案编号" width="170"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="方案名称" width="180"><template #default="{ row }">{{ row.name }}</template></el-table-column>
      <el-table-column label="适用主机" width="220"><template #default="{ row }"><el-tag v-for="h in (row.hosts ?? [])" :key="h" size="small" style="margin-right:4px">{{ h }}</el-tag><span v-if="!(row.hosts ?? []).length" class="tk-note">通用（不限主机）</span></template></el-table-column>
      <el-table-column label="说明" min-width="220"><template #default="{ row }"><span class="tk-note">{{ row.description }}</span></template></el-table-column>
      <el-table-column label="活动方案" width="140"><template #default="{ row }"><code>{{ row.active_preset }}</code></template></el-table-column>
      <el-table-column label="规模" width="140"><template #default="{ row }">{{ row.models_count }} 模型 / {{ row.scenarios_count }} 场景</template></el-table-column>
      <el-table-column label="更新时间" width="180"><template #default="{ row }">{{ row.updated_at }}</template></el-table-column>
      <el-table-column label="操作" width="240"><template #default="{ row }"><div class="tk-actions"><el-button size="small" type="primary" plain :disabled="store.busy" @click="store.applyProfile(row.id)">套用</el-button><el-button size="small" plain @click="store.exportProfile(row.id)">导出</el-button><el-popconfirm title="删除该配置方案？" @confirm="store.deleteProfile(row.id)"><template #reference><el-button size="small" type="danger" plain>删除</el-button></template></el-popconfirm></div></template></el-table-column>
    </el-table>
    <div class="tk-add" style="border-top:0">
      <span>另存当前草稿为方案</span>
      <el-input v-model="form.id" placeholder="方案编号，例如 office-fast" style="width:180px" />
      <el-input v-model="form.name" placeholder="方案名称" style="width:160px" />
      <el-input v-model="form.hosts" placeholder="适用主机，多个用逗号分隔，留空为通用" style="width:250px" />
      <el-input v-model="form.description" placeholder="用途说明" style="width:200px" />
      <el-button type="primary" :disabled="store.busy || !store.doc" @click="saveCurrent">保存配置方案</el-button>
    </div>
  </el-card>
</template>
