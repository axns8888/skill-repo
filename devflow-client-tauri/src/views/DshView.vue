<script setup lang="ts">
import { useLocalDraft } from '@/lib/local-draft';
import { computed, reactive, ref, watch } from 'vue';
import { configApi } from '@/api/client';
import { dshFields } from '@/lib/portable-settings.js';
import { useConfigStore } from '@/stores/config';
import type { DshSettingRow, DshSettings } from '@/types/config';

const store = useConfigStore();
const settings = computed(() => store.portableDraft ? null : store.dshSettings);
const expected = reactive<Record<string, number | boolean | undefined | null>>({});
const checking = ref(false);
const loading = ref(false);
const preview = ref(false);
const expanded = ref(false);
const locked = computed(() => store.busy || checking.value || loading.value);
type Field = Pick<DshSettingRow, 'key' | 'label' | 'type' | 'category' | 'hint' | 'min' | 'max' | 'default'>;
type Row = Field & Partial<DshSettingRow>;
const rows = computed<Row[]>(() => {
  if (!store.portableDraft) return settings.value?.rows ?? [];
  return dshFields.map((field: Field) => ({ ...field, expected: store.environment.dsh?.[field.key] ?? null }));
});
const modified = (row: Row) => (expected[row.key] ?? null) !== row.expected;
const dirty = computed(() => rows.value.some(modified));
const differences = computed(() => rows.value.filter(row => row.status === 'different').length);
const statusLabels = (row: Row) => {
  if (settings.value?.backupFile && row.status === 'matched') return '已应用，待重启';
  return { matched: '已生效', different: '未生效', unset_expected: '未设置' }[row.status] ?? '未设置';
};
const statusType = (row: Row) => row.status === 'matched' ? 'success' : row.status === 'different' ? 'warning' : 'info';
const format = (value: number | boolean) => typeof value === 'boolean' ? (value ? '开启' : '关闭') : value;
function reset() {
  for (const row of rows.value) expected[row.key] = row.expected ?? undefined;
}
function fillDefaults() {
  for (const row of rows.value) expected[row.key] = row.default;
}
function clearExpected() {
  for (const row of rows.value) expected[row.key] = undefined;
}
watch(rows, () => { preview.value = false; reset(); }, { immediate: true, flush: 'sync' });
async function load() {
  loading.value = true;
  try { await store.reloadDshSettings(); } finally { loading.value = false; }
}
watch(() => store.portableDraft, scope => { if (!scope && !settings.value) void load(); }, { immediate: true });
async function importExpected() {
  const scope = store.portableDraft, version = store.versionId;
  loading.value = true;
  try {
    const local = await configApi.dshSettings();
    if (scope !== store.portableDraft || version !== store.versionId) return;
    const values = new Map(local.rows.map(row => [row.key, row.expected]));
    if (!rows.value.some(row => values.get(row.key) != null)) return store.toast('本机暂无明确的修改值。', 'warning');
    for (const row of rows.value) expected[row.key] = values.get(row.key) ?? undefined;
  } catch { store.toast('无法读取本机修改值，仍可手动填写。', 'warning'); }
  finally { loading.value = false; }
}
async function save() {
  const payload: Record<string, number | boolean> = {};
  for (const row of rows.value) {
    const value = expected[row.key];
    if (value != null) payload[row.key] = value;
  }
  if (!store.portableDraft) return store.saveDshSettings(payload);
  try { store.setEnvironmentPart('dsh', Object.keys(payload).length ? payload : undefined); }
  catch (e) { store.toast((e as Error).message, 'error'); }
}
async function check() {
  if (locked.value || dirty.value) return;
  checking.value = true;
  try {
    const result = await store.checkDshEnv();
    preview.value = !!result;
  } finally { checking.value = false; }
}
async function apply() {
  const before = settings.value;
  if (!before?.changes?.length || locked.value || dirty.value) return;
  // 应用前重新检查；本机配置或目标值已变化时，退回预览让用户重新确认。
  checking.value = true;
  let latest: DshSettings | null;
  try { latest = await store.checkDshEnv(); } finally { checking.value = false; }
  if (!latest || store.portableDraft) return;
  if (before.revision !== latest.revision || before.desiredRevision !== latest.desiredRevision) {
    store.toast('配置已变化，请重新核对修改后确认。', 'warning');
    preview.value = true;
    return;
  }
  preview.value = false;
  await store.applyDshEnv();
}
useLocalDraft(dirty, { name: '参数设置', save: () => { if (!locked.value) return save(); } });
</script>

