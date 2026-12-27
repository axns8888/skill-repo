<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Delete, Edit, Folder, Monitor, Plus, Search } from '@element-plus/icons-vue';
import { useConfigStore } from '@/stores/config';
import type { CatalogItem, CatalogKind } from '@/types/config';

const store = useConfigStore();
const tabs = [
  { key: 'hosts', label: '主机', icon: Monitor, example: 'pc-office' },
  { key: 'projects', label: '项目', icon: Folder, example: 'web-app' },
] as const;
const kind = ref<CatalogKind>('hosts');
const tab = computed(() => tabs.find(item => item.key === kind.value)!);
const keyword = ref('');
const selected = ref('');
const rows = computed(() => store.catalog[kind.value] ?? []);
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase();
  return rows.value.filter(item => !q || [item.name, item.id, item.description].some(value => value?.toLowerCase().includes(q)));
});
const current = computed(() => filtered.value.find(row => row.id === selected.value) ?? filtered.value[0]);
const related = computed(() => {
  const id = current.value?.id;
  return id ? store.profiles.filter(row => row[kind.value]?.includes(id)) : [];
});
const dialog = ref(false);
const saving = ref(false);
const editing = ref(false);
const form = ref({ id: '', name: '', description: '' });
function formatTime(v?: string) { if (!v) return ''; const d = new Date(v); if (Number.isNaN(d.getTime())) return String(v).slice(0, 16); const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }

function changeKind(next: CatalogKind) {
  if (next === kind.value) return;
  kind.value = next;
  selected.value = keyword.value = '';
}
function openForm(item?: CatalogItem) {
  editing.value = !!item;
  form.value = { id: item?.id ?? '', name: item?.name ?? '', description: item?.description ?? '' };
  dialog.value = true;
}
async function save() {
  if (saving.value) return;
  const { id, name, description } = form.value;
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(id)) return store.toast('编号需以小写字母开头，限 64 位小写字母、数字、下划线或连字符', 'error');
  if (!editing.value && rows.value.some(row => row.id === id)) return store.toast('该编号已存在，请更换编号或编辑原档案', 'error');
  if (!name.trim()) return store.toast('请填写名称', 'error');
  saving.value = true;
  try {
    if (await store.saveCatalogItem(kind.value, id, name, description)) {
      dialog.value = false;
      if (!filtered.value.some(row => row.id === id)) keyword.value = '';
      selected.value = id;
    }
  } finally { saving.value = false; }
}
onMounted(() => { void store.loadCatalog(); });
</script>

