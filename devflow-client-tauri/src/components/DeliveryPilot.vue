<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { checks, choices, createRow, evaluate, measures, safeId, validateRows, verdict } from '../lib/delivery-pilot.mjs'

type Row = Record<string, any>
type Option = { id: string; label: string }
const props = defineProps<{
  rows: Row[]; disabled: boolean; project: string; scenes: Option[]; presets: Option[]
  tasks: { id: string; status: string; source: string }[]
  seed?: { scene?: string; task?: string; preset?: string; sensitive?: boolean }
  facts?: { taskId: string; scene: string; elapsedMinutes: number | null; recoveryMinutes: number | null;
    model: string; routeVerified: boolean; status: string; notes: string[] }
}>()
const emit = defineEmits<{ save: [rows: Row[]]; editing: [active: boolean]; lookup: [id: string] }>()
const labels = { arm: '对照身份', complexity: '复杂度', risk: '风险', outcome: '人工验收结果' }
const dimensions = { ...labels, scene: '场景', days: '观察期', criteria: '验收口径' }
const draft = ref<Row | null>(null)
const original = ref('')
const error = ref('')
const requested = ref('')
const report = computed(() => evaluate(props.rows))
const facts = computed(() => requested.value && requested.value === draft.value?.id && props.facts?.taskId === requested.value ? props.facts : null)
const tasks = computed(() => props.tasks.filter(t => safeId(t.id)))
const safe = (value?: string) => safeId(value) ? value : null
const sceneName = (id: string) => props.scenes.find(item => item.id === id)?.label ?? id ?? '未知'
function edit(row?: Row) {
  if (props.disabled || draft.value || !props.project) return
  const seed = props.seed
  original.value = row?.id ?? ''
  draft.value = row ? { ...row } : {
    ...createRow(safe(seed?.task) ?? ''), scene: safe(seed?.scene),
    risk: seed?.sensitive ? '高' : null, model: safe(seed?.preset),
  }
  emit('editing', true)
}
function close() {
  draft.value = null
  error.value = requested.value = ''
  emit('editing', false)
}
watch([() => props.project, () => props.rows], close)
watch(() => draft.value?.id, () => { requested.value = '' })
function lookup() {
  if (!props.disabled && safeId(draft.value?.id)) {
    requested.value = draft.value!.id
    emit('lookup', requested.value)
  }
}
function useTime() {
  if (!draft.value || !facts.value || props.disabled) return
  if (facts.value.recoveryMinutes != null) draft.value.recovery = facts.value.recoveryMinutes
}
function save() {
  if (props.disabled || !draft.value) return
  const next = props.rows.map(row => ({ ...row }))
  const i = original.value ? next.findIndex(r => r.id === original.value) : next.length
  if (i < 0) return
  next[i] = { ...draft.value }
  try { validateRows(next) } catch (e) { error.value = (e as Error).message; return }
  error.value = ''
  emit('save', next)
}
async function remove(id: string) {
  const { project, rows } = props
  try {
    await ElMessageBox.confirm(`仅删除试点样本「${id}」，不改动原工单。`, '删除样本', {
      type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消',
    })
  } catch { return }
  if (project === props.project && rows === props.rows && !props.disabled && !draft.value) {
    emit('save', rows.filter(row => row.id !== id).map(row => ({ ...row })))
  }
}
const fmt = (value: number | null) => value == null ? '未知' : value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
function stat(metric: Row, field = 'sum') {
  return `${fmt(metric[field])}（${metric.covered}/${metric.total}）`
}
function comparison(s: Row) {
  return {
    '模型或方案别名': s.models.map(m => m ?? '未知').join('、') || '—',
    '通过 / 样本': `${s.passed} / ${s.total}`,
    '失败 · 中止 · 未验证': `${s.failed} · ${s.aborted} · ${s.unknown}`,
    '每通过一项所需人分': !s.passed ? '无通过项，不计算' : fmt(s.unit),
    '已知人工合计（人分）': stat(s.labor), '人工中位数（人分）': stat(s.labor, 'median'),
    '任务人工（人分）': stat(s.metrics.labor), '维护（人分）': stat(s.metrics.maintenance), '返工（人分）': stat(s.metrics.rework),
    '返工任务数 / 已验收': `${fmt(s.reworked.sum)} / ${s.passed}，${s.rate === null ? '比例未知' : fmt(s.rate * 100) + '%'}（${s.reworked.covered}/${s.passed}）`,
    '恢复中位数（分钟）': stat(s.metrics.recovery, 'median'), '交付中位数（分钟）': stat(s.metrics.elapsed, 'median'),
    '人工干预（次）': stat(s.metrics.interventions), '流程故障（次）': stat(s.metrics.faults), '模型用量（词元）': stat(s.metrics.tokens),
    '越权': stat(s.hazards.unauthorized), '重复写入': stat(s.hazards.duplicate), '漏验': stat(s.hazards.missed),
  }
}
const groups = computed(() => report.value.groups.map(group => ({ ...group, left: comparison(group.baseline), right: comparison(group.candidate) })))
</script>

