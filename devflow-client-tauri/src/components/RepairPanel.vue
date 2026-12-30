<script lang="ts">
// 切换页面不会取消已送达的原生写入。同一窗口中，不能提前解除正在执行的标记。
const inFlight = new Set<string>();
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { Refresh, Upload } from '@element-plus/icons-vue';
import { MAX_BYTES, validate } from '@/lib/config-engine';
import { directoryKey, isLocalPath } from '@/lib/deploy-workbench';
import type { ModelConfig } from '@/types/config';

const props = defineProps<{ project: string; disabled?: boolean; candidate?: ModelConfig }>();
const emit = defineEmits<{ repaired: []; candidate: [config: ModelConfig]; writing: [value: boolean]; pending: [value: boolean] }>();
type Summary = { preset: string; models: number };
type Source = Summary & { id: string; origin: 'history' | 'legacy'; label: string };
type Report = {
  target: string; state: 'missing' | 'invalid' | 'valid'; revision: string; currentHash: string;
  warnings: string[]; sources: Source[];
};
type Preview = Summary & { target: string; revision: string; warnings: string[]; sourceHash: string };
type Receipt = { target: string; sourceHash: string; backup: string; verified: boolean };
type Marker = { id: string; target: string; sourceHash: string; baseRevision: string };
const states = { missing: '模型表缺失', invalid: '模型表损坏或不兼容', valid: '模型表有效' };
const isTarget = (path: string) => path === '_plan/model-routing.json' || path === 'model-routing.json';
const isHash = (value: string) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const isSummary = (item: Summary) => typeof item.preset === 'string' && Number.isInteger(item.models) && item.models > 0 && item.models <= 64;
const input = ref<HTMLInputElement>();
const report = shallowRef<Report>(), preview = shallowRef<Preview>(), receipt = shallowRef<Receipt>();
const selected = ref(''), imported = shallowRef<ModelConfig>(), legacyConfirmed = ref(false);
const source = computed(() => report.value?.sources.find(item => item.id === selected.value));
const valid = computed(() => report.value?.state === 'valid');
const busy = ref(''), error = ref('');
const locked = computed(() => props.disabled || !isLocalPath(props.project) || !!busy.value);
const pending = shallowRef<Marker>(), checked = ref(false), unavailable = ref(false);
const guardKey = ref('');
let scope = 0, generation = 0;
// 确认时复用预览时捕获的快照，不重新取当前草稿、文件或环境字段。
let snapshot: { sourceId: string } | { config: ModelConfig };

function clearPreview() {
  snapshot = undefined; preview.value = undefined; legacyConfirmed.value = false; error.value = '';
}
function reset() {
  generation++; busy.value = ''; report.value = undefined; checked.value = false;
  selected.value = ''; imported.value = undefined; clearPreview();
}

// 修复不产生部署回滚记录。仅保留目录摘要、标准相对目标、修订与来源摘要，绝不保存配置。
function readMarker() {
  try {
    const raw = localStorage.getItem(guardKey.value);
    const mark: Marker = raw === null ? undefined : JSON.parse(raw);
    if (raw !== null && (!mark?.id || !isTarget(mark.target) || !isHash(mark.baseRevision) || !isHash(mark.sourceHash))) throw Error();
    pending.value = mark; unavailable.value = false;
  } catch { unavailable.value = true; }
  emit('pending', !!pending.value || unavailable.value);
}
function release(mark: Marker) {
  const key = guardKey.value;
  if (inFlight.has(key) || localStorage.getItem(key) !== JSON.stringify(mark)) throw Error();
  localStorage.removeItem(key); readMarker();
  if (pending.value || unavailable.value) throw Error();
}
watch(() => props.project, async project => {
  const id = ++scope;
  reset(); receipt.value = pending.value = undefined; guardKey.value = ''; unavailable.value = false;
  if (!isLocalPath(project)) { emit('pending', false); return; }
  emit('pending', true);
  try {
    const bytes = new TextEncoder().encode(directoryKey(project));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (id !== scope) return;
    guardKey.value = 'devflow:repair:pending:' + Array.from(digest, n => n.toString(16).padStart(2, '0')).join('');
    readMarker();
  } catch { if (id === scope) unavailable.value = true; }
}, { immediate: true, flush: 'sync' });
watch(() => props.disabled, disabled => { if (disabled) reset(); }, { flush: 'sync' });
watch(() => props.candidate, () => {
  // 载入备份期间，父页也可能切换候选，不能用迟到的读取结果替换新选择。
  if (selected.value) {
    generation++; busy.value = ''; clearPreview(); selected.value = ''; imported.value = undefined;
    error.value = '当前候选方案已变化，请重新选择来源并预览。';
  }
}, { deep: true, flush: 'sync' });
onBeforeUnmount(() => {
  scope++; generation++;
  // 父页切换范围时只解除界面忙碌态；原目录的持久标记留待重新诊断。
  if (inFlight.has(guardKey.value)) emit('writing', false);
});

