<script setup>
import ProjectPresetCards from './ProjectPresetCards.vue';
import { useLocalDraft } from '@/lib/local-draft';
import { ref, watch, computed } from 'vue';
import { ElMessageBox } from 'element-plus';
import { setActivePreset } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, projectState: Object, mutate: Function, notify: Function, saveProject: Function, projectDirty: Boolean, busy: Boolean });
const groups = [
  { key: 'worktreeEnabled', title: '任务工作区', note: '只影响新登记的任务，已有任务不会迁移。', options: [
    { value: false, title: '当前工作区', hint: '在当前检出目录中开发，任务共享工作目录。' },
    { value: true, title: '独立工作区', hint: '从集成分支为每个新任务创建工作树（Git worktree）。' }
  ] },
  { key: 'modelRouting', title: '模型选择', note: '两种工作区共用同一规则，不更换正在运行的会话模型。', options: [
    { value: 'session', title: '跟随当前会话', hint: '沿用会话模型，保留但不使用项目场景分配。' },
    { value: 'project', title: '按项目方案', hint: '按任务场景选取模型，未分配的场景使用方案默认模型。' }
  ] },
  { key: 'browserMode', title: '浏览器操作', note: '保存只更新浏览器操作场景，不会启动浏览器或子智能体。', options: [
    { value: 'direct', title: '当前会话', hint: '直接使用会话模型。' },
    { value: 'subagent', title: '子智能体', hint: '独立执行，使用「浏览器操作」场景绑定的模型。' },
    { value: 'workflow', title: '固定工作流', hint: '执行本机已保存的流程（Wincu），不替换步骤模型。' }
  ] }
];
const capabilities = [
  { key: 'autopilotEnabled', title: '自驱调度（Autopilot）', hint: '巡检已登记的任务，提供阶段推进建议。', confirm: '允许项目使用任务巡检与阶段推进建议？自动派发需单独开启。' },
  { key: 'executionEnabled', title: '自动派发', hint: '开启自驱调度后，平台可在唤醒时派发已登记的任务。', confirm: '启用后，平台唤醒时可以自动派发已登记的任务。确认授权？' },
  { key: 'orcaAddonEnabled', title: '桥接附加项（Orca）', hint: '仅记录授权，不启动桥接。核心流程默认禁止此路线。', confirm: '请确认已单独启用 axns-devflow-ext-orca-bridge 并设置 AXNS_ORCA_BRIDGE_OPT_IN=1。此处仅记录授权，不启动桥接。' }
];
const s = ref({});
const baseline = ref({});
const changed = computed(() => Object.keys(baseline.value).some(key => baseline.value[key] !== s.value[key]));
function sync() {
  const p = props.projectState ?? {}, a = p.autopilot ?? {};
  const association = p.projectSettings?.model_association;
  const browser = props.doc?.scenarios?.browser_operation?.browser ?? { mode: 'direct' };
  s.value = {
    worktreeEnabled: !!a.worktreeEnabled,
    autopilotEnabled: !!a.declared,
    executionEnabled: !!a.executionEnabled,
    orcaAddonEnabled: !!a.orcaAddonEnabled,
    integrationBranch: a.integrationBranch || 'main',
    modelRouting: association ? 'project' : 'session',
    browserMode: browser.mode || 'direct',
    browserWorkflow: browser.workflow || ''
  };
  baseline.value = { ...s.value };
}
// 切换共享模型方案时保留尚未保存的工作区与执行方式。
watch(() => props.projectState, sync, { immediate: true });
async function allowToggle(item) {
  if (s.value[item.key]) return true;
  try {
    await ElMessageBox.confirm(item.confirm, '启用' + item.title, { type: 'warning', confirmButtonText: '确认启用', cancelButtonText: '取消' });
    return true;
  } catch { return false; }
}
function toggle(key, enabled) {
  if (key === 'autopilotEnabled' && !enabled) s.value.executionEnabled = false;
}
function validateSave() {
  if (s.value.worktreeEnabled && !branches.value.some(b => b.name === s.value.integrationBranch && b.selectable)) {
    props.notify('请选择项目中已存在的本地集成分支', 'error'); return false;
  }
  if (s.value.browserMode === 'workflow' && !s.value.browserWorkflow?.trim()) {
    props.notify('固定浏览器工作流需要填写名称', 'error'); return false;
  }
  return true;
}
async function submit() { if (validateSave()) await props.saveProject(s.value); }
const legacyNotice = computed(() => props.projectState?.projectSettings?.model_association && props.projectState.projectSettings.model_association.preset !== props.doc?.active_preset ? '项目模型方案与当前活动方案不同，保存开发配置将同步为当前活动方案。' : '');
const branches = computed(() => (props.projectState?.autopilot?.branches ?? []).map(b => typeof b === 'string' ? { name: b, selectable: true } : b));
const picker = ref(null);
function chooseAssociation(id) {
  if (!props.busy && id !== props.doc.active_preset) props.mutate(d => setActivePreset(d, id));
}
function addBrowserScenario() {
  const { browserMode: mode, browserWorkflow } = s.value;
  if (mode === 'workflow' && !browserWorkflow.trim()) return props.notify('请先填写固定工作流名称', 'error');
  const browser = mode === 'workflow' ? { mode, workflow: browserWorkflow } : { mode };
  props.mutate(doc => ({ ...doc, scenarios: { ...doc.scenarios, browser_operation: {
    label: '浏览器操作', description: '使用页面结构或经确认的截图完成网页导航、字段读取及表单操作；执行前仍须按任务授权。',
    required_capabilities: ['reasoning'], browser
  } } }));
}
useLocalDraft(changed, { name: '开发配置', save: () => { if (!props.busy) return submit(); } });
</script>