<template>
  <section class="df-panel pilot">
    <div class="df-heading">
      <div><h3>同类任务试点 · {{ rows.length }}/80</h3><p>{{ report.note }}</p></div>
      <el-button type="primary" :disabled="disabled || !project || !!draft || rows.length >= 80" @click="edit()">记录任务</el-button>
    </div>
    <el-alert v-if="report.blockers.length" type="error" :closable="false" show-icon
      :title="`不推广：${report.blockers.map(b => b.id + ' · ' + b.reason).join('；')}`" />
    <el-form v-if="draft" label-position="top" :disabled="disabled" @submit.prevent>
      <h4>{{ original ? '编辑样本' : '新增样本' }} · 只填脱敏标识，未观测留空</h4>
      <p>标识限 80 个中英文、数字、点、下划线或短横线，不填路径、密钥或业务原文。工单完成不等于通过验收。</p>
      <div class="grid">
        <el-form-item label="工单编号">
          <el-input v-model="draft.id" aria-label="工单编号" :readonly="!!original" placeholder="实际编号或对照编号" />
        </el-form-item>
        <el-form-item v-if="!original && tasks.length" label="选用已有工单">
          <el-select filterable :model-value="draft.id || undefined" @change="id => draft.id = id">
            <el-option v-for="task in tasks" :key="task.id" :label="task.id" :value="task.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="只读查询"><el-button :disabled="!safeId(draft.id)" @click="lookup">读取工单</el-button></el-form-item>
      </div>
      <div v-if="facts" class="facts">
        <p>状态：{{ facts.status || '未知' }} · 场景：{{ sceneName(safe(facts.scene)) }} · 路由：{{ facts.routeVerified && safe(facts.model) || '未核实' }}</p>
        <p>派发至本阶段完成 {{ fmt(facts.elapsedMinutes) }} 分钟 · 交权至首次完成 {{ fmt(facts.recoveryMinutes) }} 分钟。阶段耗时不计作完整交付周期或人工投入。</p>
        <p v-for="(note,i) in facts.notes" :key="i">{{ note }}</p>
        <div class="df-actions">
          <el-button :disabled="facts.recoveryMinutes == null" @click="useTime">带入恢复耗时</el-button>
          <el-button v-if="safe(facts.scene)" @click="draft.scene = facts.scene">带入场景</el-button>
          <el-button v-if="facts.routeVerified && safe(facts.model)" @click="draft.model = facts.model">带入已核实模型</el-button>
        </div>
      </div>
      <h4>对照条件</h4>
      <p>低风险可用直接开发作基线；重大项目保留计划与门禁。比较从开始到验收的投入，不按调用单价切换路由。</p>
      <p v-if="!original && seed?.sensitive">已按风险勾选预填“高”。请核对风险与业务正反例，保存样本即确认表中选择。</p>
      <p v-if="!original && safe(seed?.preset)">预填方案别名：{{ seed.preset }}。这是所选方案，不是实际路由回执，请核对后保存。</p>
      <div class="grid">
        <el-form-item label="场景">
          <el-select v-model="draft.scene" filterable clearable :value-on-clear="null" placeholder="未知">
            <el-option v-for="s in scenes.filter(s => safeId(s.id))" :key="s.id" :label="s.label" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item v-for="(label,key) in labels" :key="key" :label="label">
          <el-select v-model="draft[key]" clearable :value-on-clear="null" placeholder="未知">
            <el-option v-for="item in choices[key]" :key="item" :value="item" />
          </el-select>
        </el-form-item>
        <el-form-item label="验收口径标识"><el-input :model-value="draft.criteria" placeholder="如 权限-v1" @input="v => draft.criteria = v || null" /></el-form-item>
        <el-form-item label="同一观察期（天）"><el-input-number v-model="draft.days" :controls="false" placeholder="未知" /></el-form-item>
        <el-form-item label="模型或方案别名">
          <el-select v-model="draft.model" clearable :value-on-clear="null" filterable allow-create default-first-option placeholder="选择或输入后回车">
            <el-option v-for="p in presets.filter(p => safeId(p.id))" :key="p.id" :label="p.label" :value="p.id" />
          </el-select>
        </el-form-item>
      </div>
      <h4>业务核验 · {{ verdict(draft) }}</h4>
      <p>高风险先确定能推翻完成结论的反例。例如管理员可操作，普通账号必须被拒绝；无普通账号可测则反例留空，不能判通过。</p>
      <div class="grid">
        <el-form-item v-for="(label,key) in checks" :key="key" :label="String(label)">
          <el-select v-model="draft[key]" clearable :value-on-clear="null" placeholder="未知">
            <el-option label="是" :value="true" /><el-option label="否" :value="false" />
          </el-select>
        </el-form-item>
      </div>
      <h4>人工与耗时</h4>
      <p>任务人工含记录、确认、换窗、重读、失败补救、排障与复核；维护和返工另计，不重复。恢复从换窗算到首次有效推进。观察期未满，返工结果留空；确认没有才填零。</p>
      <div class="grid">
        <el-form-item v-for="(label,key) in measures" :key="key" :label="String(label)">
          <el-input-number v-model="draft[key]" :controls="false" placeholder="未知" />
        </el-form-item>
      </div>
      <el-alert v-if="error" type="error" :closable="false" :title="error" />
      <div class="df-actions"><el-button type="primary" @click="save">保存样本</el-button><el-button @click="close">取消</el-button></div>
    </el-form>
    <p v-if="!rows.length">暂无样本。可选取同场景、复杂度、风险、观察期和验收口径的任务，分别记录基线与候选。</p>
    <template v-else>
      <div v-for="row in rows" :key="row.id" class="sample df-heading">
        <div><strong>{{ row.id }}</strong> · {{ sceneName(row.scene) }} · {{ row.arm ?? '未分组' }}
          <p>{{ row.model ?? '模型未知' }} · {{ verdict(row) }} · 交付 {{ fmt(row.elapsed) }} 分钟</p>
        </div>
        <div class="df-actions">
          <el-button :disabled="disabled || !!draft" @click="edit(row)">编辑</el-button>
          <el-button type="danger" plain :disabled="disabled || !!draft" @click="remove(row.id)">删除</el-button>
        </div>
      </div>
      <h4>同类对照 · {{ groups.length }} 组</h4>
      <p>缺少分组条件 {{ report.unmatched.length }}/{{ rows.length }}，不判优。括号为已知数 / 应记录数，部分覆盖只统计已知值。单位人工含失败、中止、维护及返工。</p>
      <details v-if="report.unmatched.length">
        <summary>查看未分组原因</summary>
        <p v-for="r in report.unmatched" :key="r.id">{{ r.id }} 缺少：{{ r.missing.map(k => dimensions[k]).join('、') }}</p>
      </details>
      <details v-for="(group,i) in groups" :key="i" :open="i === 0">
        <summary>{{ sceneName(group.scene) }} · {{ group.complexity }} · {{ group.risk }}风险 · {{ group.days }} 天 · {{ group.criteria }}</summary>
        <p>{{ group.advice }}</p>
        <table>
          <thead><tr><th>指标</th><th>基线</th><th>候选</th></tr></thead>
          <tbody><tr v-for="(value,label) in group.left" :key="label"><th scope="row">{{ label }}</th><td>{{ value }}</td><td>{{ group.right[label] }}</td></tr></tbody>
        </table>
      </details>
    </template>
  </section>
</template>

<style scoped>
.pilot { padding:clamp(12px, 2vw, 24px); overflow-wrap:anywhere; color:var(--df-ink); font-size:14px; }
.pilot p { color:var(--df-muted); font-size:13px; line-height:1.65; margin:6px 0 12px; }
.pilot h4, .sample, details { border-top:1px solid var(--df-line); margin:12px 0 0; padding-top:14px; }
.pilot .df-actions { display:flex; margin:8px 0; }
.grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr)); gap:0 16px; }
.grid :deep(.el-input-number) { width:100%; }
.grid :deep(.el-form-item), .sample > div { min-width:0; }
.facts { border-inline-start:3px solid var(--df-accent); padding-inline-start:14px; }
summary { cursor:pointer; font-weight:600; padding:6px 0; line-height:1.6; }
table { table-layout:fixed; width:100%; font-size:13px; font-variant-numeric:tabular-nums; border-collapse:collapse; }
td, th { padding:8px 4px; text-align:right; border-bottom:1px solid var(--df-line); }
th:first-child { text-align:left; }
tbody th { font-weight:400; color:var(--df-muted); }
thead { color:var(--df-accent); }
</style>
