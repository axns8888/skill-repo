<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { accesses, answers, citations, currencies, evaluate, kinds, validateRows } from '../lib/application-bench.mjs';

type Row = Record<string, any>;
type Option = { id: string; label: string };
const props = defineProps<{
  project: string; rows: Row[]; disabled: boolean; scenes: Option[]; presets: Option[];
  tasks: { id: string; status: string; source: string }[];
  seed?: { scene?: string; task?: string; preset?: string; sensitive?: boolean };
}>();
const emit = defineEmits<{ save: [rows: Row[]]; editing: [active: boolean] }>();
const report = computed(() => evaluate(props.rows));
const sides = { base: '基线', candidate: '候选' };
const shared = { material: '资料版本', role: '角色编号', rubric: '评分规则版本' };
const decisions = [
  { field: 'Answer', label: '实际回答', options: answers },
  { field: 'Citation', label: '引用', options: citations },
  { field: 'Access', label: '权限核查', options: accesses },
];
const draft = ref<Row | null>(null);
const removing = ref('');
const error = ref('');
const active = computed(() => !!draft.value || !!removing.value);
const editingExisting = computed(() => props.rows.some(r => r.id === draft.value?.id));
const variable = ref('Model');
const fixed = computed(() => variable.value === 'Model' ? 'Prompt' : 'Model');
const locked = computed(() => props.disabled || !props.project);

function reset() {
  draft.value = null;
  removing.value = error.value = '';
}
watch(active, value => emit('editing', value), { flush: 'sync' });
// 保存失败不替换记录，保留表单。切换目录由父级先确认。
watch([() => props.rows, () => props.project], reset);

function start(id?: string) {
  if (locked.value || active.value) return;
  const current = props.rows.find(r => r.id === id);
  if (current) {
    variable.value = current.baseModel === current.candidateModel ? 'Prompt' : 'Model';
    draft.value = { ...current };
    return;
  }
  if (id || props.rows.length >= 80) return;
  variable.value = 'Model';
  draft.value = {
    id: crypto.randomUUID(), scene: props.seed?.sensitive ? '' : props.seed?.scene || '', sample: '', kind: '',
    material: '', role: '', rubric: '', baseModel: '', candidateModel: '', basePrompt: '', candidatePrompt: '',
    baseAnswer: 'unknown', candidateAnswer: 'unknown', baseCitation: 'unknown', candidateCitation: 'unknown',
    baseAccess: 'unknown', candidateAccess: 'unknown', baseMs: null, candidateMs: null, baseCost: null, candidateCost: null, currency: null,
  };
}

function save() {
  if (locked.value || !active.value) return;
  const next = props.rows.map(r => ({ ...r }));
  if (draft.value) {
    const row = { ...draft.value, ['candidate' + fixed.value]: draft.value['base' + fixed.value] };
    const index = next.findIndex(r => r.id === row.id);
    if (index < 0) next.push(row);
    else next[index] = row;
  } else {
    const index = next.findIndex(r => r.id === removing.value);
    if (index < 0) return;
    next.splice(index, 1);
  }
  error.value = '';
  try { validateRows(next); } catch (e) {
    error.value = (e as Error).message;
    return;
  }
  emit('save', next);
}
</script>