function run<T>(action: string, data: object = {}) {
  return invoke<T>('project_deployment', { payload: { action, project: props.project, ...data } });
}
async function perform(label: string, failure: string, work: (active: () => boolean) => Promise<void>) {
  if (locked.value) return;
  const id = ++generation, active = () => id === generation;
  busy.value = label; error.value = '';
  try { await work(active); }
  catch { if (active()) error.value = failure; }
  finally { if (active()) busy.value = ''; }
}
function diagnose() {
  if (locked.value) return;
  reset(); receipt.value = undefined;
  return perform('诊断', '无法诊断。请检查本机目录、访问权限和项目模型表位置，再重新读取目录。', async active => {
    const result = await run<Report>('repairList');
    if (!active()) return;
    if (!isTarget(result.target) || !isHash(result.revision) || !Object.keys(states).includes(result.state)
        || !Array.isArray(result.warnings) || !Array.isArray(result.sources)
        || !result.sources.every(item => isHash(item.id) && ['history', 'legacy'].includes(item.origin) && isSummary(item))
        || new Set(result.sources.map(item => item.id)).size !== result.sources.length) throw Error();
    if (guardKey.value) readMarker();
    report.value = result;
  });
}
const occupied = computed(() => report.value?.warnings.some(item => typeof item === 'string' && item.includes('不能修复')));
const canReconcile = computed(() => !unavailable.value && !occupied.value && pending.value && report.value
  && pending.value.target === report.value.target && (report.value.state === 'missing' || isHash(report.value.currentHash)));
function reconcile() {
  if (locked.value || !checked.value || !canReconcile.value) return;
  try { release(pending.value); reset(); }
  catch { error.value = '原操作仍在执行或防重标记有变化。请等待原操作结束，再重新诊断。'; }
}

function checkedConfig(config: ModelConfig) {
  validate(config);
  if (new TextEncoder().encode(JSON.stringify(config, null, 2) + '\n').length > MAX_BYTES) throw Error();
  return config;
}
function readFile() {
  const file = input.value?.files?.[0];
  if (!file || locked.value || selected.value !== 'file') return;
  input.value.value = ''; imported.value = undefined; clearPreview();
  return perform('读取文件', '无法使用该文件。请检查文件格式、大小和模型表内容。', async active => {
    if (file.size > 192 * 1024) throw Error();
    const bytes = await file.arrayBuffer();
    if (!active()) return;
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const wrapped = Object.hasOwn(raw, 'config');
    if (!wrapped && file.size > MAX_BYTES) throw Error();
    imported.value = checkedConfig(wrapped ? raw.config : raw);
  });
}

