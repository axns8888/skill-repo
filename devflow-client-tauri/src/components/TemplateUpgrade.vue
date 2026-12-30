<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { isTauri } from '@tauri-apps/api/core';
import { ElMessageBox } from 'element-plus';
import { configApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import { reviewTemplate, templateBlock } from '@/lib/template-upgrade.mjs';

const props = defineProps<{ disabled?: boolean }>();
const store = useConfigStore(), editor = useJsonEditor();
// 旧开发服务按磁盘工作副本比较，不接受当前草稿，不能用于工作台。
const desktop = isTauri();
const blocked = computed(() => !desktop ? '请在桌面客户端检查模板更新。' : templateBlock(store, editor) ||
  (props.disabled ? '正在处理其他操作或查看只读快照，暂不能比较草稿。' : ''));
const source = ref('personal');
const label = computed(() => source.value === 'personal' ? '常用模板' : '通用模板');
const open = ref(false), busy = ref(''), error = ref(''), stale = ref(false);
const review = shallowRef<Awaited<ReturnType<typeof reviewTemplate>> | null>(null);
const filter = ref('all'), selected = ref<string[]>([]);
const rows = computed(() => review.value?.rows ?? []);
const missing = computed(() => rows.value.filter(row => row.missing).map(row => row.key));
const categories = computed(() => {
  const options = new Map<string, {label: string; count: number}>();
  for (const row of rows.value) {
    const item = options.get(row.kind) ?? {label: row.kindLabel, count: 0};
    item.count++;
    options.set(row.kind, item);
  }
  return [...options].map(([kind, item]) => ({ kind, ...item }));
});
const shown = computed(() => rows.value.filter(row => filter.value === 'all' || filter.value === row.kind ||
  (filter.value === 'selected' && selected.value.includes(row.key))));

let generation = 0;
function invalidate(message = '') {
  generation++;
  review.value = null; selected.value = []; filter.value = 'all';
  error.value = message; busy.value = ''; stale.value = false;
}
watch([source, blocked, () => store.doc, () => store.scopeId, () => store.versionId, () => store.versionRevision,
  () => store.revision, () => store.projectOrigin], () => {
  if (open.value) invalidate('工作范围或草稿已变化，请重新检查。');
}, { flush: 'sync', deep: true });
watch(open, value => { if (!value) invalidate(); }, { flush: 'sync' });
onBeforeUnmount(() => invalidate());

async function check() {
  if (busy.value || blocked.value) return;
  invalidate();
  const id = generation;
  open.value = true; busy.value = 'preview';
  try {
    const next = await reviewTemplate({ api: configApi, source: source.value,
      currentDraft: () => id === generation && !blocked.value ? store.doc : null,
      replaceDraft: store.replaceDraft });
    if (id !== generation) return;
    review.value = next; selected.value = [...missing.value];
  } catch (e) {
    if (id === generation) error.value = (e as Error).message;
  } finally { if (id === generation) busy.value = ''; }
}

async function confirmChanges(changes: {field: string}[], total: number) {
  const fields = changes.slice(0, 3).map(row => row.field).join('、');
  try {
    await ElMessageBox.confirm(`已选 ${total} 项，其中 ${changes.length} 项不是补缺，将用模板值替换草稿中的对应设置：${fields}${changes.length > 3 ? '等' : ''}。仅修改草稿，不会保存或部署。`,
      '确认修改草稿？', { type: 'warning', confirmButtonText: '确认更新草稿', cancelButtonText: '取消', closeOnClickModal: false });
    return true;
  } catch { return false; }
}
async function apply() {
  if (busy.value || blocked.value || stale.value || !review.value || !selected.value.length) return;
  const id = generation;
  busy.value = 'apply'; error.value = '';
  try {
    if (await review.value.apply(selected.value, confirmChanges)) {
      open.value = false;
      store.toast('已更新模型草稿，尚未保存或部署。', 'success');
    }
  } catch (e) {
    if (id !== generation) return;
    error.value = (e as Error).message;
    stale.value = !(e as { canEditSelection?: boolean }).canEditSelection;
  } finally { if (id === generation) busy.value = ''; }
}

const promptOpen = ref(false), copying = ref(false);
const prompt = computed(() => {
  const value = store.state?.upgradePrompt;
  return typeof value === 'string' && value.trim() ? value : '';
});
async function copyPrompt() {
  if (!prompt.value || copying.value) return;
  copying.value = true;
  try {
    await navigator.clipboard.writeText(prompt.value);
    store.toast('已复制升级提示词。', 'success');
  } catch { store.toast('复制失败，请手动选择提示词并复制。', 'warning'); }
  finally { copying.value = false; }
}
</script>

<template>
  <section class="df-panel upgrade-bar">
    <div>
      <h2>模板与升级</h2>
      <p class="hint">{{ blocked || '仅更新模型草稿，不写入本机或项目，不记录同步。' }}</p>
    </div>
    <div class="df-actions">
      <el-select v-model="source" aria-label="对照模板" class="choice" :disabled="!!busy || open || !desktop">
        <el-option label="常用模板" value="personal" />
        <el-option label="通用模板" value="generic" />
      </el-select>
      <el-button icon="Files" :disabled="!!blocked || !!busy" @click="check">检查模板更新</el-button>
      <el-button icon="Document" @click="promptOpen = true">升级提示词</el-button>
    </div>
  </section>

  <el-dialog v-model="open" title="模板差异" width="min(970px, 95vw)" append-to-body :close-on-click-modal="false">
    <div class="df-actions">
      <strong>{{ label }}</strong>
      <span v-if="review" class="hint">技能版本：{{ review.version }}　内容摘要：{{ review.digest.slice(0, 12) || '未知' }}　客户端基线：{{ review.baselineLabel }}</span>
      <el-button link type="primary" :disabled="!!blocked || !!busy" :loading="busy === 'preview'" @click="check">重新检查</el-button>
    </div>
    <p class="hint">默认只选缺失项。已有路由、继承设置、活动方案和配置版本不覆盖；基线来自客户端，不代表项目已同步。</p>
    <el-alert v-if="review?.readOnly" type="warning" :title="review.readOnly" :closable="false" />
    <div v-if="rows.length" class="df-actions filters">
      <el-select v-model="filter" aria-label="差异筛选" class="filter">
        <el-option :label="`全部差异（${rows.length}）`" value="all" />
        <el-option :label="`已选项（${selected.length}）`" value="selected" />
        <el-option v-for="item in categories" :key="item.kind" :label="`${item.label}（${item.count}）`" :value="item.kind" />
      </el-select>
      <el-button :disabled="!!busy || stale || !missing.length" @click="selected = [...missing]">只选缺失项</el-button>
      <el-button :disabled="!!busy || stale || !selected.length" @click="selected = []">清空选择</el-button>
    </div>
    <el-checkbox-group v-if="shown.length" v-model="selected" :disabled="!!busy || stale" class="changes" aria-label="要应用的模板差异" @change="error = ''">
      <div v-for="row in shown" :key="row.key" class="change">
        <div class="df-actions">
          <el-checkbox :value="row.key" :disabled="!!row.reason">{{ row.field }}</el-checkbox>
          <span :class="{ warning: row.kind === 'conflict' }">{{ row.kindLabel }}</span>
          <span v-if="row.reason">{{ row.reason }}</span>
        </div>
        <dl>
          <div><dt>上次基线</dt><dd>{{ row.previous }}</dd></div>
          <div><dt>当前草稿</dt><dd>{{ row.current }}</dd></div>
          <div><dt>模板值</dt><dd>{{ row.incoming }}</dd></div>
        </dl>
      </div>
    </el-checkbox-group>
    <p v-else-if="review" class="hint">{{ rows.length ? '此筛选下暂无差异。' : '未返回可更新的差异，不代表已记录同步。' }}</p>
    <template #footer>
      <p v-if="blocked || error" role="alert" class="error">{{ blocked || error }}</p>
      <div class="df-actions footer">
        <span v-if="review" role="status">全部分类共选 {{ selected.length }} 项</span>
        <el-button @click="open = false">关闭</el-button>
        <el-button type="primary" :loading="busy === 'apply'" :disabled="!!blocked || !!busy || stale || !selected.length" @click="apply">应用所选到草稿</el-button>
      </div>
    </template>
  </el-dialog>

  <el-dialog v-model="promptOpen" title="项目升级提示词" width="min(780px, 95vw)" append-to-body>
    <p class="hint">{{ prompt ? '仅查看或复制，不执行升级。请先核对提示词中的项目范围和授权。' : '当前客户端未提供升级提示词。' }}</p>
    <el-input v-if="prompt" type="textarea" aria-label="项目升级提示词原文" :model-value="prompt" :rows="14" readonly spellcheck="false" />
    <template #footer>
      <div class="df-actions footer">
        <el-button @click="promptOpen = false">关闭</el-button>
        <el-button type="primary" icon="CopyDocument" :loading="copying" :disabled="!prompt" @click="copyPrompt">复制提示词</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.upgrade-bar { display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:12px; padding:16px 20px; }
.upgrade-bar h2 { margin:0; font-size:16px; font-weight:600; }
.hint, .changes, .footer, .error { font-size:13px; color:var(--df-muted); line-height:1.6; overflow-wrap:anywhere; }
.hint { margin:6px 0; } .upgrade-bar .hint { margin-bottom:0; }
.choice { width:132px; } .filter { width:174px; } .filters { margin:14px 0; }
.changes { max-height:42vh; overflow:auto; border-block:1px solid var(--df-line); }
.change { padding:10px 8px; } .change + .change { border-top:1px solid var(--df-line); }
.change:has(.is-checked) { background:var(--df-tint); }
.change .el-checkbox { max-width:100%; margin-right:6px; white-space:normal; height:auto; min-height:32px; }
.change :deep(.el-checkbox__label) { color:var(--df-ink); overflow-wrap:anywhere; }
.warning { color:var(--df-amber); } .error { margin:0 0 8px; color:var(--df-danger); text-align:left; }
dl { margin:4px 0 0; display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }
dd { margin:2px 0; white-space:pre-wrap; color:var(--df-ink); }
.footer { justify-content:flex-end; } .footer span { margin-right:auto; }
@media (max-width:680px) { dl { grid-template-columns:1fr; gap:6px; } .footer span { width:100%; text-align:left; } }
</style>