<template>
  <div class="df-page project-page">
    <header class="df-heading">
      <div><h1>开发配置</h1><p>保存到客户端工作副本，包含模型草稿；不会直接修改目标项目或启动任务。</p></div>
      <div class="df-actions">
        <el-tag v-if="changed || projectDirty" type="warning" effect="light">{{ changed ? '开发配置待保存' : '模型草稿待保存' }}</el-tag>
        <el-button type="primary" icon="Check" :loading="busy" @click="submit">保存开发配置</el-button>
      </div>
    </header>
    <div class="project-layout">
      <div class="mode-stack">
        <section v-for="group in groups" :key="group.key" class="df-panel mode-panel">
          <h2 :id="group.key">{{ group.title }}</h2>
          <p>{{ group.note }}</p>
          <div class="options" role="radiogroup" :aria-labelledby="group.key">
            <label v-for="option in group.options" :key="String(option.value)" class="option" :class="{ selected: s[group.key] === option.value }">
              <input type="radio" v-model="s[group.key]" :name="group.key" :value="option.value" :disabled="busy" />
              <span><strong>{{ option.title }}</strong><small>{{ option.hint }}</small></span>
            </label>
          </div>
          <div v-if="group.key === 'worktreeEnabled' && s.worktreeEnabled" class="extra">
            <div class="field"><strong>集成分支</strong>
              <el-select v-model="s.integrationBranch" aria-label="集成分支" filterable :disabled="busy" no-data-text="暂无可用分支">
                <el-option v-for="b in branches" :key="b.name" :label="b.name" :value="b.name" :disabled="!b.selectable" />
              </el-select>
            </div>
            <small>新任务从此分支创建，验收通过后合回此分支。</small>
          </div>
          <div v-if="group.key === 'modelRouting' && s.modelRouting === 'project'" class="extra">
            <div class="preset-link"><span>项目模型方案 · <strong>{{ doc.presets[doc.active_preset]?.label }}</strong></span>
              <el-button plain type="primary" icon="Grid" @click="picker?.scrollIntoView({block:'start'})">查看与对比方案</el-button>
            </div>
            <el-alert v-if="legacyNotice" type="warning" :closable="false" :title="legacyNotice" />
          </div>
          <template v-if="group.key === 'browserMode'">
            <div v-if="s.browserMode === 'workflow'" class="field extra"><strong>固定工作流名称</strong>
              <el-input v-model="s.browserWorkflow" aria-label="固定工作流名称" maxlength="128" :disabled="busy" placeholder="已保存的流程名称" />
            </div>
            <el-button v-if="!doc.scenarios.browser_operation" class="extra" icon="Plus" :disabled="busy" @click="addBrowserScenario">加入浏览器操作场景</el-button>
          </template>
        </section>
      </div>
      <aside class="df-panel capabilities">
        <h2>自动化能力</h2>
        <div v-for="item in capabilities" :key="item.key" class="capability">
          <div class="cap-title">
            <strong>{{ item.title }}</strong>
            <el-switch v-model="s[item.key]" :aria-label="item.title" :before-change="() => allowToggle(item)"
              :disabled="busy || (item.key === 'executionEnabled' && !s.autopilotEnabled)" @change="toggle(item.key, $event)" />
          </div>
          <small>{{ item.hint }}</small>
        </div>
        <details><summary>桥接启用条件</summary><small>单独加载 axns-devflow-ext-orca-bridge，并设置 AXNS_ORCA_BRIDGE_OPT_IN=1。</small></details>
      </aside>
    </div>
    <div v-if="s.modelRouting === 'project'" ref="picker" class="picker">
      <ProjectPresetCards :doc="doc" :busy="busy" :saved="projectState?.projectSettings?.model_association?.preset" @choose="chooseAssociation" />
      <div class="selection-bar"><span>已选：<strong>{{ doc.presets[doc.active_preset]?.label }}</strong></span>
        <el-button icon="Check" type="primary" :loading="busy" :disabled="!changed && !projectDirty" @click="submit">保存开发配置</el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.picker{min-width:0;scroll-margin-top:16px}.preset-link,.selection-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:14px;overflow-wrap:anywhere}.preset-link{background:var(--df-soft);border-radius:9px;padding:10px 12px}.preset-link + .el-alert{margin-top:10px}
