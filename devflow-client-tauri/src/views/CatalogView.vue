<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Edit, Delete } from '@element-plus/icons-vue';
import { useConfigStore } from '@/stores/config';
import type { CatalogKind } from '@/types/config';
const store = useConfigStore();
const kind = ref<CatalogKind>('hosts');
const form = ref({ id: '', name: '', description: '' });
const editing = ref(false);
const tabs = [
  { key: 'hosts', label: '主机' },
  { key: 'projects', label: '项目' },
  { key: 'states', label: '项目状态' }
];
const rows = computed(() => store.catalog[kind.value] ?? []);
function formatTime(v?: string) { if (!v) return ''; const d = new Date(v); if (Number.isNaN(d.getTime())) return String(v).slice(0, 16); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
function changeKind(next: CatalogKind) { kind.value = next; editing.value = false; form.value = { id: '', name: '', description: '' }; }
function edit(row: any) { editing.value = true; form.value = { id: row.id, name: row.name, description: row.description ?? '' }; }
function reset() { editing.value = false; form.value = { id: '', name: '', description: '' }; }
async function save() {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(form.value.id)) { store.toast('编号需以小写字母开头，仅含小写字母、数字、下划线或连字符', 'error'); return; }
  if (!form.value.name.trim()) { store.toast('请填写名称', 'error'); return; }
  if (await store.saveCatalogItem(kind.value, form.value.id, form.value.name, form.value.description)) reset();
}
onMounted(() => { void store.loadCatalog(); });
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>主机与项目基础档案</span><span class="tk-note">维护主机、项目与项目状态，供配置方案筛选与分配引用</span></div></template>
    <el-tabs :model-value="kind" @tab-change="changeKind">
      <el-tab-pane v-for="t in tabs" :key="t.key" :label="t.label" :name="t.key" />
    </el-tabs>
    <el-table class="tk-data-table" :data="rows" border size="small" row-key="id">
      <el-table-column label="编号" width="180"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="名称" width="260"><template #default="{ row }"><strong>{{ row.name }}</strong></template></el-table-column>
      <el-table-column label="说明" min-width="280" show-overflow-tooltip><template #default="{ row }"><span class="tk-note">{{ row.description }}</span></template></el-table-column>
      <el-table-column label="更新时间" width="165"><template #default="{ row }">{{ formatTime(row.updated_at) }}</template></el-table-column>
      <el-table-column label="操作" width="160" class-name="tk-action-column" label-class-name="tk-action-column"><template #default="{ row }"><div class="tk-table-actions"><el-tooltip content="编辑" placement="top"><el-button class="tk-table-action--edit" :icon="Edit" @click="edit(row)" /></el-tooltip><el-popconfirm title="删除该基础档案？" @confirm="store.deleteCatalogItem(kind, row.id)"><template #reference><el-tooltip content="删除" placement="top"><el-button class="tk-table-action--del" :icon="Delete" /></el-tooltip></template></el-popconfirm></div></template></el-table-column>
    </el-table>
    <div class="tk-add">
      <span>{{ editing ? '编辑' : '新增' }}{{ tabs.find(t => t.key === kind)?.label }}</span>
      <el-input v-model="form.id" :disabled="editing" placeholder="编号，例如 pc-office" style="width:190px" />
      <el-input v-model="form.name" placeholder="显示名称" style="width:190px" />
      <el-input v-model="form.description" placeholder="说明" style="width:260px" />
      <el-button type="primary" @click="save">保存</el-button>
      <el-button v-if="editing" @click="reset">取消</el-button>
    </div>
  </el-card>
</template>