function safeLabel(row: Source) {
  if (row.origin === 'legacy') return `旧备份 · ${row.id.slice(0, 8)}`;
  const parts = /^((?:部署|回滚)[前后]) · ([0-9T:.Z-]{24})$/.exec(row.label);
  return parts && Number.isFinite(Date.parse(parts[2]))
    ? `${parts[1]} · ${new Date(parts[2]).toLocaleString('zh-CN')}` : `部署历史 · ${row.id.slice(0, 8)}`;
}
function safePreset(preset: string) {
  return /^[a-z][a-z0-9_-]{0,63}$/.test(preset) && !/^(?:sk-|gh[pousr]_|token|secret|api[_-]?key)/i.test(preset) ? preset : '已隐藏';
}
const warnings = computed(() => {
  const items = new Set([...(report.value?.warnings ?? []), ...(preview.value?.warnings ?? [])]);
  // 重复的风险提示在确认按钮旁显示，避免误以为本次会同时覆盖多份表。
  if (selected.value) items.delete('旧备份无法证明所属项目，请单独确认来源。');
  if (preview.value) {
    items.delete('将新建缺失的模型表，先记录缺失状态。');
    items.delete('将替换损坏的模型表，先独立备份原始内容。');
  }
  return [...items].map(item => typeof item === 'string' && /^[\u4e00-\u9fff，。；：、（）！]{1,120}$/.test(item)
    ? item : '另有安全提示，请核对项目和来源后再继续。');
});
const localConfig = computed(() => selected.value === 'candidate' ? props.candidate : selected.value === 'file' ? imported.value : undefined);
const sourceName = computed(() => source.value ? safeLabel(source.value) : selected.value === 'file' ? '本机文件' : '当前候选方案');
const allowed = computed(() => !!report.value && !locked.value && !pending.value && !unavailable.value && !!guardKey.value
  && (valid.value || !occupied.value));
const confirmed = computed(() => source.value?.origin === 'legacy' ? { confirm: true, confirmLegacy: legacyConfirmed.value } : { confirm: true });
const needsConfirmation = computed(() => source.value?.origin === 'legacy' && !legacyConfirmed.value);

function prepare() {
  if (!allowed.value || valid.value || (!source.value && !localConfig.value)) return;
  clearPreview();
  return perform('预览', '无法生成预览。请检查模型表、项目占用和来源是否变化，再重新诊断。', async active => {
    const selectedSource = source.value ? { sourceId: source.value.id } : { config: checkedConfig(JSON.parse(JSON.stringify(localConfig.value))) };
    const result = await run<Preview>('repairPreview', { baseRevision: report.value.revision, ...selectedSource });
    if (!active()) return;
    if (result.target !== report.value.target || !isHash(result.revision) || !isHash(result.sourceHash) || !isSummary(result)
        || !Array.isArray(result.warnings)) throw Error();
    snapshot = selectedSource; preview.value = result;
  });
}
function loadCandidate() {
  if (!allowed.value || !valid.value || !source.value || needsConfirmation.value) return;
  const request = { baseRevision: report.value.revision, sourceId: source.value.id, ...confirmed.value };
  clearPreview();
  return perform('载入候选', '未载入候选。请重新诊断并核对所选备份。', async active => {
    const result = await run<{ target: string; sourceHash: string; config: ModelConfig }>('repairDraft', request);
    if (!active()) return;
    if (result.target !== report.value.target || !isHash(result.sourceHash)) throw Error();
    const config = checkedConfig(result.config);
    selected.value = ''; emit('candidate', config);
  });
}
function applyRepair() {
  const plan = preview.value, list = report.value, key = guardKey.value;
  if (!allowed.value || valid.value || !plan || needsConfirmation.value) return;
  const request = { baseRevision: list.revision, ...snapshot, revision: plan.revision, ...confirmed.value };
  clearPreview();
  return perform('修复并回读', '修复结果未核实。请重新诊断并核对项目文件与本机备份，不要重复提交。', async active => {
    const mark: Marker = { id: crypto.randomUUID(), target: list.target, sourceHash: plan.sourceHash, baseRevision: list.revision };
    try {
      if (inFlight.has(key) || localStorage.getItem(key) !== null) throw Error();
      localStorage.setItem(key, JSON.stringify(mark));
      if (localStorage.getItem(key) !== JSON.stringify(mark)) throw Error();
    } catch {
      readMarker(); error.value = '无法建立防重标记，未发送修复。请检查本机存储或核对原操作。'; return;
    }
    report.value = imported.value = undefined; selected.value = '';
    inFlight.add(key); emit('writing', true); emit('pending', true);
    try {
      const result = await run<Receipt>('repairApply', request);
      if (!active()) return;
      const namedBackup = typeof result.backup === 'string' && /^repair-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(bak|missing)$/.test(result.backup)
        && result.backup.endsWith('.missing') === (list.state === 'missing');
      if (result.verified !== true || result.target !== list.target || result.sourceHash !== plan.sourceHash
          || (!namedBackup && !isHash(result.backup))) throw Error();
      receipt.value = result;
    } finally {
      inFlight.delete(key); emit('writing', false);
      if (active()) readMarker();
    }
    try { release(mark); }
    catch { error.value = '已回读文件，但无法解除防重标记。请重新诊断核对，不要重复提交。'; return; }
    emit('repaired');
  });
}
</script>

