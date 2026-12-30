<script lang="ts">
const checks = {
  registration: ['工单与工作区', '核实主目录、唯一登记及工作树持权；归档或离线副本不能直接接续。'],
  authority: ['原执行权', '确认旧窗口停写并交权，排除在途、锁、当前短单相关暂停或未决结果。心跳超时不代表终止。'],
  stage: ['阶段与时效', '需有 24 小时内的完成或让渡记录。运行中、失败、过期或待裁决均须复核。'],
  evidence: ['原始回执', '核对派发与交权事件、回执身份、证据文件及下一短单；不要重发原操作。'],
  version: ['提交与快照', '本机提交缺失、无法解析或与回执不一致。非版本库需另行核实工作区。'],
  config: ['项目配置', '对照标准模型表、关联预设与派发时摘要。缺失、旧版无快照或不一致时先查原记录。'],
  route: ['派发与接管路由', '核实派发声明、平台请求头与当前选模。不能用现行配置补写历史。'],
  stability: ['读取一致性', '预检期间记录变化或无法复核。保留现场，等写入结束后重新预检。']
} as const;
type Check = keyof typeof checks;
const ids = Object.keys(checks) as Check[];
const fields = { task: '工单', mode: '工作区模式', location: '本地工作区', stage: '阶段', state: '阶段状态',
  config: '配置', head: '当前提交', snapshot: '回执快照', receipt: '交权回执', route: '路由', nextUnit: '当前短工单' } as const;
const states = { ready: '已就绪', running: '运行中', completed: '阶段已完成', failed: '失败或中断', unknown: '状态未知' };
const modes = { single: '单工作区', worktree: '独立工作树', unknown: '模式未知' };
type Summary = { schema: 'devflow.handoff.v1'; checkedAt: string; blocks: Check[]; stage: string; state: keyof typeof states;
  mode: keyof typeof modes; task: string; location: string; config: string | null; head: string | null;
  snapshot: string | null; receipt: string | null; route: string | null; nextUnit?: string | null };