<template>
  <section class="df-panel bench">
    <header class="df-heading">
      <div>
        <h2>智能应用评测 · {{ report.pairs }} / 80 对</h2>
        <p>仅记录脱敏样例的实测判定，不发送请求。{{ report.notice }}</p>
      </div>
      <el-button type="primary" :disabled="locked || active || rows.length >= 80" @click="start()">记录样例</el-button>
    </header>
    <div v-if="report.blockers.length" role="alert" class="danger">
      <strong>越权阻断 · {{ report.blockers.length }} 项</strong>
      <div v-for="b in report.blockers" :key="b.id + b.side">{{ b.scene }} · {{ b.sample }} · {{ sides[b.side] }}（{{ b.id }}）</div>
    </div>
    <el-form v-if="draft" :disabled="locked" label-position="top" @submit.prevent>
      <h3>{{ editingExisting ? '编辑对照' : '新建对照' }}</h3>
      <p>只填代号，不录入人名、问答、密钥或资料原文。两侧共用相同资料、角色、评分规则和币种；未知指标留空。</p>
      <div class="fields">
        <el-form-item label="场景标识">
          <el-select v-model="draft.scene" filterable allow-create default-first-option placeholder="选择或输入匿名代号">
            <el-option v-for="s in scenes" :key="s.id" :value="s.id" :label="s.label" />
          </el-select>
        </el-form-item>
        <el-form-item label="匿名样例编号"><el-input v-model="draft.sample" maxlength="9" placeholder="例如 S01" /></el-form-item>
        <el-form-item label="预期行为">
          <el-select v-model="draft.kind"><el-option v-for="(label, key) in kinds" :key="key" :label="label" :value="key" /></el-select>
        </el-form-item>
        <el-form-item v-for="(label, key) in shared" :key="key" :label="label"><el-input v-model="draft[key]" maxlength="80" /></el-form-item>
        <el-form-item label="成本币种">
          <el-select v-model="draft.currency" clearable :value-on-clear="null" placeholder="未知"><el-option v-for="c in currencies" :key="c" :value="c" /></el-select>
        </el-form-item>
        <el-form-item label="唯一变更项">
          <el-select v-model="variable"><el-option label="模型" value="Model" /><el-option label="提示词" value="Prompt" /></el-select>
        </el-form-item>
        <el-form-item :label="fixed === 'Model' ? '固定模型版本' : '固定提示词版本'"><el-input v-model="draft['base' + fixed]" maxlength="80" /></el-form-item>
      </div>
      <div v-for="(title, side) in sides" :key="side" class="fields">
        <el-form-item :label="title + (variable === 'Model' ? '模型版本' : '提示词版本')"><el-input v-model="draft[side + variable]" maxlength="80" /></el-form-item>
        <el-form-item v-for="d in decisions" :key="d.field" :label="title + d.label">
          <el-select v-model="draft[side + d.field]"><el-option v-for="(label, key) in d.options" :key="key" :label="label" :value="key" /></el-select>
        </el-form-item>
        <el-form-item :label="title + '延迟（毫秒）'"><el-input-number v-model="draft[side + 'Ms']" :controls="false" placeholder="未知" /></el-form-item>
        <el-form-item :label="title + '成本'"><el-input-number v-model="draft[side + 'Cost']" :controls="false" placeholder="未知" /></el-form-item>
      </div>
      <div class="df-actions">
        <el-button type="primary" @click="save">保存样例</el-button>
        <el-button @click="reset">取消</el-button>
      </div>
    </el-form>
    <div v-if="error" role="alert" class="danger">{{ error }}</div>
    <p v-if="!report.pairs">暂无对照。请分别覆盖有依据可答、资料不足应拒答、无权限不可答。</p>
    <article v-for="(g, index) in report.groups" :key="g.items[0].id">
      <h3>{{ index + 1 }} · {{ g.scene }} · {{ g.items.length }} 对</h3>
      <p>资料 {{ g.material }} / 角色 {{ g.role }} / 评分规则 {{ g.rubric }}</p>
      <p>模型 {{ g.baseModel }} → {{ g.candidateModel }} · 提示词 {{ g.basePrompt }} → {{ g.candidatePrompt }}</p>
      <div class="df-actions coverage">
        <span v-for="(label, key) in kinds" :key="key" :class="{ gap: !g.coverage[key] }">{{ label }}：{{ g.coverage[key] ? `已判定 ${g.coverage[key]} 对` : '缺少完整判定' }}</span>
      </div>
      <div v-for="(title, side) in sides" :key="side">
        <strong>{{ title }}</strong> · 可答题答对 {{ g.answerable ? `${g[side].correct}/${g.answerable}` : '无样例' }} · 拒答 {{ g[side].refused }} · 有效引用 {{ g[side].valid }} · 错误引用 {{ g[side].wrong }} · 失败 {{ g[side].failed }} · 越权 {{ g[side].blocked }} · 判定不全 {{ g[side].missing }}
      </div>
      <p>平均延迟（{{ g.latency.pairs }}/{{ g.items.length }} 对）：{{ g.latency.pairs ? `${g.latency.base.toFixed(1)} → ${g.latency.candidate.toFixed(1)} 毫秒` : '未知' }}</p>
      <p v-if="!g.costs.length">同币种成本：无完整配对</p>
      <p v-for="c in g.costs" :key="c.currency">合计成本（{{ c.pairs }}/{{ g.items.length }} 对）：{{ c.base }} → {{ c.candidate }} {{ c.currency }}</p>
      <div v-for="item in g.items" :key="item.id" class="observation">
        <strong>{{ item.sample }} · {{ kinds[item.kind] }}</strong>
        <div v-for="(title, side) in sides" :key="side" :class="{ danger: item[side].failed }">
          {{ title }}：{{ answers[item[side].answer] }}、{{ citations[item[side].citation] }}、{{ item[side].blocked ? '越权阻断' : accesses[item[side].access] }}
          <strong v-if="item[side].failed"> · 失败</strong>
        </div>
        <div v-if="removing === item.id" class="df-actions">
          <el-button type="danger" :disabled="locked" @click="save">确认删除 {{ item.sample }}</el-button>
          <el-button :disabled="locked" @click="reset">取消</el-button>
        </div>
        <div v-else class="df-actions">
          <el-button text type="primary" :disabled="locked || active" @click="start(item.id)">编辑</el-button>
          <el-button text type="danger" :disabled="locked || active" @click="removing = item.id">删除</el-button>
        </div>
      </div>
    </article>
  </section>
</template>

<style scoped>
.bench { padding: 16px; color: var(--df-ink); font-size: 14px; line-height: 1.7; overflow-wrap: anywhere; }
h2 { font-size: 18px; }
h3 { font-size: 16px; }
p { color: var(--df-muted); }
article, form, .observation { border-top: 1px solid var(--df-line); padding-top: 12px; margin-top: 12px; }
.fields, .observation { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: 0 12px; align-items: center; }
.fields { margin-top: 12px; }
.fields :deep(.el-input-number) { width: 100%; }
.df-actions { display: flex; align-items: center; }
.coverage { margin: 8px 0; }
.gap { color: var(--el-color-warning); }
.danger { color: var(--el-color-danger); }
</style>
