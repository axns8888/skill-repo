<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef } from 'vue';
import HandoffPanel from '@/components/HandoffPanel.vue';
import { configApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import type { ExecutionCenter, ExecutionNode, ExecutionStatus } from '@/types/execution';

const store = useConfigStore();
const directory=ref('');
const data = shallowRef<ExecutionCenter>();
const loading = ref(false);
const error = ref('');
const selection = ref<ExecutionNode>();
const taskIndex = computed(() => new Map(data.value?.tasks.map(t => [t.task_id, t])));
const itemIndex = computed(() => new Map(data.value?.tasks.flatMap(t =>
  t.items.map(i => [`${t.task_id}:${i.id}`, i] as const))));
function statusLabel(node: ExecutionNode) {
  if (!node.task_id) return '';
  if (!node.item_id) return taskIndex.value.get(node.task_id)?.summary.progress_text;
  const record = itemIndex.value.get(`${node.task_id}:${node.item_id}`);
  return record?.status_label || statuses.find(([key]) => key === record?.status)?.[1];
}
const task = computed(() => data.value?.tasks.find(t => t.task_id === selection.value?.task_id));
const item = computed(() => task.value?.items.find(i => i.id === selection.value?.item_id));
const sources = { active: '当前工单', archive: '已归档', portable: '可移交副本', offline: '离线副本' };
const statuses = [
  ['completed', '已完成', 'success'], ['in_progress', '执行中', 'primary'], ['blocked', '受阻', 'danger'],
  ['paused', '已暂停', 'info'], ['review', '待复核', 'warning'], ['pending', '待执行', 'info']
] as const;
const tone = (value: ExecutionStatus) => statuses.find(([key]) => key === value)?.[2] ?? 'info';
function time(value?: string | null) {
  if (!value) return '未知';
  return Number.isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString('zh-CN', { hour12: false });
}
function findNode(nodes: ExecutionNode[], match: (node: ExecutionNode) => boolean): ExecutionNode | undefined {
  for (const node of nodes) {
    if (match(node)) return node;
    const child = findNode(node.children ?? [], match);
    if (child) return child;
  }
}
const query = ref('');
const detail = ref<HTMLElement>();
const progress = computed(() => {
  const summary = data.value?.summary;
  if (!summary?.total) return null;
  return Math.min(100, Math.floor(summary.completed * 100 / summary.total));
});
const tree = computed(() => {
  const nodes = data.value?.tree ?? [];
  const keyword = query.value.trim().toLowerCase();
  if (!keyword) return nodes;
  function filter(list: ExecutionNode[]): ExecutionNode[] {
    return list.flatMap(node => {
      const text = [node.title, node.task_id, node.item_id, statusLabel(node)].join(' ');
      if (text.toLowerCase().includes(keyword)) return [node];
      const children = filter(node.children ?? []);
      return children.length ? [{ ...node, children }] : [];
    });
  }
  return filter(nodes);
});
const blockers = computed(() => (data.value?.tasks ?? []).flatMap(record => {
  const blocked = record.items.filter(i => i.status === 'blocked' || i.blocker);
  if (!record.blockers.length && !blocked.length) return [];
  const matches = (n: ExecutionNode) => n.task_id === record.task_id;
  const nodes = data.value?.tree ?? [];
  const target = findNode(nodes, n => matches(n) && !!n.item_id && blocked.some(i => i.id === n.item_id))
    ?? findNode(nodes, matches);
  return [{ record, target, reason: record.blockers[0] || blocked[0]?.blocker || blocked[0]?.title }];
}));
async function locate(node: ExecutionNode) {
  query.value = '';
  select(node);
  await nextTick();
  detail.value?.focus({ preventScroll: true });
  detail.value?.scrollIntoView({ block: 'start' });
}
function select(node: ExecutionNode) {
  selection.value = node;
  if (detail.value && detail.value.getBoundingClientRect().top < 0) {
    detail.value.scrollIntoView({ block: 'start' });
  }
}
async function refresh() {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const next = await configApi.executionCenter(store.scopeId);
    directory.value=next.boundProject ?? store.state?.project ?? '';
    if (next.version !== 1 || !next.summary || !Array.isArray(next.tree) || !Array.isArray(next.tasks) || !Array.isArray(next.warnings)) {
      throw Error('执行总览格式不兼容，请检查调度器版本。');
    }
    const prev = selection.value;
    data.value = next;
    selection.value = findNode(next.tree, n => !!n.task_id && n.id === prev?.id && n.task_id === prev.task_id)
      ?? blockers.value.find(b => b.target)?.target
      ?? findNode(next.tree, n => n.task_id === next.tasks[0]?.task_id && !!n.item_id)
      ?? findNode(next.tree, n => !!n.task_id && n.task_id === next.tasks[0]?.task_id);
  } catch (cause) {
    data.value = undefined;
    error.value = cause instanceof Error ? cause.message : '未能读取执行清单';
  } finally {
    loading.value = false;
  }
}
onMounted(refresh);
</script>

