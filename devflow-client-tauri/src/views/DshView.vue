<script setup lang="ts">
import { useLocalDraft } from '@/lib/local-draft';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
import type { DshSettingRow, DshSettings } from '@/types/config';

const store = useConfigStore();
const settings = computed(() => store.dshSettings);
const expected = reactive<Record<string, number | boolean | undefined | null>>({});
const checking = ref(false);
const loading = ref(false);
const preview = ref(false);
const expanded = ref(false);
const locked = computed(() => store.busy || checking.value || loading.value);
const rows = computed(() => settings.value?.rows ?? []);
const modified = (row: DshSettingRow) => (expected[row.key] ?? null) !== row.expected;
const dirty = computed(() => rows.value.some(modified));
const differences = computed(() => rows.value.filter(row => row.status === 'different').length);
const labels = { matched: '一致', different: '有差异', unset_expected: '未设置' };
const format = (value: number | boolean) => typeof value === 'boolean' ? (value ? '开启' : '关闭') : value;
function reset() {
  for (const row of rows.value) expected[row.key] = row.expected ?? undefined;
}
watch(settings, () => { preview.value = false; reset(); }, { immediate: true, flush: 'sync' });
async function load() {
  loading.value = true;
  try { await store.reloadDshSettings(); } finally { loading.value = false; }
}
onMounted(() => { if (!settings.value) load(); });
async function save() {
  const payload: Record<string, number | boolean> = {};
  for (const row of rows.value) {
    const value = expected[row.key];
    if (value != null) payload[row.key] = value;
  }
  await store.saveDshSettings(payload);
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
  // 应用前重新检测；本机配置或期望值已变化时，退回预览让用户重新确认。
  checking.value = true;
  let latest: DshSettings | null;
  try { latest = await store.checkDshEnv(); } finally { checking.value = false; }
  if (!latest) return;
  if (before.revision !== latest.revision || before.desiredRevision !== latest.desiredRevision) {
    store.toast('配置已变化，请重新核对差异后确认。', 'warning');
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
      <div><h1>DSH 参数设置</h1><p>保存期望值不会修改本机配置。检测差异并确认后，才会备份并应用。</p></div>
      <div v-if="settings" class="df-actions">
        <el-button v-if="dirty" :disabled="locked" @click="reset">撤销编辑</el-button>
        <el-button icon="Check" :type="dirty ? 'primary' : 'default'" :disabled="locked" @click="save">保存期望值</el-button>
        <el-button icon="Search" :type="dirty ? 'default' : 'primary'" :disabled="locked || dirty" :loading="checking" @click="check">检测差异</el-button>
      </div>
    </header>
    <template v-if="settings">
      <el-alert v-for="warning in settings.warnings" :key="warning" :title="warning" type="warning" show-icon :closable="false" />
      <el-alert v-if="settings.backupFile" type="success" show-icon :closable="false" title="已备份并复检，请重启 DSH 使配置生效。" :description="settings.backupFile" />
      <section class="df-panel comparison">
        <div class="comparison-head">
          <h2>本机参数对照</h2>
          <span role="status" class="summary">{{ dirty ? '有未保存的编辑，请先保存或撤销' : '共 ' + rows.length + ' 项 · ' + differences + ' 项差异' }}</span>
          <el-button text icon="Setting" :aria-expanded="expanded" @click="expanded = !expanded">{{ expanded ? '隐藏' : '显示' }}配置键</el-button>
        </div>
        <table>
          <thead><tr><th scope="col">参数与说明</th><th scope="col">当前值</th><th scope="col">期望值</th><th scope="col">状态</th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.key" :class="{ edited: modified(row) }">
              <th scope="row">
                <strong>{{ row.label }}</strong><span class="category">{{ row.category }}</span>
                <small>{{ row.hint }}</small>
                <code v-if="expanded">{{ row.component }} · {{ row.configKey }}</code>
              </th>
              <td><strong>{{ format(row.current) }}</strong><small v-if="row.configured === null">默认值</small></td>
              <td>
                <el-select v-if="row.type === 'boolean'" v-model="expected[row.key]" :aria-label="row.label + '期望值'"
                  :disabled="locked" clearable placeholder="未设置">
                  <el-option label="开启" :value="true" /><el-option label="关闭" :value="false" />
                </el-select>
                <el-input-number v-else :model-value="Number(expected[row.key]) || undefined" :aria-label="row.label + '期望值'"
                  :disabled="locked" :min="row.min ?? 1" :max="row.max ?? 10000" :precision="0" :step="1"
                  controls-position="right" placeholder="未设置" @update:model-value="expected[row.key] = $event" />
              </td>
              <td><el-tag v-if="modified(row)" type="primary">待保存</el-tag>
                <el-tag v-else :type="row.status === 'matched' ? 'success' : row.status === 'different' ? 'warning' : 'info'">{{ labels[row.status] }}</el-tag>
              </td>
            </tr>
          </tbody>
        </table>
        <p class="footnote">清空期望值后，该项不再参与同步。已有目标的轮次上限需单独编辑。</p>
      </section>
      <details class="df-panel paths"><summary>配置文件位置</summary>
        <dl><dt>本机配置</dt><dd>{{ settings.patchFile }}</dd><dt>期望值</dt><dd>{{ settings.desiredFile }}</dd></dl>
      </details>
      <el-dialog v-model="preview" title="差异预览" width="min(540px, 90vw)" :close-on-click-modal="false"
        :show-close="!checking" :close-on-press-escape="!checking" append-to-body>
        <div class="preview-body">
          <template v-if="settings.changes?.length">
            <p>将修改 {{ settings.changes.length }} 项，跳过其余 {{ rows.length - settings.changes.length }} 项。</p>
            <div class="delta" v-for="item in settings.changes" :key="item.key">
              <strong>{{ item.label }}</strong><span>当前 {{ format(item.from) }}</span><b>改为 {{ format(item.to) }}</b>
            </div>
            <p>写入前会备份本机配置，写入后自动复检。重启 DSH 后生效。</p>
            <small>{{ settings.patchFile }}</small>
          </template>
          <p v-else>没有需要应用的差异。已一致和未设置期望值的参数均会跳过。</p>
        </div>
        <template #footer>
          <el-button :disabled="checking" @click="preview = false">{{ settings.changes?.length ? '取消' : '关闭' }}</el-button>
          <el-button v-if="settings.changes?.length" type="primary" icon="Check" :loading="checking" :disabled="locked" @click="apply">确认按差异应用</el-button>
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