<template>
  <div class="df-page dsh-page">
    <header class="df-heading">
      <div><h1>DSH 参数设置</h1><p v-if="store.portableDraft">仅将填写的修改写入方案，清空后不再携带。应用后请保存方案或部署到项目。</p><p v-else>保存修改不会直接改动本机配置。检查生效状态并确认应用后，才会备份并写入。</p></div>
      <div v-if="store.portableDraft" class="df-actions">
        <el-button v-if="dirty" :disabled="locked" @click="reset">撤销编辑</el-button>
        <el-button :disabled="locked || dirty" @click="importExpected">读取本机修改</el-button>
        <el-button :disabled="locked || dirty" @click="fillDefaults">填入默认值</el-button>
        <el-button :disabled="locked || !rows.some(row => expected[row.key] != null)" @click="clearExpected">清空修改</el-button>
        <el-button type="primary" icon="Check" :disabled="locked || !dirty" @click="save">应用到草稿</el-button>
      </div>
      <div v-else-if="settings" class="df-actions">
        <el-button v-if="dirty" :disabled="locked" @click="reset">撤销编辑</el-button>
        <el-button icon="Check" :type="dirty ? 'primary' : 'default'" :disabled="locked" @click="save">保存修改</el-button>
        <el-button icon="Search" :type="dirty ? 'default' : 'primary'" :disabled="locked || dirty" :loading="checking" @click="check">检查生效状态</el-button>
      </div>
    </header>
    <template v-if="store.portableDraft || settings">
      <template v-if="settings">
      <el-alert v-for="warning in settings.warnings" :key="warning" :title="warning" type="warning" show-icon :closable="false" />
      <el-alert v-if="settings.backupFile" type="success" show-icon :closable="false" title="已备份并复检，请重启 DSH 使配置生效。" :description="settings.backupFile" />
      </template>
      <section class="df-panel comparison">
        <div v-if="settings" class="comparison-head">
          <h2>本机参数对照</h2>
          <span role="status" class="summary">{{ dirty ? '有未保存的修改，请先保存或撤销' : '共 ' + rows.length + ' 项 · ' + differences + ' 项未生效' }}</span>
          <el-button text icon="Setting" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '隐藏' : '显示' }}配置键</el-button>
        </div>
        <table>
          <thead><tr><th scope="col">参数与说明</th><th scope="col">{{ store.portableDraft ? '默认值' : '当前值（或默认值）' }}</th><th scope="col">修改后的值</th><th scope="col">生效状态</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.key" :class="{ edited: modified(row) }">
              <th scope="row">
                <strong>{{ row.label }}</strong><span class="category">{{ row.category }}</span>
                <small>{{ row.hint }}</small>
                <code v-if="expanded">{{ row.component }} · {{ row.configKey }}</code>
              </th>
              <td v-if="store.portableDraft">{{ format(row.default) }}</td>
              <td v-else><strong>{{ format(row.current) }}</strong></td>
              <td>
                <el-select v-if="row.type === 'boolean'" :model-value="expected[row.key]" @update:model-value="expected[row.key] = typeof $event === 'boolean' ? $event : undefined" :aria-label="row.label + '修改后的值'"
                  :disabled="locked" clearable placeholder="不修改">
                  <el-option label="开启" :value="true" /><el-option label="关闭" :value="false" />
                </el-select>
                <el-input-number v-else :model-value="Number(expected[row.key]) || undefined" :aria-label="row.label + '修改后的值'"
                  :disabled="locked" :min="row.min ?? 1" :max="row.max ?? 10000" :precision="0" :step="1"
                  controls-position="right" placeholder="不修改" @update:model-value="expected[row.key] = $event" />
              </td>
              <td><el-tag v-if="modified(row)" type="primary">{{ store.portableDraft ? '待应用' : '待保存' }}</el-tag>
                <el-tag v-else-if="store.portableDraft" :type="row.expected == null ? 'info' : 'success'">{{ row.expected == null ? '未携带' : '已纳入方案' }}</el-tag>
                <el-tag v-else :type="statusType(row)">{{ statusLabels(row) }}</el-tag>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="settings" class="footnote">「修改后的值」留空表示保持当前值不修改；确认应用后需重启 DSH 才生效。已有目标的轮次上限需单独编辑。</p>
      </section>
      <details v-if="settings" class="df-panel paths"><summary>配置文件位置</summary>
        <dl><dt>本机配置</dt><dd>{{ settings.patchFile }}</dd><dt>目标值</dt><dd>{{ settings.desiredFile }}</dd></dl>
      </details>
      <el-dialog v-if="settings" v-model="preview" title="修改预览" width="min(540px, 90vw)" :close-on-click-modal="false"
        :show-close="!checking" :close-on-press-escape="!checking" append-to-body>
        <div class="preview-body">
          <template v-if="settings.changes?.length">
            <p>将应用 {{ settings.changes.length }} 项修改，其余 {{ rows.length - settings.changes.length }} 项保持当前值。</p>
            <div class="delta" v-for="item in settings.changes" :key="item.key">
              <strong>{{ item.label }}</strong><span>当前 {{ format(item.from) }}</span><b>改为 {{ format(item.to) }}</b>
            </div>
            <p>写入前会备份本机配置，写入后自动复检；重启 DSH 后生效。</p>
            <small>{{ settings.patchFile }}</small>
          </template>
          <p v-else>没有需要应用的修改。已生效和留空不修改的参数均会跳过。</p>
        </div>
        <template #footer>
          <el-button :disabled="checking" @click="preview = false">{{ settings.changes?.length ? '取消' : '关闭' }}</el-button>
          <el-button v-if="settings.changes?.length" type="primary" icon="Check" :loading="checking" :disabled="locked" @click="apply">确认应用修改</el-button>
        </template>
      </el-dialog>
    </template>
    <section v-else class="df-panel paths">
      <el-skeleton v-if="loading" animated :rows="6" />
      <el-result v-else icon="warning" title="无法读取参数表" :sub-title="store.status.text">
        <template #extra><el-button icon="Refresh" @click="load">重新加载</el-button></template>
      </el-result>
    </section>
  </div>