<template>
  <section class="df-page execution" :aria-busy="loading">
    <header class="df-heading">
      <div>
        <h1>项目执行中心</h1>
        <p>{{ directory || '尚未绑定目录' }} · 只读查看，不会恢复或派发任务</p>
      </div>
      <div class="df-actions">
        <el-button v-if="directory" icon="DataAnalysis" @click="$router.push('/delivery')">交付评估</el-button>
        <el-button icon="FolderOpened" @click="$router.push('/deploy')">项目接入</el-button>
        <el-button type="primary" icon="Refresh" :loading="loading" @click="refresh">{{ error ? '重新读取' : '刷新清单' }}</el-button>
      </div>
    </header>
    <el-skeleton v-if="loading && !data" class="df-panel padded" :rows="4" animated />
    <div v-else-if="error" class="df-panel padded stack">
      <el-alert title="无法读取执行清单" :description="error" type="error" show-icon :closable="false" />
      <div><el-button icon="Monitor" @click="$router.push('/diagnostics')">查看项目状态</el-button></div>
    </div>
    <template v-else-if="data">
      <el-alert v-for="(warning, index) in data.warnings" :key="index" type="warning" show-icon :closable="false" :title="warning" />
      <section v-if="!data.tasks.length" class="df-panel setup">
        <div class="intro">
          <el-icon :size="30" aria-hidden="true"><Tickets /></el-icon>
          <h2>暂无执行清单</h2>
          <p>{{ data.next_action || '项目登记工单后，这里会显示验收进度、阻断原因和下一步建议。' }}</p>
        </div>
        <div class="steps">
          <div>
            <span class="df-kicker">01 · 项目检查</span>
            <h3>确认当前项目</h3>
            <p>检查集成分支与调度配置，确认项目已具备执行条件。</p>
            <el-button type="primary" icon="Monitor" @click="$router.push('/diagnostics')">查看项目状态</el-button>
          </div>
          <div>
            <span class="df-kicker">02 · 执行准备</span>
            <h3>核对开发设置</h3>
            <p>确认开发模式与模型方案。在项目中登记工单后，返回这里刷新清单。</p>
            <el-button icon="Setting" @click="$router.push('/project')">打开开发配置</el-button>
          </div>
        </div>
      </section>
      <template v-else>
        <section class="df-panel padded stack">
          <div class="row">
            <h2>验收总览</h2>
            <span class="muted">更新于 {{ time(data.updated_at) }}</span>
          </div>
          <div class="overview">
            <div class="progress">
              <div class="row"><strong>{{ data.summary.progress_text }}</strong><span v-if="progress !== null">{{ progress }}%</span></div>
              <el-progress v-if="progress !== null" :percentage="progress" :show-text="false" :stroke-width="8" color="var(--df-accent)" />
            </div>
            <div class="metrics">
              <div v-for="[key, label] in statuses" :key="key" :class="key">
                <span>{{ label }}</span><strong>{{ data.summary[key] }}</strong>
              </div>
            </div>
          </div>
          <div class="action"><b>下一步</b><p>{{ data.next_action || '暂无项目级建议，请查看各工单的执行详情。' }}</p></div>
          <details v-if="blockers.length" open class="blockers">
            <summary>存在阻断的工单 · {{ blockers.length }}</summary>
            <div v-for="{ record, target, reason } in blockers" :key="record.task_id" class="row">
              <p>{{ record.title }}：{{ reason }}</p>
              <el-button v-if="target" text icon="Position" @click="locate(target)">定位详情</el-button>
            </div>
          </details>
        </section>
        <div class="workspace">
          <section class="df-panel list">
            <div class="padded stack">
              <div class="row"><h2>执行清单</h2><span class="muted">共 {{ data.tasks.length }} 个工单</span></div>
              <el-input v-model="query" aria-label="搜索执行清单" placeholder="搜索名称、编号或状态" prefix-icon="Search" clearable />
            </div>
            <el-tree :data="tree" node-key="id" :props="{ label: 'title' }" :current-node-key="selection?.id" :indent="14"
              default-expand-all highlight-current :expand-on-click-node="false" @node-click="select"
              :empty-text="query.trim() ? '未找到匹配的工单或验收项' : '没有可展示的项目树节点'">
              <template #default="{ data: node }">
                <div class="node" :class="{ group: !node.item_id }">
                  <span>{{ node.title }}</span><span v-if="statusLabel(node)" class="muted">{{ statusLabel(node) }}</span>
                </div>
              </template>
            </el-tree>
          </section>
          <section ref="detail" class="df-panel padded stack detail" tabindex="-1" aria-label="执行详情">
            <template v-if="task">
              <div>
                <div class="row"><span class="df-kicker">工单详情 · {{ task.task_id }}</span><el-tag type="info">{{ sources[task.source] }}</el-tag></div>
                <h2>{{ task.title }}</h2>
                <el-button v-if="directory" text type="primary" @click="$router.push({path:'/delivery',query:{task:task.task_id,scope:store.scopeId}})">带入试点</el-button>
                <el-button v-if="task.source==='active'" link type="primary" @click="$router.push({path:'/deploy',query:{task:task.task_id}})">核对实际路由与回执</el-button>
                <p class="muted">{{ task.stage || '阶段未知' }} · 更新于 {{ time(task.updated_at) }}</p>
              </div>
              <div class="meta"><span>工单进度　<b>{{ task.summary.progress_text }}</b></span><span>执行窗口　<b>{{ task.owner || '未记录' }}</b></span></div>
              <el-alert v-for="(reason, index) in task.blockers" :key="index" :title="reason" type="error" :closable="false" show-icon />
              <HandoffPanel v-if="directory && task.source==='active'" :project="directory" :task-id="task.task_id"/>
              <div class="action"><b>工单下一步</b><p>{{ task.next_action || '暂无建议' }}</p></div>
              <template v-if="item">
                <div class="item">
                  <div class="row"><span class="df-kicker">验收项 · {{ item.id }}</span><el-tag :type="tone(item.status)">{{ item.status_label || statusLabel(selection) }}</el-tag></div>
                  <h2>{{ item.title }}</h2>
                  <p class="muted">执行窗口：{{ item.owner || '未记录' }} · 更新于 {{ time(item.updated_at) }}</p>
                </div>
                <el-alert v-if="item.blocker" :title="item.blocker" type="error" show-icon :closable="false" />
                <p v-if="item.depends_on.length">依赖：{{ item.depends_on.join('、') }}</p>
                <p v-if="item.waiting_for.length">等待：{{ item.waiting_for.join('、') }}</p>
                <div>
                  <h3>验收条件</h3>
                  <ol v-if="item.acceptance.length"><li v-for="(line, index) in item.acceptance" :key="index">{{ line }}</li></ol>
                  <p v-else class="muted">未登记验收条件</p>
                </div>
                <el-alert v-if="item.unverified_scope.length" title="尚未验证" :description="item.unverified_scope.join('；')" type="warning" :closable="false" />
                <div>
                  <h3>验收证据 · {{ item.evidence.length }}</h3>
                  <div v-for="(entry, index) in item.evidence" :key="index" class="record">
                    <p>{{ entry.assertion }}</p><code>{{ entry.evidence_file || '未记录文件' }}</code>
                    <div class="muted">{{ time(entry.at) }}</div>
                  </div>
                </div>
                <div>
                  <h3>执行历史 · {{ item.history.length }}</h3>
                  <div v-for="(entry, index) in item.history" :key="index" class="record">
                    <span class="muted">{{ time(entry.at) }}</span> · {{ entry.result }}
                    <p>{{ entry.assertion }}</p>
                  </div>
                </div>
              </template>
              <p v-else-if="selection?.item_id" class="muted">所选验收项不存在，请核对项目树。</p>
              <p v-else class="muted">{{ task.items.length ? '选择清单中的验收项，查看证据和历史。' : '此工单暂无验收项。' }}</p>
            </template>
            <template v-else>
              <h2>{{ selection?.title || '执行详情' }}</h2>
              <p class="muted">{{ selection?.task_id ? '所选工单不存在，请核对项目树。' : '请展开分组并选择工单或验收项。' }}</p>
            </template>
          </section>
        </div>
      </template>
    </template>
  </section>