<template>
  <section class="df-page catalog">
    <header class="df-heading">
      <div><h1>主机与项目</h1><p>维护主机和项目，供顶栏切换和方案关联。</p></div>
      <el-button type="primary" :icon="Plus" @click="openForm()">新增{{ tab.label }}</el-button>
    </header>
    <div class="df-panel directory">
      <div class="tools">
        <div class="categories" role="group" aria-label="档案类型">
          <button v-for="item in tabs" :key="item.key" type="button" :aria-pressed="kind === item.key" @click="changeKind(item.key)">
            <el-icon><component :is="item.icon" /></el-icon>{{ item.label }} <span>{{ store.catalog[item.key]?.length ?? 0 }}</span>
          </button>
        </div>
        <el-input v-model="keyword" :prefix-icon="Search" clearable placeholder="搜索名称、编号或说明" aria-label="搜索档案" />
      </div>
      <div v-if="current" class="split">
        <div class="records" :aria-label="`${tab.label}列表`" role="group">
          <button v-for="row in filtered" :key="row.id" type="button" :aria-pressed="current.id === row.id" @click="selected = row.id">
            <span class="identity"><strong>{{ row.name }}</strong><code>{{ row.id }}</code></span>
            <span class="summary">{{ row.description || `暂无说明` }}</span>
            <el-icon><ArrowRight /></el-icon>
          </button>
        </div>
        <aside :key="current.id" class="details">
          <span class="df-kicker">{{ tab.label }}详情</span>
          <h2>{{ current.name }}</h2>
          <code>{{ current.id }}</code>
          <p>{{ current.description || `暂无说明` }}</p>
          <span class="updated">更新于 {{ formatTime(current.updated_at) || `未知时间` }}</span>
          <div class="df-actions">
            <el-button :icon="Edit" @click="openForm(current)">编辑</el-button>
            <el-popconfirm :title="`确定删除${tab.label}「${current.name}」（${current.id}）？`" width="280" confirm-button-text="删除" confirm-button-type="danger" cancel-button-text="取消" @confirm="store.deleteCatalogItem(kind, current.id)">
              <template #reference><el-button :icon="Delete" type="danger" text :disabled="related.length>0 || (kind==='hosts' && current.id===store.scope?.host) || (kind==='projects' && current.id===store.scope?.project)" :title="related.length?'请先解除配置方案关联':'不能删除当前选中的主机或项目'">删除</el-button></template>
            </el-popconfirm>
          </div>
          <h3>直接关联的配置方案 · {{ related.length }}</h3>
          <div v-for="profile in related" :key="profile.id" class="relation"><strong>{{ profile.name }}</strong><code>{{ profile.id }}</code></div>
          <span v-if="!related.length" class="updated">暂无方案指定此{{ tab.label }}</span>
        </aside>
      </div>
      <el-empty v-else :description="keyword.trim() ? `未找到匹配的${tab.label}` : `还没有${tab.label}档案`">
        <el-button v-if="keyword.trim()" @click="keyword = ``">清除搜索</el-button>
      </el-empty>
    </div>
    <el-dialog v-model="dialog" :title="(editing ? `编辑` : `新增`) + tab.label" width="500px" :close-on-click-modal="false">
      <el-form label-position="top" :disabled="saving" @submit.prevent="save">
        <el-form-item label="编号" required><el-input v-model="form.id" :disabled="editing" maxlength="64" :placeholder="`例如 ${tab.example}`" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="form.description" type="textarea" :rows="3" placeholder="用途或适用范围（选填）" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="dialog = false">取消</el-button><el-button type="primary" :loading="saving" @click="save">保存{{ tab.label }}</el-button></template>
    </el-dialog>
  </section>
</template>

<style scoped>
.catalog { container-type: inline-size; color: var(--df-ink); }
.directory { overflow: clip; }
.tools, .categories, .categories button { display: flex; align-items: center; gap: 8px; }
.tools { justify-content: space-between; flex-wrap: wrap; padding: 16px 20px; border-bottom: 1px solid var(--df-line); }
.tools .el-input { width: min(100%, 250px); }
button:not(.el-button) { font: inherit; border: none; background: transparent; cursor: pointer; color: var(--df-muted); }
button:not(.el-button):hover { background: var(--df-soft); color: var(--df-ink); }
button:not(.el-button):focus-visible { outline: 2px solid var(--df-accent); outline-offset: -3px; }
.categories button { padding: 9px 12px; border-radius: 8px; }
.categories span, .updated, code, .summary { font-size: 13px; color: var(--df-muted); }
.catalog button[aria-pressed="true"] { background: var(--df-tint); color: var(--df-accent); font-weight: 600; }
.split { display: grid; grid-template-columns: minmax(0, 1.65fr) minmax(300px, 1fr); align-items: start; }
.records { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 14px; min-width: 0; }
.records button { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; align-items: center; text-align: left; gap: 14px; padding: 15px; border-radius: 10px; box-shadow: inset 0 0 0 1px var(--df-line); }
.records button[aria-pressed="true"] { box-shadow: inset 0 0 0 1px var(--df-accent); }
.identity { display: grid; min-width: 0; gap: 5px; color: var(--df-ink); }
.identity > *, .summary { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 400; }
.identity strong { font-weight: 600; font-size: 15px; }
.details { position: sticky; top: 0; padding: 24px; border-left: 1px solid var(--df-line); overflow-wrap: anywhere; }
.details h2 { margin: 12px 0 4px; font-size: 19px; }
.details p { white-space: pre-wrap; line-height: 1.65; margin: 16px 0 8px; }
.df-actions { margin: 20px 0; }
.details h3 { margin: 0 0 12px; padding-top: 20px; border-top: 1px solid var(--df-line); font-size: 14px; }
.relation { display: grid; gap: 4px; padding: 10px 0; }
@container (max-width: 880px) {
  .records button { grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  .summary { grid-row: 2; }
  .records .el-icon { grid-area: 1 / 2 / 3; }
}
</style>
