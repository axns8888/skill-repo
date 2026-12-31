<script setup>
import { ref, computed, reactive, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import Sortable from 'sortablejs';
import { api } from '../lib/api.js';

const items = ref([]), revision = ref('missing'), loading = ref(false), saving = ref(false), error = ref(''), query = ref('');
const listRef = ref(null), dialog = ref(false), expanded = ref(new Set());
function toggleExpanded(id) { const next = new Set(expanded.value); if (next.has(id)) next.delete(id); else next.add(id); expanded.value = next; }
function detailLines(text = '') { return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean); }
const form = reactive({ id: '', title: '', description: '', detail: '' });
let sortable = null;

const visible = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return items.value;
  return items.value.filter(i => (i.title + ' ' + i.description + ' ' + i.detail).toLowerCase().includes(q));
});
const pinnedCount = computed(() => items.value.filter(i => i.pinned).length);
function fmt(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false });
}
async function load() {
  loading.value = true; error.value = '';
  try { const r = await api.promptLoad(); items.value = r.items ?? []; revision.value = r.revision ?? 'missing'; }
  catch (e) { error.value = e.message; }
  finally { loading.value = false; }
}
async function persist(next) {
  saving.value = true; error.value = '';
  try {
    const r = await api.promptSave(next, revision.value);
    items.value = r.items ?? []; revision.value = r.revision ?? 'missing';
  } catch (e) {
    error.value = e.message;
    if (String(e.message).includes('CONFLICT')) { ElMessage.warning('提示词已在其他窗口修改，已重新读取'); await load(); }
  } finally { saving.value = false; }
}
function openForm(row) {
  form.id = row?.id ?? ''; form.title = row?.title ?? '';
  form.description = row?.description ?? ''; form.detail = row?.detail ?? '';
  dialog.value = true;
}
async function saveForm() {
  if (!form.title.trim()) { ElMessage.warning('请填写标题'); return; }
  const old = items.value.find(i => i.id === form.id);
  const entry = { ...(old ?? {}), title: form.title, description: form.description, detail: form.detail };
  if (form.id) entry.id = form.id;
  const next = form.id ? items.value.map(i => i.id === form.id ? entry : i) : [...items.value, entry];
  await persist(next);
  dialog.value = false;
  ElMessage.success('已保存');
}
async function remove(row) {
  try { await ElMessageBox.confirm('确认删除提示词「' + row.title + '」？', '删除提示词', { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' }); }
  catch { return; }
  await persist(items.value.filter(i => i.id !== row.id));
}
async function togglePin(row) {
  await persist(items.value.map(i => i.id === row.id ? { ...i, pinned: !i.pinned } : i));
}
async function quickUpgrade() {
  const row = items.value.find(i => i.id === 'p-builtin-upgrade');
  if (!row) { ElMessage.warning('未找到「更新后快速生效」提示词，可新建后置顶'); return; }
  try { await navigator.clipboard.writeText(row.detail); ElMessage.success('已复制「更新后快速生效」提示词，粘贴到 DSH 会话执行即可'); }
  catch { openForm(row); }
}
async function copyDetail(row) {
  try { await navigator.clipboard.writeText(row.detail || row.title); ElMessage.success('已复制详情'); }
  catch { ElMessage.warning('无法访问剪贴板'); }
}
function installSortable() {
  if (!listRef.value) return;
  sortable = Sortable.create(listRef.value, {
    draggable: '.prompt-row', handle: '.order-grip', animation: 140, ghostClass: 'order-ghost', forceFallback: true,
    disabled: !!query.value.trim(),
    onEnd({ oldIndex, newIndex, item }) {
      const from = items.value[oldIndex], to = items.value[newIndex];
      if (from?.pinned !== to?.pinned && oldIndex !== newIndex) { ElMessage.warning('置顶提示词与普通提示词分区排序'); nextTick(() => sortable?.sync()); return; }
      const next = [...items.value];
      const [moved] = next.splice(oldIndex, 1);
      next.splice(newIndex, 0, moved);
      persist(next);
    }
  });
}
onMounted(async () => { await load(); await nextTick(); installSortable(); });
onBeforeUnmount(() => sortable?.destroy());
</script>

<template>
  <div>
    <div class="panel">
      <div class="panel-head"><h2>提示词</h2><span class="note">升级后让 DevFlow 与客户端快速生效，也可保存常用提示词；数据位于外置用户目录，随配置迁移</span></div>
      <div class="panel-body">
        <div class="toolbar">
          <el-button type="success" :disabled="loading || saving" @click="quickUpgrade">更新后快速生效 · 复制提示词</el-button>
          <el-button type="primary" :disabled="saving" @click="openForm(null)">新建提示词</el-button>
          <el-button :disabled="loading" @click="load">刷新</el-button>
          <el-input v-model="query" placeholder="搜索标题、描述或详情" clearable style="width:280px" @input="sortable?.option('disabled', !!query.trim())"/>
          <span class="counter">共 {{ items.length }} 条 · 置顶 {{ pinnedCount }} 条</span>
        </div>
        <div v-if="error" class="status error">{{ error }}</div>
      </div>
    </div>
    <div class="panel prompt-panel">
      <div class="panel-body">
        <div ref="listRef" class="prompt-list">
          <div v-for="row in visible" :key="row.id" class="prompt-row" :data-order-id="row.id" :class="{ 'is-pinned': row.pinned }">
            <div class="grip-col"><span class="order-grip" title="拖拽排序" aria-label="拖拽排序">⋮⋮</span></div>
            <div class="prompt-main">
              <div class="card-head">
                <strong class="card-title">{{ row.title }}</strong>
                <span v-if="row.pinned" class="pin-badge">置顶</span>
              </div>
              <p v-if="row.description" class="card-desc">{{ row.description }}</p>
              <div class="card-meta">
                <span>创建 {{ fmt(row.createdAt) }}</span>
                <span class="meta-dot">·</span>
                <span>更新 {{ fmt(row.updatedAt) }}</span>
              </div>
              <div v-if="expanded.has(row.id) && detailLines(row.detail).length" class="detail-block">
                <div class="detail-label">提示词详情</div>
                <div class="detail-steps">
                  <div v-for="(line, i) in detailLines(row.detail)" :key="i" class="detail-line">
                    <span class="step-index">{{ String(i + 1).padStart(2, '0') }}</span>
                    <span class="step-text">{{ line.replace(/^\d+[.、)]\s*/, '') }}</span>
                  </div>
                </div>
              </div>
              <button v-else-if="detailLines(row.detail).length" type="button" class="expand-link" @click="toggleExpanded(row.id)">展开详情（{{ detailLines(row.detail).length }} 行）</button>
              <button v-else-if="expanded.has(row.id)" type="button" class="expand-link" @click="toggleExpanded(row.id)">收起详情</button>
            </div>
            <div class="card-actions">
              <el-button link size="small" :disabled="saving" @click="togglePin(row)">{{ row.pinned ? '取消置顶' : '置顶' }}</el-button>
              <el-button link size="small" @click="copyDetail(row)">复制</el-button>
              <el-button link size="small" @click="openForm(row)">编辑</el-button>
              <el-button link size="small" type="danger" :disabled="saving" @click="remove(row)">删除</el-button>
            </div>
          </div>
          <el-empty v-if="!visible.length" description="暂无提示词" :image-size="66"/>
        </div>
      </div>
    </div>
    <el-dialog v-model="dialog" :title="form.id ? '编辑提示词' : '新建提示词'" width="min(720px,95vw)" append-to-body>
      <div class="field"><span>标题</span><el-input v-model="form.title" maxlength="200" show-word-limit placeholder="例如：升级后让客户端快速生效"/></div>
      <div class="field top"><span>描述</span><el-input v-model="form.description" type="textarea" :rows="2" maxlength="1000" show-word-limit placeholder="说明用途与适用场景"/></div>
      <div class="field top"><span>详情</span><el-input v-model="form.detail" type="textarea" :rows="10" maxlength="65536" show-word-limit placeholder="提示词正文"/></div>
      <template #footer><el-button @click="dialog=false">取消</el-button><el-button type="primary" :disabled="saving" @click="saveForm">保存</el-button></template>
    </el-dialog>
  </div>
</template>

<style scoped>
.panel{margin-bottom:16px}.panel-head{display:flex;justify-content:space-between;align-items:center;gap:12px}.panel-body{padding:12px 0}
.toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.toolbar .counter{margin-left:auto;font-size:12px;color:var(--df-muted,#909399)}
.prompt-list{display:flex;flex-direction:column;gap:12px}
.prompt-row{display:grid;grid-template-columns:24px minmax(0,1fr);column-gap:10px;padding:15px 18px;border:1px solid var(--df-border,#e4e7ed);border-radius:10px;background:var(--df-card,#fff);transition:border-color .15s,box-shadow .15s;align-items:start}
.prompt-row:hover{border-color:var(--df-accent,#409eff);box-shadow:0 2px 10px rgba(0,0,0,.04)}
.prompt-row.is-pinned{border-left:3px solid var(--df-amber,#e6a23c);padding-left:16px}
.grip-col{grid-row:1 / span 2;padding-top:2px;text-align:center}.order-grip{cursor:grab;color:var(--df-muted,#909399);opacity:.45;font-size:15px;letter-spacing:-2px;user-select:none;transition:opacity .15s}.prompt-row:hover .order-grip{opacity:1}
.prompt-main{grid-column:2;min-width:0}
.card-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.card-title{font-size:15px;font-weight:600;color:var(--df-ink,#303133);line-height:1.5}
.pin-badge{font-size:11px;padding:2px 8px;border-radius:999px;background:var(--df-amber-bg,#fdf6ec);color:var(--df-amber,#e6a23c);font-weight:600}
.card-desc{margin:7px 0 0;font-size:13px;color:var(--df-muted,#606266);line-height:1.6}
.card-meta{margin-top:10px;font-size:12px;color:var(--df-muted,#909399);display:flex;gap:8px;align-items:center}.meta-dot{opacity:.5}
.detail-block{margin-top:14px;padding:14px 16px;border-radius:8px;background:var(--df-bg,#f5f7fa);border:1px solid var(--df-border,#ebeef5)}
.detail-label{font-size:12px;font-weight:600;color:var(--df-muted,#909399);margin-bottom:10px;letter-spacing:.04em}
.detail-steps{display:flex;flex-direction:column;gap:9px}
.detail-line{display:flex;gap:10px;align-items:flex-start;font-size:13px;line-height:1.7;color:var(--df-ink,#303133)}
.step-index{flex-shrink:0;min-width:22px;font-size:11px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--df-accent,#409eff);padding-top:2px}
.step-text{white-space:pre-wrap;word-break:break-word}
.expand-link{border:none;background:none;color:var(--df-accent,#409eff);font-size:12px;cursor:pointer;padding:8px 0 0}.expand-link:hover{text-decoration:underline}.expand-link.compact{padding:0;margin-left:auto}
.card-actions{grid-column:2;display:flex;align-items:center;gap:6px;justify-content:flex-end;margin-top:10px;padding-top:8px;border-top:1px solid var(--df-border,#ebeef5)}
.order-ghost{opacity:.35}.field{display:flex;align-items:center;gap:10px;margin:8px 0}.field>span{width:60px;flex-shrink:0}.field.top{align-items:flex-start}.field.top>span{padding-top:8px}
</style>