</template>

<style scoped>
.execution { container-type: inline-size; color: var(--df-ink); overflow-wrap: anywhere; font-size: 14px; line-height: 1.6; }
:where(h2,h3,p,ol) { margin: 0; }
h2 { font-size: 17px; }
h3 { font-size: 15px; }
p, li, code { white-space: pre-wrap; }
ol { padding-left: 20px; }
.muted, .intro p, .steps p, .metrics span { font-size: 13px; color: var(--df-muted); font-weight: 400; }
.padded { padding: 20px; }
.stack { display: flex; flex-direction: column; gap: 16px; }
.row, .meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.row { justify-content: space-between; }
.intro { text-align: center; padding: 36px 24px 28px; }
.intro .el-icon { color: var(--df-accent); background: var(--df-tint); width: 60px; height: 60px; border-radius: 18px; }
.intro h2, .steps h3 { margin: 10px 0 6px; }
.intro h2 { font-size: 20px; }
.steps { border-top: 1px solid var(--df-line); display: grid; grid-template-columns: 1fr 1fr; }
.steps > div { display: flex; flex-direction: column; align-items: flex-start; padding: 24px 32px; }
.steps > div + div { border-left: 1px solid var(--df-line); }
.steps p { flex: 1; margin-bottom: 18px; }
.overview { display: grid; grid-template-columns: minmax(165px, 24%) 1fr; gap: 24px; align-items: center; font-variant-numeric: tabular-nums; }
.progress { color: var(--df-accent); }
.progress strong { font-size: 22px; line-height: 1.35; }
.progress .row { margin-bottom: 10px; }
.metrics { display: grid; grid-template-columns: repeat(6, 1fr); text-align: center; }
.metrics > div { border-left: 1px solid var(--df-line); }
.metrics strong { display: block; font-size: 21px; }
.completed { color: var(--df-accent); }
.in_progress { color: var(--el-color-primary); }
.blocked, .blockers summary { color: var(--el-color-danger); }
.review { color: var(--el-color-warning); }
.action, .meta { border-radius: 9px; padding: 12px 14px; background: var(--df-soft); }
.action { display: grid; grid-template-columns: max-content 1fr; gap: 14px; background: var(--df-tint); }
.action b { color: var(--df-accent); }
.blockers summary { cursor: pointer; font-weight: 600; }
.blockers .row { margin-top: 8px; border-top: 1px solid var(--df-line); padding-top: 8px; }
.blockers p { flex: 1 1 220px; }
.workspace { display: grid; grid-template-columns: minmax(275px, 35%) minmax(0, 1fr); gap: 16px; align-items: start; }
.workspace > * { min-width: 0; }
.list { position: sticky; top: 12px; padding-bottom: 12px; }
.list .stack { gap: 12px; padding-bottom: 12px; }
.el-tree { max-height: min(58vh, 640px); overflow: auto; margin: 0 10px; background: transparent; color: var(--df-ink); }
.el-tree :deep(.el-tree-node__content) { height: auto; min-height: 38px; border-radius: 7px; }
.el-tree :deep(.el-tree-node:focus-visible > .el-tree-node__content) { outline: 2px solid var(--df-accent); outline-offset: -2px; }
.el-tree :deep(.el-tree-node.is-current > .el-tree-node__content) { background: var(--df-tint); color: var(--df-accent); }
.node { display: flex; gap: 4px 10px; flex: 1; min-width: 0; align-items: baseline; white-space: normal; padding: 8px 10px 8px 0; }
.node > span:first-child { flex: 1; }
.node .muted { max-width: 42%; }
.group { font-weight: 600; }
.detail { scroll-margin-top: 12px; }
.detail h2 { margin: 6px 0; }
.detail h3 { margin-bottom: 6px; }
.detail:focus-visible { outline: 2px solid var(--df-accent); }
.item { border-top: 1px solid var(--df-line); padding-top: 16px; }
.record { padding-left: 12px; border-left: 2px solid var(--df-line); margin-top: 12px; }
@container (max-width: 700px) {
  .workspace, .steps, .overview { grid-template-columns: minmax(0, 1fr); }
  .list { position: static; }
  .el-tree { max-height: 36vh; }
  .steps > div + div { border: 0; border-top: 1px solid var(--df-line); }
  .metrics { grid-template-columns: repeat(3, 1fr); row-gap: 12px; }
  .metrics > div:nth-child(3n+1) { border: 0; }
}
</style>