<template>
  <section class="df-panel repair" aria-label="模型表诊断与恢复" :aria-busy="!!busy">
    <div class="df-actions heading">
      <h2>模型表诊断与恢复</h2>
      <el-button :disabled="locked" :icon="Refresh" @click="diagnose">{{ report || receipt || pending ? '重新诊断' : '诊断模型表' }}</el-button>
    </div>
    <p v-if="busy" role="status">正在{{ busy }}…</p>
    <p v-else-if="!report && !receipt && !pending">诊断和预览均为只读。仅修复当前目录缺失或损坏的模型表，不修改接入选项或全局设置。</p>
    <p v-if="error" role="alert" class="danger">{{ error }}</p>
    <div v-if="receipt" class="result" role="status">
      <strong>已修复并回读核对：<code>{{ receipt.target }}</code></strong>
      <p>本机{{ receipt.backup.endsWith('.missing') ? '缺失标记' : '原文件备份' }}：<code>{{ receipt.backup }}</code></p>
      <p>来源摘要：<code>{{ receipt.sourceHash }}</code>。文件核对不代表运行时已采用新路由。</p>
    </div>
    <div v-if="report" class="df-actions" role="status">
      <el-tag :type="valid ? 'success' : 'warning'">{{ states[report.state] }}</el-tag>
      <code>{{ report.target }}</code>
    </div>
    <div v-if="warnings.length" class="risk" role="alert"><p v-for="(item, index) in warnings" :key="index">{{ item }}</p></div>
    <p v-if="unavailable" role="alert" class="risk">无法读取本机防重标记，已暂停操作。请先检查客户端存储并核对原操作。</p>
    <div v-else-if="pending" class="risk review">
      <strong role="alert">上次修复尚未核实，请先重新诊断，不可直接重发。</strong>
      <p>原目标：<code>{{ pending.target }}</code>，来源摘要：<code>{{ pending.sourceHash }}</code></p>
      <template v-if="report && pending.target === report.target">
        <p v-if="report.state === 'missing'">目标仍缺失。</p>
        <p v-else-if="isHash(report.currentHash)">现有文件与原来源{{ report.currentHash === pending.sourceHash ? '一致' : '不一致' }}：<code>{{ report.currentHash }}</code></p>
        <p v-else>当前摘要无法核实。请保持暂停。</p>
        <p v-if="report.revision !== pending.baseRevision">项目修订与提交前不同，请核实是否还有其他变更。</p>
        <template v-if="canReconcile">
          <el-checkbox v-model="checked" :disabled="locked">我已核对原目标和本机备份，确认上次修复已经结束</el-checkbox>
          <div><el-button :disabled="locked || !checked" @click="reconcile">解除暂停，不重发</el-button></div>
        </template>
      </template>
      <p v-else-if="report">修复目标已变化，不能解除暂停。请先核对原目录及模型表位置。</p>
    </div>
    <template v-else-if="report">
      <p v-if="valid">有效模型表不能直接覆盖。{{ report.sources.length ? '可将备份载入为部署候选，再到项目变更预览中比较。' : '未找到可载入的备份。' }}</p>
      <p v-else-if="!report.sources.length">没有可用的历史或旧备份。可选择可信的本机文件{{ candidate ? '或当前候选方案' : '' }}。</p>
      <div v-if="!valid || report.sources.length" class="df-actions">
        <span>恢复来源</span>
        <el-select v-model="selected" aria-label="恢复来源" placeholder="请选择可信来源" :disabled="locked" clearable fit-input-width
                   @change="imported = undefined; clearPreview()">
          <el-option v-if="!valid && candidate" label="当前候选方案" value="candidate" />
          <el-option v-if="!valid" label="本机文件（JSON）" value="file" />
          <el-option v-for="item in report.sources" :key="item.id" :value="item.id" class="repair-option"
                     :label="`${safeLabel(item)} · ${safePreset(item.preset)} · ${item.models} 个模型`" />
        </el-select>
        <template v-if="selected === 'file'">
          <input ref="input" type="file" accept=".json,application/json" hidden @change="readFile" />
          <el-button :icon="Upload" :disabled="locked" @click="input?.click()">{{ imported ? '更换文件' : '选择文件' }}</el-button>
        </template>
        <el-button v-if="!valid && !preview" type="primary" plain :disabled="!allowed || (!source && !localConfig)" @click="prepare">预览修复</el-button>
      </div>
      <p v-if="selected === 'file'">{{ imported ? '文件已读取。' : '' }}纯模型表上限 128 KiB，完整方案上限 192 KiB。只提取模型表，忽略环境设置。</p>
      <div v-if="preview || (valid && source)" class="review">
        <div class="df-actions" role="status">
          <strong>{{ sourceName }}</strong>
          <span>预设：<code>{{ safePreset((preview || source).preset) }}</code></span>
          <span>{{ (preview || source).models }} 个模型</span>
        </div>
        <template v-if="preview">
          <p>来源摘要：<code>{{ preview.sourceHash }}</code></p>
          <p class="risk">{{ report.state === 'missing' ? '将记录缺失状态并新建' : '将备份并替换' }} <code>{{ preview.target }}</code>。只修复这一份表，不启动调度、不调用模型。</p>
        </template>
        <p v-else>仅替换本页部署候选，不写项目、不修改现有草稿。</p>
        <el-checkbox v-if="source?.origin === 'legacy'" v-model="legacyConfirmed" :disabled="locked" class="risk">旧备份无法证明所属项目。我已独立核对来源，确认适用于当前目录</el-checkbox>
        <div class="df-actions">
          <el-button v-if="preview" type="danger" :disabled="!allowed || needsConfirmation" @click="applyRepair">确认修复并回读</el-button>
          <el-button v-else type="primary" :disabled="!allowed || needsConfirmation" @click="loadCandidate">确认载入部署候选</el-button>
          <el-button :disabled="locked" @click="clearPreview(); selected = ''; imported = undefined">取消</el-button>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.repair, .review { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; overflow-wrap: anywhere; }
.repair { padding: clamp(14px, 2vw, 22px); }
.heading { justify-content: space-between; }
h2 { font-size: 16px; font-weight: 650; }
p { color: var(--df-muted); font-size: 13px; }
code { font-size: 13px; user-select: text; min-width: 0; }
.df-actions > * { min-width: 0; max-width: 100%; }
.el-select { flex: 1 1 240px; }
.repair-option { height: auto; min-height: 36px; line-height: 1.55; white-space: normal; overflow-wrap: anywhere; padding-block: 7px; }
.el-checkbox { min-height: 36px; height: auto; margin: 0; white-space: normal; }
.el-checkbox :deep(.el-checkbox__label) { white-space: normal; line-height: 1.55; }
.review { background: var(--df-soft); padding: 12px; border-radius: 8px; }
.result strong { color: var(--df-good); }
.danger { color: var(--df-danger); }
.risk { padding: 8px 12px; border-radius: 6px; background: var(--df-amber-bg); color: var(--df-amber); }
.risk p { color: inherit; }
</style>
