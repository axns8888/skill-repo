<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useConfigStore } from '@/stores/config';
const store = useConfigStore();
const form = ref({ id: '', name: '', description: '' });
const fileInput = ref<HTMLInputElement | null>(null);
function triggerImport() { fileInput.value?.click(); }
async function onImport(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (file) await store.importHostFile(file);
  input.value = '';
}
const filtered = computed(() => {
  const q = store.hostFilter.trim().toLowerCase();
  if (!q) return store.hosts;
  return store.hosts.filter(h => [h.id, h.name, h.description, h.active_preset].some(v => String(v ?? '').toLowerCase().includes(q)));
});
async function saveCurrent() {
  const f = form.value;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(f.id)) { store.toast('主机编号需要以小写字母开头，仅含小写字母、数字、下划线或连字符', 'error'); return; }
  if (!f.name.trim()) { store.toast('请填写主机显示名称', 'error'); return; }
  await store.saveHost(f.id, f.name.trim(), f.description.trim());
  form.value = { id: '', name: '', description: '' };
}
onMounted(() => { void store.loadHosts(); });
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>主机配置档案</span><span>按主机存储整套配置，筛选后手动套用并自动备份当前配置</span></div></template>
    <el-alert type="info" show-icon :closable="false" title="主机档案独立于现役模型配置表；套用前自动备份当前配置，不会自动切换。" style="margin-bottom:14px" />
    <div class="tk-toolbar">
      <el-input v-model="store.hostFilter" placeholder="按主机编号、名称、说明或活动方案筛选" clearable style="width:360px" />
      <span class="tk-note">共 {{ filtered.length }} / {{ store.hosts.length }} 台主机</span>
      <el-button size="small" @click="triggerImport">导入档案 JSON</el-button>
      <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="onImport" />
    </div>
    <el-table :data="filtered" border size="small" row-key="id">
      <el-table-column label="主机编号" width="180"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="显示名称" width="200"><template #default="{ row }">{{ row.name }}</template></el-table-column>
      <el-table-column label="说明" min-width="240"><template #default="{ row }"><span class="tk-note">{{ row.description }}</span></template></el-table-column>
      <el-table-column label="活动方案" width="150"><template #default="{ row }"><code>{{ row.active_preset }}</code></template></el-table-column>
      <el-table-column label="规模" width="150"><template #default="{ row }">{{ row.models_count }} 模型 / {{ row.scenarios_count }} 场景</template></el-table-column>
      <el-table-column label="更新时间" width="190"><template #default="{ row }">{{ row.updated_at }}</template></el-table-column>
      <el-table-column label="操作" width="250"><template #default="{ row }"><div class="tk-actions"><el-button size="small" type="primary" plain :disabled="store.busy" @click="store.applyHost(row.id)">套用</el-button><el-button size="small" plain @click="store.exportHost(row.id)">导出</el-button><el-popconfirm title="删除该主机档案？" @confirm="store.deleteHost(row.id)"><template #reference><el-button size="small" type="danger" plain>删除</el-button></template></el-popconfirm></div></template></el-table-column>
    </el-table>
    <div class="tk-add" style="border-top:0">
      <span>另存当前草稿为主机档案</span>
      <el-input v-model="form.id" placeholder="主机编号，例如 pc-office" style="width:200px" />
      <el-input v-model="form.name" placeholder="显示名称" style="width:180px" />
      <el-input v-model="form.description" placeholder="用途说明" style="width:240px" />
      <el-button type="primary" :disabled="store.busy || !store.doc" @click="saveCurrent">保存主机档案</el-button>
    </div>
  </el-card>
</template>
