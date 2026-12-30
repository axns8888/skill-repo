<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { Plan } from '@/lib/deploy-workbench';
import { compareProjectPlans, mergeProjectPlans, ProjectMergeError } from '@/lib/project-merge.mjs';

type Side = 'draft' | 'current';
type Row = { id: number; kind: Side | 'both' | 'conflict'; field: string; base: string; draft: string; current: string };
const props = defineProps<{ base: Plan; draft: Plan; current: Plan; disabled: boolean }>();
const emit = defineEmits<{ merged: [result: Plan] }>();
const names = { draft: '客户端', current: '项目最新' };
const kinds = { draft: '仅客户端改动', current: '仅项目改动', both: '双方改动一致', conflict: '冲突' };
const group = useId();
const visible = ref(false), onlyConflicts = ref(false), page = ref(1);
const choices = ref<Record<number, Side>>({});
const problem = ref(''), refreshed = ref(false);
const pageSize = 6;

function message(error: unknown) {
  return error instanceof Error && error instanceof ProjectMergeError ? error.message : '无法核对方案，请重新读取项目后再试。';
}
// 弹窗只保留脱敏行与选择，不缓存原始内容或合并结果。
const report = computed(() => {
  if (!visible.value || props.disabled) return;
  try {
    const rows: Row[] = compareProjectPlans(props.base, props.draft, props.current);
    return { rows, error: '' };
  } catch (error) { return { rows: [] as Row[], error: message(error) }; }
});
const rows = computed(() => report.value?.rows ?? []);
const conflicts = computed(() => rows.value.filter(row => row.kind === 'conflict'));
const pending = computed(() => conflicts.value.filter(row => !choices.value[row.id]).length);
const filtered = computed(() => onlyConflicts.value ? conflicts.value
  : conflicts.value.concat(rows.value.filter(row => row.kind !== 'conflict')));
const displayed = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize));

function reset() {
  const selected: Record<number, Side> = {};
  for (const { id, kind } of rows.value) if (kind === 'draft' || kind === 'current') selected[id] = kind;
  choices.value = selected;
  problem.value = '';
}
function chooseConflicts(side: Side) {
  for (const row of conflicts.value) choices.value[row.id] = side;
  problem.value = '';
}
watch(report, (next, previous) => {
  // 任一来源改变后，旧序号不可再用于新的差异。
  refreshed.value = !!previous && !!next;
  onlyConflicts.value = false;
  page.value = 1;
  reset();
}, { flush: 'sync' });
watch(() => props.disabled, locked => { if (locked) visible.value = false; });
function generate() {
  if (props.disabled || !visible.value || !report.value || report.value.error || pending.value) return;
  let result: Plan;
  try { result = mergeProjectPlans(props.base, props.draft, props.current, choices.value); }
  catch (error) { problem.value = message(error); return; }
  visible.value = false;
  emit('merged', result);
}
</script>

<template>
  <el-button :disabled="disabled" type="primary" plain @click="visible = true">逐项合并</el-button>
  <el-dialog v-model="visible" title="逐项合并" width="880px" append-to-body destroy-on-close :close-on-click-modal="false">
    <p v-if="report?.error" class="error" role="alert">{{ report.error }}</p>
    <section v-else-if="report" class="merge" aria-label="草稿与项目差异">
      <p v-if="refreshed" class="warning" role="alert">来源已变化，已重置选择。请重新核对。</p>
      <p v-if="!rows.length">客户端与项目最新版本都和同步基线一致，可直接更新草稿基线。</p>
      <template v-else>
        <p>以同步时的版本为基线。单方改动默认保留，可改选另一侧；冲突需手动选择。列表整体取用，说明和自由文本不展示。</p>
        <div class="df-actions">
          <strong role="status">共 {{ rows.length }} 项，冲突 {{ conflicts.length }} 项，待选 {{ pending }} 项</strong>
          <el-checkbox v-if="conflicts.length" v-model="onlyConflicts" @change="page = 1">只看冲突</el-checkbox>
        </div>
        <div class="df-actions">
          <template v-if="conflicts.length">
            <el-button @click="chooseConflicts('draft')">全部冲突选客户端</el-button>
            <el-button @click="chooseConflicts('current')">全部冲突选项目</el-button>
          </template>
          <el-button v-if="rows.some(row => row.kind !== 'both')" text @click="reset">重置选择</el-button>
        </div>
        <div class="changes">
          <fieldset v-for="row in displayed" :key="row.id">
            <legend>
              <span :class="{ warning: row.kind === 'conflict' && !choices[row.id] }">
                {{ kinds[row.kind] }}{{ row.kind === 'conflict' ? (choices[row.id] ? '已选' : '待选') : '' }}
              </span>
              <strong>{{ row.field }}</strong>
            </legend>
            <div class="versions">
              <span>基线：{{ row.base }}</span>
              <span v-if="row.kind === 'both'" class="same">双方：{{ row.draft }}</span>
              <template v-else>
                <label v-for="(name, side) in names" :key="side" :class="{ selected: choices[row.id] === side }">
                  <input v-model="choices[row.id]" type="radio" :name="`${group}-${row.id}`" :value="side" @change="problem = ''" />
                  <span>{{ name }}：{{ row[side] }}</span>
                </label>
              </template>
            </div>
          </fieldset>
        </div>
      </template>
    </section>
    <template #footer>
      <div class="merge footer">
        <p v-if="problem" class="error" role="alert">{{ problem }}可改选单方变更后重试。</p>
        <p>只生成客户端草稿，不写入项目。不附带环境不会清空项目环境。部署前需重新预览。</p>
        <div class="df-actions">
          <el-pagination v-if="filtered.length > pageSize" v-model:current-page="page" size="small" :page-size="pageSize"
                         :total="filtered.length" :pager-count="5" layout="prev, pager, next" />
          <div class="df-actions submit">
            <el-button @click="visible = false">取消</el-button>
            <el-button type="primary" :disabled="disabled || !report || !!report.error || !!pending" @click="generate">生成合并草稿</el-button>
          </div>
        </div>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.merge { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; color: var(--df-muted); text-align: left; overflow-wrap: anywhere; line-height: 1.55; }
p { margin: 0; }
strong { color: var(--df-ink); }
.warning { color: var(--df-amber); }
.error { color: var(--df-danger); }
.changes { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
fieldset { min-width: 0; margin: 0; padding: 0 0 10px; border: 0; border-bottom: 1px solid var(--df-line); }
fieldset:last-child { border-bottom: 0; padding-bottom: 0; }
legend { max-width: 100%; padding: 0 0 6px; }
legend span { margin-right: 10px; font-size: 13px; }
.versions { display: grid; align-items: center; grid-template-columns: 1fr 1.4fr 1.4fr; gap: 8px; font-size: 13px; }
.same { grid-column: span 2; color: var(--df-good); }
label { display: flex; align-items: center; gap: 8px; padding: 8px; min-height: 40px; border: 1px solid var(--df-line); border-radius: 8px; cursor: pointer; }
input { flex: none; margin: 0; accent-color: var(--df-accent); }
label:hover, label:focus-within { border-color: var(--df-accent); }
input:focus-visible { outline: 2px solid var(--df-accent); outline-offset: 2px; }
.selected { color: var(--df-ink); background: var(--df-tint); border-color: var(--df-accent); }
.footer { font-size: 13px; }
.submit { margin-left: auto; justify-content: flex-end; }
@media (max-width: 640px) {
  .versions { grid-template-columns: minmax(0, 1fr); }
  .same { grid-column: auto; }
  label { min-height: 44px; }
}
</style>
