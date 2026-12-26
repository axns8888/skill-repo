<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue';
import { configApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import type { ExecutionCenter, ExecutionNode, ExecutionStatus } from '@/types/execution';

const store = useConfigStore();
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
  return itemIndex.value.get(`${node.task_id}:${node.item_id}`)?.status_label;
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
function select(node: ExecutionNode) {
  selection.value = node;
}
async function refresh() {
  if (loading.value) return;
  loading.value = true;
  error.value = '';
  try {
    const next = await configApi.executionCenter();
    if (next.version !== 1 || !next.summary || !Array.isArray(next.tree) || !Array.isArray(next.tasks) || !Array.isArray(next.warnings)) {
      throw Error('执行总览格式不兼容，请检查调度器版本。');
    }
    const prev = selection.value;
    selection.value = findNode(next.tree, n => !!n.task_id && n.id === prev?.id && n.task_id === prev.task_id)
      ?? findNode(next.tree, n => n.task_id === next.tasks[0]?.task_id && !!n.item_id)
      ?? findNode(next.tree, n => !!n.task_id && n.task_id === next.tasks[0]?.task_id);
    data.value = next;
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
  <section class="execution" :aria-busy="loading">
    <el-card class="tk-card" shadow="never">
      <template #header>
        <div class="tk-card-title">
          <span>项目执行中心</span>
          <el-button type="primary" plain icon="Refresh" :loading="loading" @click="refresh">{{ error ? '重试' : '刷新' }}</el-button>
        </div>
      </template>
      <div class="tk-note">{{ store.state?.project || '当前项目' }} · 只读，不会自动恢复或派发任务</div>
      <el-skeleton v-if="loading && !data" :rows="3" animated />
      <el-alert v-else-if="error" type="error" :closable="false" show-icon :title="error" />
      <template v-else-if="data">
        <div class="overview">
          <strong>验收进度 {{ data.summary.progress_text }}</strong>
          <el-tag v-for="[key, label, color] in statuses" :key="key" :type="color">{{ label }} {{ data.summary[key] }}</el-tag>
          <span class="tk-note">更新于 {{ time(data.updated_at) }}</span>
        </div>
        <p v-if="data.next_action"><b>下一步：</b>{{ data.next_action }}</p>
        <el-alert v-for="(warning, index) in data.warnings" :key="index" type="warning" show-icon :closable="false" :title="warning" />
        <el-empty v-if="!data.tasks.length" description="暂无可展示的执行清单，请确认已关联项目并登记工单。" />
      </template>
    </el-card>
    <div v-if="data?.tasks.length" class="workspace">
      <el-card class="tk-card" shadow="never">
        <template #header>执行清单 · {{ data.tasks.length }} 个工单</template>
        <el-tree :data="data.tree" node-key="id" :props="{ label: 'title' }" :current-node-key="selection?.id"
          default-expand-all highlight-current :expand-on-click-node="false" @node-click="select">
          <template #default="{ data: node }">
            <span class="node">{{ node.title }} <small class="tk-note">{{ statusLabel(node) }}</small></span>
          </template>
        </el-tree>
      </el-card>
      <el-card v-if="task" class="tk-card detail" shadow="never">
        <template #header>
          <div class="heading"><strong>{{ task.title }}</strong><el-tag type="info">{{ sources[task.source] }}</el-tag></div>
          <div class="tk-note">{{ task.task_id }} · {{ task.stage || '阶段未知' }} · {{ time(task.updated_at) }}</div>
        </template>
        <p><b>工单进度：</b>{{ task.summary.progress_text }}</p>
        <p><b>执行窗口：</b>{{ task.owner || '未记录' }}</p>
        <el-alert v-for="(reason, index) in task.blockers" :key="index" :title="reason" type="error" :closable="false" show-icon />
        <p><b>恢复或下一动作：</b>{{ task.next_action || '暂无建议' }}</p>
        <template v-if="item">
          <div class="heading item"><el-tag :type="tone(item.status)">{{ item.status_label }}</el-tag><strong>{{ item.title }}</strong></div>
          <div class="tk-note">{{ item.id }} · 执行窗口：{{ item.owner || '未记录' }} · {{ time(item.updated_at) }}</div>
          <el-alert v-if="item.blocker" :title="item.blocker" type="error" show-icon :closable="false" />
          <p v-if="item.depends_on.length">依赖：{{ item.depends_on.join('、') }}</p>
          <p v-if="item.waiting_for.length">等待：{{ item.waiting_for.join('、') }}</p>
          <h3>验收条件</h3>
          <p v-for="(line, index) in item.acceptance" :key="index">{{ line }}</p>
          <span v-if="!item.acceptance.length" class="tk-note">未登记验收条件</span>
          <el-alert v-if="item.unverified_scope.length" title="尚未验证" :description="item.unverified_scope.join('；')" type="warning" :closable="false" />
          <h3>证据 · {{ item.evidence.length }}</h3>
          <div v-for="(entry, index) in item.evidence" :key="index" class="record">
            <p>{{ entry.assertion }}</p><code>{{ entry.evidence_file || '未记录文件' }}</code>
            <div class="tk-note">{{ time(entry.at) }}</div>
          </div>
          <h3>历史 · {{ item.history.length }}</h3>
          <div v-for="(entry, index) in item.history" :key="index" class="record">
            <span class="tk-note">{{ time(entry.at) }}</span> · {{ entry.result }}
            <p>{{ entry.assertion }}</p>
          </div>
        </template>
        <p v-else-if="selection?.item_id" class="tk-note">所选验收项不存在，请核对项目树。</p>
        <p v-else class="tk-note">{{ task.items.length ? '选择清单中的验收项，查看证据和历史。' : '此工单暂无验收项。' }}</p>
      </el-card>
      <el-empty v-else :description="selection?.task_id ? '所选工单不存在，请核对项目树。' : '请展开分组并选择工单或验收项。'" />
    </div>
  </section>
</template>

<style scoped>
.execution { overflow-wrap: anywhere; line-height: 1.6; }
.overview, .heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.overview, .el-alert, .el-skeleton { margin-top: 12px; }
.overview strong { font-size: 17px; margin-right: 8px; }
.workspace { display: grid; grid-template-columns: minmax(260px, 34%) minmax(0, 1fr); gap: 14px; margin-top: 14px; align-items: start; }
.workspace .el-card { min-width: 0; }
.el-tree { max-height: 62vh; overflow: auto; }
.el-tree :deep(.el-tree-node__content) { height: auto; min-height: 32px; }
.node { white-space: normal; padding: 5px 8px 5px 0; }
.item { border-top: 1px solid var(--el-border-color); padding-top: 14px; margin-top: 16px; }
.record { padding-left: 12px; border-left: 2px solid var(--el-border-color); margin-bottom: 12px; }
h3 { font-size: 14px; margin: 16px 0 6px; }
p { margin: 6px 0; white-space: pre-wrap; }
@media (max-width: 1050px) { .workspace { grid-template-columns: 1fr; } .el-tree { max-height: 32vh; } }
</style>