.selection-bar{position:sticky;bottom:8px;z-index:3;background:var(--df-surface);margin-top:12px;border:1px solid var(--df-line);border-radius:12px;box-shadow:var(--df-shadow);padding:10px 18px}.selection-bar strong{color:var(--df-accent)}
.project-page { container-type: inline-size; color: var(--df-ink); }
.project-layout { display: grid; grid-template-columns: minmax(0, 1fr) clamp(282px, 29%, 380px); align-items: start; gap: 20px; }
.mode-stack { display: grid; min-width: 0; gap: 16px; }
.mode-panel, .capabilities { padding: 20px; min-width: 0; overflow-wrap: anywhere; }
.project-layout h2 { margin: 0; font-size: 16px; line-height: 24px; }
.project-layout p, .project-layout small { display: block; margin: 4px 0 0; font-size: 13px; line-height: 1.6; color: var(--df-muted); }
.options { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 12px; margin-top: 16px; }
.option { display: flex; align-items: flex-start; gap: 10px; padding: 14px; border: 1px solid var(--df-line); border-radius: 10px; line-height: 22px; cursor: pointer; }
.option input { flex: none; margin: 3px 0; width: 16px; height: 16px; accent-color: var(--df-accent); cursor: pointer; }
.option:hover, .option.selected { border-color: var(--df-accent); }
.option.selected { background: var(--df-tint); color: var(--df-accent); box-shadow:0 0 0 1px var(--df-accent) inset; }
.option:not(.selected):hover{background:var(--df-soft)}.option{transition:background .15s,border-color .15s}.cap-title{min-height:30px}
.mode-panel>h2,.capabilities>h2{display:flex;align-items:center;gap:9px}.mode-panel>h2:before,.capabilities>h2:before{content:"";width:4px;height:15px;border-radius:3px;background:var(--df-accent)}
.option:focus-within { outline: 2px solid var(--df-accent); outline-offset: 2px; }
.extra { margin-top: 14px; }
.field { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 16px; }
.capability { padding: 14px 0; }
.capability + .capability { border-top: 1px solid var(--df-line); }
.cap-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.capabilities summary { cursor: pointer; font-size: 13px; color: var(--df-accent); }
@container (max-width: 970px) {
  .project-layout { grid-template-columns: minmax(0, 1fr); gap: 16px; }
}
@container (max-width: 610px) {
  .options { grid-auto-flow: row; }
}
</style>
