<script setup>
import { computed } from 'vue';
const props = defineProps({ doc: Object, projectState: Object, state: Object });
const a = computed(() => props.projectState?.autopilot ?? {});
const browser = computed(() => props.doc?.scenarios?.browser_operation?.browser ?? { mode: 'direct' });
const rows = computed(() => [
  ['autopilot 扩展', a.value.declared ? '项目已声明' : '项目未声明'],
  ['新任务工作区', a.value.taskWorkspace === 'worktree' ? '独立工作区（Git worktree）' : '单工作区'],
  ['worktree 扩展', a.value.worktreeDeclared ? '项目已声明' : a.value.worktreeAvailable ? '可用，项目未声明' : '不可用'],
  ['集成分支', a.value.worktreeEnabled ? (a.value.integrationBranch || '未配置') : '不适用（单工作区）'],
  ['autopilot 配置', a.value.configValid ? '校验通过' : a.value.configPath ? '无效或缺失' : '未登记'],
  ['允许 Devflow 自动派发', a.value.executionEnabled ? '开启（不代表正在执行）' : '关闭或不可用'],
  ['Orca 桥接附加项', a.value.orcaAddonEnabled ? '已记录显式开启（需附加项与环境变量）' : '核心默认禁止'],
  ['浏览器执行方式', browser.value.mode === 'workflow' ? '固定浏览器工作流（' + (browser.value.workflow || '未填写') + '）' : browser.value.mode === 'subagent' ? '指定模型的子智能体' : '当前会话直接操作']
].map(([item, value]) => ({ item, value })));
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>项目状态</span><span class="tk-note">只读检查 · 已保存配置</span></div></template>
    <p class="tk-note">这张表只说明项目当前配置，不代表任务正在执行，也不检查 DSH 团队或子智能体开关。</p>
    <el-table class="tk-data-table" :data="rows" border size="small" style="width:100%">
      <el-table-column prop="item" label="检查项" width="300" />
      <el-table-column prop="value" label="当前状态" min-width="380" />
    </el-table>
    <p class="tk-note" style="margin-top:12px">{{ a.error ? '配置校验错误：' + a.error : '配置路径：' + (a.configPath || '未登记') }}</p>
    <div class="tk-note" style="margin-top:8px"><div>模型表：<code>{{ projectState?.file || state?.file }}</code></div><div>配置来源：{{ projectState?.source || 'project' }} · {{ projectState?.shared ? '共享模型表' : '项目模型表' }}</div></div>
  </el-card>
</template>