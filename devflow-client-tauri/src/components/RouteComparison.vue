<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ModelConfig } from '@/types/config';
import type { Verification } from '@/lib/deploy-workbench';
import { sceneGroup } from '@/lib/display-order.js';
import { useDisplayOrder } from '@/lib/use-display-order.js';
import { compareRoutes, filterRoutes, routeText } from '@/lib/route-comparison.mjs';

const props = defineProps<{
  candidate?: ModelConfig | null; disk: ModelConfig; diskHash?: string; origin: string;
  report?: (Verification & { configHash?: string; preset?: string }) | null;
}>();
const open = ref(false), filter = ref('all'), search = ref('');
const comparison = computed(() => compareRoutes(props));
const { rows } = useDisplayOrder('scenes', () => comparison.value.rows, row => row.id, () => comparison.value.stages);
const task = computed(() => comparison.value.task);
const visible = computed(() => filterRoutes(rows.value, filter.value, search.value));
const changed = computed(() => filterRoutes(rows.value, 'changes').length);
const flagged = computed(() => filterRoutes(rows.value, 'issues').length);
const sides = ['candidate', 'disk'] as const;
function showRows(mode: string) { filter.value = mode; search.value = ''; }
function preset(doc: ModelConfig) {
  return [doc.presets[doc.active_preset]?.label, doc.active_preset].filter(Boolean).join(' · ');
}
</script>

<template>
  <section class="df-panel comparison" aria-label="路由对照">
    <div class="df-heading">
      <div>
        <h2>路由对照</h2>
        <p>{{ rows.length }} 个场景，{{ changed }} 个有差异或覆盖，{{ flagged }} 个待核对。{{ comparison.gap || '已取得同版阶段路由，不代表调用成功' }}。</p>
      </div>
      <el-button :aria-expanded="open" @click="open = !open">{{ open ? '收起对照' : '展开对照' }}</el-button>
    </div>
    <template v-if="open">
      <div class="sources">
        <div><strong>客户端候选</strong><p>{{ origin }}</p><p>{{ candidate ? preset(candidate) : '未载入，暂不比较候选差异' }}</p></div>
        <div><strong>项目磁盘</strong><p>{{ preset(disk) }}</p><p :title="diskHash">文件摘要：{{ diskHash?.slice(0, 12) || '未知' }}</p></div>
        <div><strong>运行时核验</strong><p :class="{ warn: comparison.gap }">{{ comparison.gap || '调度已加载项目方案' }}</p>
          <p v-if="report?.configHash" :title="report.configHash">{{ report.preset || '方案未知' }} · {{ report.configHash.slice(0, 12) }}</p>
        </div>
      </div>
      <p v-if="comparison.invalidCandidate || comparison.invalidDisk" class="warn">
        {{ comparison.invalidCandidate ? '候选方案无法完整解析。' : '' }}{{ comparison.invalidDisk ? '磁盘方案无法完整解析。' : '' }}局部结果仅用于定位问题，不代表方案可用。
      </p>
      <p v-if="comparison.unbound.length" class="warn">未归入场景的阶段：{{ comparison.unbound.join('、') }}。请核对场景绑定与来源。</p>
      <details v-if="comparison.models.length">
        <summary>模型目录：{{ comparison.models.length }} 个档位有差异或被禁用（含未分配档位）</summary>
        <ul><li v-for="model in comparison.models" :key="model.id"><strong>{{ model.id }}</strong>：{{ model.changes.join('、') }}</li></ul>
      </details>
      <div v-if="task" class="record">
        <strong>{{ task.historical ? '历史工单' : '工单' }} {{ task.id }} · {{ task.stage }} · {{ task.status }} · {{ task.source }}</strong>
        <p :title="task.hash">场景：{{ task.scene || '未绑定' }}　方案：{{ task.preset || '未知' }}　文件摘要：{{ task.hash.slice(0, 12) || '未知' }}</p>
        <template v-if="task.gap">
          <p class="warn">{{ task.gap }}，仅单列记录，不关联当前场景。</p>
          <p>声明：{{ routeText(task.expected) }}</p><p>请求头：{{ routeText(task.actual) }}</p>
        </template>
        <el-button v-else text type="primary" @click="showRows('task')">只看此工单</el-button>
      </div>
      <p v-else>要核对一个工单，请在「运行时验证」中查询回执。未查询或缺少可核实的请求头时，实际路由未知。</p>
      <div class="filters">
        <label>筛选
          <el-select v-model="filter" aria-label="路由对照筛选">
            <el-option value="all" :label="`全部场景（${rows.length}）`" />
            <el-option value="changes" :label="`只看差异或覆盖（${changed}）`" />
            <el-option value="issues" :label="`待核对（${flagged}）`" />
            <el-option value="task" label="当前工单" :disabled="!task || !!task.gap" />
          </el-select>
        </label>
        <label>搜索<el-input v-model="search" clearable aria-label="搜索对照场景、模型或阶段" placeholder="场景、模型或阶段" /></label>
        <span role="status" aria-atomic="true">显示 {{ visible.length }} / {{ rows.length }} 个场景</span>
      </div>
      <p>阶段加载不含工单覆盖。请求头只说明该次会话选模，不证明调用成功、外部执行器可用或完成视觉验收。子任务方案仅在原生父会话开启普通子智能体且获授权时适用。</p>
      <table v-if="visible.length" aria-label="逐场景路由对照">
        <thead><tr><th scope="col">场景与差异</th><th scope="col">客户端候选</th><th scope="col">项目磁盘与加载</th><th scope="col">工单声明与回执</th></tr></thead>
        <tbody>
          <tr v-for="row in visible" :key="row.id">
            <th scope="row">
              <p>{{ sceneGroup(row.id, comparison.stages) }}</p>
              <strong>{{ row.label }}</strong><p>{{ row.id }}</p>
              <p v-if="row.changes.length" class="warn">{{ row.changes.join('、') }}</p>
              <p v-for="issue in row.issues" :key="issue" class="warn">{{ issue }}</p>
            </th>
            <td v-for="key in sides" :key="key">
              <strong class="narrow">{{ key === 'disk' ? '项目磁盘与加载' : '客户端候选' }}</strong>
              <p v-if="!row[key]">{{ key === 'candidate' && !candidate ? '未载入' : '无此场景' }}</p>
              <template v-else>
                <strong v-if="row[key].browser">{{ row[key].browser }}</strong>
                <p v-if="row[key].browserModel">{{ routeText(row[key].browserModel) }}</p>
                <p v-if="row[key].browser">以下为普通调度配置，不决定浏览器执行方式：</p>
                <strong>{{ row[key].tier || '缺少档位' }}</strong> · {{ row[key].source }}
                <div>{{ routeText(row[key].route) }}</div>
                <p>{{ [row[key].strength, row[key].team, ...row[key].stages].filter(Boolean).join(' · ') }}</p>
                <p v-if="row[key].needsVision && row[key].vision">已声明视觉能力，未实测</p>
                <p v-if="row[key].child" class="child">
                  子任务 {{ row[key].child.preset }} / {{ row[key].child.tier }}：{{ routeText(row[key].child.route) }}
                  <span v-if="row[key].child.native">（外部原生强度待核实）</span>
                </p>
                <p v-for="issue in row[key].issues" :key="issue" class="warn">{{ issue }}</p>
              </template>
              <template v-if="key === 'disk' && row.disk">
                <p v-if="!row.loaded.length">{{ comparison.gap ? '加载情况未知' : '无单独的阶段加载记录' }}</p>
                <p v-for="entry in row.loaded" :key="entry.stage" class="loaded">
                  {{ entry.stage }} · {{ entry.source }} · {{ entry.route ? '已加载' : '路由未知' }}
                  <span v-if="entry.changed">：{{ entry.tier }} · {{ routeText(entry.route) }}</span>
                </p>
              </template>
            </td>
            <td>
              <strong class="narrow">工单声明与回执</strong>
              <template v-if="row.task">
                <strong>{{ row.task.stage }} · {{ row.task.source }}</strong>
                <div>声明：{{ routeText(row.task.expected) }}</div>
                <p>{{ row.task.historical ? '历史回执 · ' : '' }}请求头：{{ routeText(row.task.actual) }}</p>
              </template>
              <p v-else>无对应工单，实际未知</p>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-else>没有符合条件的场景。<el-button text type="primary" @click="showRows('all')">清除筛选</el-button></div>
    </template>
  </section>