type Report = { blocked: boolean; checks: { id: Check; level: 'ok' | 'warn' | 'block' }[]; summary: Summary };
const limit = 4096;
const isDigest = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// 两端均只接受固定版本的完整摘要。导入内容仅在内存中比对，永不作为本地报告或命令参数。
export function parseSummary(text: string): Summary {
  if (text.length > limit || new TextEncoder().encode(text).length > limit) throw Error();
  const raw = text.replace(/^\uFEFF/, '');
  const s = JSON.parse(raw);
  const keys = ['schema', 'checkedAt', 'blocks', ...Object.keys(fields).filter(k=>k!=='nextUnit'||Object.hasOwn(s??{},k))];
  if (!s || typeof s !== 'object' || Array.isArray(s) || Object.keys(s).length !== keys.length ||
      !keys.every(k => Object.hasOwn(s, k)) || s.schema !== 'devflow.handoff.v1' ||
      typeof s.checkedAt !== 'string' || new Date(s.checkedAt).toISOString() !== s.checkedAt ||
      typeof s.stage !== 'string' || !/^(P[0-5]|unknown)$/.test(s.stage) ||
      typeof s.mode !== 'string' || !Object.hasOwn(modes, s.mode) ||
      typeof s.state !== 'string' || !Object.hasOwn(states, s.state) ||
      !isDigest(s.task) || !isDigest(s.location) ||
      ![s.config, s.head, s.snapshot, s.receipt, s.route, s.nextUnit ?? null].every(v => v === null || isDigest(v)) ||
      !Array.isArray(s.blocks) || s.blocks.length > ids.length || new Set(s.blocks).size !== s.blocks.length ||
      !s.blocks.every((code: Check) => ids.includes(code)) ||
      // 枚举值均不含空白；拒绝重复键或转义后歧义。
      raw.replace(/\s/g, '') !== JSON.stringify(s)) throw Error();
  return s;
}
export function compareSummary(local: Summary, incoming: Summary, now = Date.now()) {
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const display = (s: Summary, key: keyof typeof fields) => {
    if (key === 'state') return states[s.state];
    if (key === 'mode') return modes[s.mode];
    const value = s[key];
    if (!value || value === 'unknown') return '未知';
    return value.length === 64 ? `${value.slice(0, 10)}…` : value;
  };
  const changes = keys.filter(k => k==='nextUnit' ? (local[k]??null)!==(incoming[k]??null) : local[k]!==incoming[k]).map(k => ({
    field: fields[k], incoming: display(incoming, k), local: display(local, k)
  }));
  const different = changes.map(change => change.field);
  const missing = keys.filter(k => k==='nextUnit' ? (!!local[k]!==!!incoming[k]) : [local[k], incoming[k]].some(v => v === null || v === 'unknown')).map(k => fields[k]);
  const expired = [local, incoming].some(s => Date.parse(s.checkedAt) > now || now - Date.parse(s.checkedAt) > 86400000);
  const blocked = Boolean(expired || different.length || missing.length || local.blocks.length || incoming.blocks.length);
  return { blocked, different, changes, missing, expired };
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { invoke } from '@tauri-apps/api/core';

const props = defineProps<{ project: string; taskId: string }>();
const report = shallowRef<Report>();
const incoming = shallowRef<Summary>();
const draft = ref(''), problem = ref(''), feedback = ref(''), busy = ref(false);
const picker = ref<HTMLInputElement>();
const summary = computed(() => report.value?.summary);
const exported = computed(() => summary.value ? JSON.stringify(summary.value, null, 2) : '');
const comparison = computed(() => incoming.value && summary.value ? compareSummary(summary.value, incoming.value) : null);
const localTime = (stamp: string) => new Date(stamp).toLocaleString('zh-CN', { hour12: false });
const blockedNames = (codes: Check[]) => codes.map(code => checks[code][0]).join('、');
let serial = 0;
function reset() {
  serial++; busy.value = false; report.value = incoming.value = undefined;
  draft.value = problem.value = feedback.value = '';
}
watch(() => [props.project, props.taskId], reset, { flush: 'sync' });
onBeforeUnmount(() => { serial++; });

async function inspectLocal(mode: 'local' | 'paste' | 'file', file?: File) {
  if (busy.value || !props.project || !props.taskId) return;
  const seq = ++serial;
  busy.value = true; problem.value = feedback.value = ''; incoming.value = undefined;
  let foreign: Summary | undefined;
  try {
    if (mode !== 'local') {
      if (mode === 'file' && (!file || file.size > limit)) throw Error();
      foreign = parseSummary(file ? await file.text() : draft.value);
      if (seq !== serial) return;
      draft.value = '';
    }
  } catch {
    if (seq === serial) {
      busy.value = false; draft.value = '';
      problem.value = '未对照。请使用本面板生成的完整脱敏摘要，文件不超过 4 千字节。';
    }
    return;
  }
  report.value = undefined;
  try {
    const data = await invoke<Report>('project_deployment', {
      payload: { action: 'handoffCheck', project: props.project, taskId: props.taskId }
    });
    if (seq !== serial) return;
    const safe = parseSummary(JSON.stringify(data.summary));
    if (!Array.isArray(data.checks) || data.checks.length !== ids.length || data.blocked !== Boolean(safe.blocks.length) ||
        data.checks.some((row, i) => row.id !== ids[i] || !['ok', 'warn', 'block'].includes(row.level) ||
          safe.blocks.includes(row.id) !== (row.level === 'block'))) throw Error();
    report.value = { ...data, summary: safe }; incoming.value = foreign;
  } catch {
    if (seq === serial) problem.value = '本机预检未完成。请核实绑定目录、登记和文件权限，勿重复派发。';
  } finally { if (seq === serial) busy.value = false; }
}
function fromFile() {
  const file = picker.value?.files?.[0];
  if (picker.value) picker.value.value = '';
  if (file) void inspectLocal('file', file);
}
async function copy() {
  if (!exported.value) return;
  const seq = serial;
  try {
    await navigator.clipboard.writeText(exported.value);
    if (seq === serial) feedback.value = '已复制本机摘要。';
  } catch { if (seq === serial) feedback.value = '复制失败，请展开本机摘要并手动复制。'; }
}
function save() {
  if (!exported.value) return;
  try {
    const url = URL.createObjectURL(new Blob([exported.value], { type: 'application/json;charset=utf-8' }));
    try {
      const link = document.createElement('a');
      link.href = url; link.download = 'devflow-handoff.json'; link.click();
      feedback.value = '已请求保存本机摘要，请核对下载结果。';
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  } catch { feedback.value = '无法下载，请复制本机摘要后自行保存。'; }
}
</script>

<template>
  <section class="handoff" aria-label="只读交接预检" :aria-busy="busy">
    <div class="bar">
      <strong>工单交接</strong>
      <el-button type="primary" plain :loading="busy" :disabled="!project || !taskId" @click="inspectLocal('local')">交接预检</el-button>
    </div>
    <p>只核对本机原始记录，不依赖展示缓存。请先确认旧执行者已停写；预检和摘要都不授予执行权。</p>
    <p v-if="!project || !taskId">请绑定本地主目录并选择工单。</p>
    <p v-if="problem" role="alert" class="warning">{{ problem }}</p>
    <template v-if="report && summary">
      <div class="status" role="status">
        <strong>{{ report.blocked ? `暂停接续：${summary.blocks.length} 项待核实` : '未发现记录冲突，仍需人工核实交权' }}</strong>
        <span>{{ localTime(summary.checkedAt) }} · {{ modes[summary.mode] }} · {{ summary.stage === 'unknown' ? '阶段未知' : summary.stage }} · {{ states[summary.state] }}</span>
      </div>
      <ul class="list">
        <li v-for="row in report.checks" :key="row.id">
          <div class="bar">
            <b>{{ checks[row.id][0] }}</b>
            <el-tag size="small" :type="row.level === 'ok' ? 'success' : row.level === 'block' ? 'danger' : 'warning'">
              {{ row.level === 'ok' ? '已核对' : row.level === 'block' ? '阻断' : '仅提交一致' }}
            </el-tag>
          </div>
          <p v-if="row.level === 'block'">{{ checks[row.id][1] }}</p>
        </li>
      </ul>
      <p>未重算业务文件快照，也未验证模型调用或交付结果。请另查未提交改动和当前授权。</p>
      <div class="df-actions tools">
        <el-button @click="copy">复制本机摘要</el-button>
        <el-button @click="save">保存本机摘要</el-button>
      </div>
      <p v-if="feedback" role="status">{{ feedback }}</p>
      <details>
        <summary>查看本机脱敏摘要</summary>
        <el-input type="textarea" aria-label="本机脱敏摘要" :model-value="exported" :rows="6" readonly/>
      </details>
    </template>
    <details v-if="project && taskId">
      <summary>导入或粘贴摘要对照</summary>
      <p>仅接收交接摘要，不要粘贴原始日志。对照会重读本机，不会写入项目或恢复原执行权。</p>
      <el-input v-model="draft" type="textarea" aria-label="粘贴其他工作区的脱敏摘要" placeholder="粘贴其他工作区复制的脱敏摘要"
        :rows="3" :disabled="busy" @input="incoming = undefined; problem = ''"/>
      <div class="df-actions tools">
        <el-button :disabled="busy || !draft.trim()" @click="inspectLocal('paste')">与本机对照</el-button>
        <el-button :disabled="busy" @click="picker?.click()">导入摘要文件</el-button>
        <input ref="picker" hidden type="file" accept=".json,application/json" @change="fromFile"/>
      </div>
      <div v-if="comparison && incoming" class="status" role="status">
        <strong>{{ comparison.blocked ? '暂停接续，先核实以下差异或阻断' : '摘要字段相同，不能证明交权或来源真实' }}</strong>
        <span>导入摘要时间：{{ localTime(incoming.checkedAt) }}</span>
        <span v-if="comparison.expired">摘要超过 24 小时或时间在未来，请重新预检。</span>
        <template v-if="comparison.changes.length">
          <span>以下字段不同。摘要只显示前十位，对照使用完整值。</span>
          <div v-for="row in comparison.changes" :key="row.field" class="diff">
            <b>{{ row.field }}</b><span>导入：{{ row.incoming }}</span><span>本机：{{ row.local }}</span>
          </div>
        </template>
        <span v-if="comparison.missing.length">无法核实：{{ comparison.missing.join('、') }}</span>
        <span v-if="incoming.blocks.length">导入时阻断：{{ blockedNames(incoming.blocks) }}</span>
        <span v-if="summary?.blocks.length">本机阻断：{{ blockedNames(summary.blocks) }}</span>
      </div>
    </details>
  </section>
</template>

<style scoped>
.handoff { container-type: inline-size; min-width: 0; display: grid; gap: 10px; border-block: 1px solid var(--df-line); padding-block: 14px; color: var(--df-ink); overflow-wrap: anywhere; }
.bar, .tools { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.bar { justify-content: space-between; }
.tools :deep(.el-button) { margin: 0; }
.handoff p, .status span { margin: 0; color: var(--df-muted); font-size: 13px; line-height: 1.6; }
.status { display: grid; gap: 5px; background: var(--df-soft); border-left: 3px solid var(--df-accent); padding: 10px 12px; }
.list { list-style: none; padding: 0; margin: 0; display: grid; gap: 6px 20px; }
.list li { padding: 5px 0; border-bottom: 1px solid var(--df-line); }
.diff { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 12px; border-top: 1px solid var(--df-line); padding-top: 5px; }
.diff b { grid-column: 1 / -1; }
.list p, .handoff details > :not(summary) { margin-top: 8px; }
.handoff .warning { color: var(--el-color-danger); }
.handoff summary { cursor: pointer; font-weight: 600; color: var(--df-accent); line-height: 2; }
.handoff summary:focus-visible { outline: 2px solid var(--df-accent); }
@container (min-width: 540px) { .list { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@container (max-width: 360px) { .tools :deep(.el-button) { width: 100%; } .diff { grid-template-columns: minmax(0, 1fr); } }
</style>