</template>

<style scoped>
.dsh-page { color: var(--df-ink); overflow-wrap: anywhere; container-type: inline-size; }
.comparison { overflow: hidden; }
.comparison-head { display: flex; align-items: center; gap: 12px; padding: 14px 20px; flex-wrap: wrap; }
.comparison-head h2 { margin: 0; font-size: 16px; }
.summary { margin-right: auto; font-size: 13px; color: var(--df-muted); }
table { border-collapse: collapse; table-layout: fixed; width: 100%; font-size: 14px; font-variant-numeric: tabular-nums; }
th, td { padding: 14px 16px; border-top: 1px solid var(--df-line); font-weight: 400; text-align: center; }
th:first-child { padding-left: 20px; text-align: left; }
thead th { background: var(--df-soft); color: var(--df-muted); font-size: 13px; font-weight: 600; padding-block: 10px; }
thead th:nth-child(2) { width: 14%; }
thead th:nth-child(3) { width: clamp(166px, 20%, 220px); }
thead th:nth-child(4) { width: max(114px, 13%); }
tbody tr:hover { background: var(--df-soft); }
tbody .edited { background: var(--df-tint); }
.category { margin-left: 10px; color: var(--df-muted); font-size: 13px; white-space: nowrap; }
small, code, .footnote, .paths { font-size: 13px; line-height: 1.6; color: var(--df-muted); }
small, code { display: block; margin-top: 4px; overflow-wrap: anywhere; }
code, .delta b { color: var(--df-accent); }
td :is(.el-input-number, .el-select) { width: 100%; max-width: 164px; }
.footnote { margin: 0; border-top: 1px solid var(--df-line); padding: 14px 20px; }
.paths { padding: 16px 20px; }
.paths summary { cursor: pointer; font-size: 14px; color: var(--df-ink); }
dl { display: grid; grid-template-columns: auto 1fr; gap: 8px 24px; margin-bottom: 0; }
dd { margin: 0; }
.preview-body { max-height: 55vh; overflow: auto; }
.delta { display: grid; grid-template-columns: 1fr 88px 92px; gap: 12px; border-top: 1px solid var(--df-line); padding: 14px 0; }
@container (max-width: 900px) {
  .dsh-page .df-heading { align-items: flex-start; flex-direction: column; }
  th, td { padding-inline: 10px; }
}
</style>