</template>

<style scoped>
.comparison { display:grid; grid-template-columns:minmax(0,1fr); gap:14px; container-type:inline-size; padding:clamp(14px,2vw,20px); color:var(--df-ink); overflow-wrap:anywhere; font-size:14px; line-height:1.55; }
h2 { margin:0; font-size:16px; }
p, .filters { margin:3px 0; font-size:13px; color:var(--df-muted); }
.sources { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr)); gap:12px; background:var(--df-soft); padding:12px; border-radius:8px; }
.record { padding-left:12px; border-inline-start:3px solid var(--df-control); }
.warn { color:var(--df-amber); font-weight:600; }
summary { cursor:pointer; color:var(--df-accent); padding-block:5px; }
summary:focus-visible { outline:2px solid var(--df-accent); outline-offset:2px; }
ul { margin:4px 0; padding-inline-start:20px; }
.filters, .filters label { display:flex; align-items:center; gap:10px; }
.filters { flex-wrap:wrap; gap:12px; }
.filters label { flex:1 1 240px; min-width:0; }
.filters :is(.el-input,.el-select) { flex:1; min-width:0; }
table { border-collapse:collapse; table-layout:fixed; width:100%; font-size:13px; }
th, td { text-align:left; vertical-align:top; padding:10px; border-bottom:1px solid var(--df-line); }
thead th { background:var(--df-soft); font-weight:600; }
thead th:first-child { width:19%; }
tbody th { font-weight:400; }
tbody th strong { font-size:14px; }
.loaded { color:var(--df-accent); }
.child { border-inline-start:2px solid var(--df-line); padding-inline-start:8px; }
.narrow { display:none; }
@container (max-width:800px) {
  table, tbody { display:block; }
  thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
  tbody tr { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); border-bottom:1px solid var(--df-line); }
  tbody th, td { display:block; border:0; }
  tbody th { grid-column:1/-1; background:var(--df-soft); }
  td:last-child { grid-column:1/-1; padding-top:0; }
  .narrow { display:block; color:var(--df-muted); margin-bottom:4px; }
}
@container (max-width:490px) {
  tbody tr { grid-template-columns:minmax(0,1fr); }
  td + td { border-top:1px dashed var(--df-line); }
  td:last-child { padding-top:10px; }
}
</style>
