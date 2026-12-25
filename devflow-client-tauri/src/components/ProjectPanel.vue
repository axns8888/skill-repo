<script setup>
import { ref, watch, computed } from 'vue';
import { ElMessageBox } from 'element-plus';
import { setActivePreset } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, projectState: Object, mutate: Function, notify: Function, saveProject: Function, projectDirty: Boolean, busy: Boolean });
const s = ref({ worktreeEnabled: false, autopilotEnabled: false, executionEnabled: false, orcaAddonEnabled: false, integrationBranch: '', modelRouting: 'session', browserMode: 'direct', browserWorkflow: '' });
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
}
watch(() => [props.projectState, props.doc?.active_preset, props.doc?.scenarios?.browser_operation?.browser], sync, { immediate: true, deep: true });
function markDirty() { props.notify('开发配置已变更，请点击「保存开发配置」', 'warning'); }
async function confirmEnable(key, value) {
  if (value && ((key === 'executionEnabled' && !props.projectState?.autopilot?.executionEnabled) || (key === 'autopilotEnabled' && !props.projectState?.autopilot?.declared))) {
    try { await ElMessageBox.confirm('确认启用项目自动执行配置？后续平台唤醒后可按配置运行。', '确认', { type: 'warning' }); }
    catch { s.value[key] = false; return; }
  }
  markDirty();
}
async function confirmOrca(value) {
  if (value) {
    try { await ElMessageBox.confirm('核心技能已硬门禁拒绝 Orca 路线。仅当你已单独启用 axns-devflow-ext-orca-bridge 附加项并设置 AXNS_ORCA_BRIDGE_OPT_IN=1 时才应开启。确认仅记录授权选择？', '显式启用 Orca 附加项', { type: 'warning' }); }
    catch { s.value.orcaAddonEnabled = false; return; }
  }
  markDirty();
}
function validateSave() {
  if (s.value.worktreeEnabled && s.value.integrationBranch && !branches.value.some(b => b.name === s.value.integrationBranch && b.selectable)) {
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
function chooseAssociation(id) { try { props.mutate(d => setActivePreset(d, id)); } catch (e) { props.notify(e.message, 'error'); } }
function addBrowserScenario() {
  try { props.mutate(d => { d.scenarios.browser_operation = { label: '浏览器操作', description: '使用页面结构或经确认的截图完成网页导航、字段读取及表单操作；执行前仍须按任务授权。', required_capabilities: ['reasoning'], browser: { mode: s.value.browserMode } }; return d; }); props.notify('浏览器操作场景已加入模型草稿', 'warning'); }
  catch (e) { props.notify(e.message, 'error'); }
}
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>开发配置</span><span>开发模式与模型关联分别设置</span></div></template>
    <div class="tk-toggle-grid">
      <label class="tk-toggle"><span><strong>为新任务创建独立工作区（Git worktree）</strong><small>关闭：在当前检出目录开发。开启：从所选集成分支为新任务创建独立工作区。只影响之后登记的任务，不移动已有任务，也不改变模型。</small></span><el-switch v-model="s.worktreeEnabled" @change="confirmEnable('autopilotEnabled', $event)" /></label>
      <label class="tk-toggle"><span><strong>启用 autopilot</strong><small>允许项目使用任务巡检和阶段推进建议</small></span><el-switch v-model="s.autopilotEnabled" @change="confirmEnable('executionEnabled', $event)" /></label>
      <label class="tk-toggle"><span><strong>允许自动派发</strong><small>平台唤醒后可派发已登记的任务，需启用 autopilot</small></span><el-switch v-model="s.executionEnabled" :disabled="!s.autopilotEnabled" @change="markDirty" /></label>
      <label class="tk-toggle"><span><strong>Orca 桥接附加项（默认禁止）</strong><small>核心已硬门禁拒绝 Orca 路线；启用前需单独加载 axns-devflow-ext-orca-bridge 附加项并设置 AXNS_ORCA_BRIDGE_OPT_IN=1。此处仅记录授权选择，不会自动拉起 Orca。</small></span><el-switch v-model="s.orcaAddonEnabled" @change="confirmOrca" /></label>
    </div>
    <el-card shadow="never" style="margin-bottom:14px"><template #header><strong>工作区与模型选择</strong></template>
      <div class="tk-field" v-if="s.worktreeEnabled"><span>集成分支</span><div><el-select v-model="s.integrationBranch" style="width:320px" @change="markDirty"><el-option v-for="b in branches" :key="b.name" :label="b.name" :value="b.name" :disabled="!b.selectable" /></el-select><p class="tk-note">新任务从此分支创建；验收通过后合回此分支。</p></div></div>
      <div class="tk-field"><span>Devflow 任务如何选择模型</span><div>
        <label class="tk-radio-choice"><input type="radio" name="modelRouting" value="session" v-model="s.modelRouting" @change="markDirty"><span><strong>使用会话当前模型</strong><small>不使用项目模型表按场景选模型；已有场景配置保留，可查看。</small></span></label>
        <label class="tk-radio-choice"><input type="radio" name="modelRouting" value="project" v-model="s.modelRouting" @change="markDirty"><span><strong>按项目方案选择模型</strong><small>Devflow 根据任务场景，从所选方案查找模型配置；没有单独分配的场景使用默认模型。</small></span></label>
        <p class="tk-note">两种工作区使用同一规则。此项不创建工作区，也不启用自动派发。</p>
      </div></div>
      <div class="tk-field" v-if="s.modelRouting === 'project'"><span>项目模型方案</span><div>
        <label v-for="(p, id) in doc.presets" :key="id" class="tk-radio-choice"><input type="radio" name="modelAssociation" :value="id" :checked="doc.active_preset === id" @change="chooseAssociation(id)"><span><strong>{{ p.label }}（{{ id }}）</strong><small>{{ p.description }}</small></span></label>
        <p v-if="legacyNotice" style="color:var(--el-color-warning);font-size:12px">{{ legacyNotice }}</p><p class="tk-note">选择包含默认模型和场景分配的方案，与「阶段与模型方案」共享同一选择。保存后用于后续新会话，不更换正在运行的会话模型。</p>
      </div></div>
      <div class="tk-field"><span>浏览器操作方式</span><div>
        <label class="tk-radio-choice"><input type="radio" name="browserExecutionMode" value="direct" v-model="s.browserMode" @change="markDirty"><span><strong>当前会话直接操作</strong><small>当前 DSH 会话直接调用浏览器工具，使用当前会话模型。</small></span></label>
        <label class="tk-radio-choice"><input type="radio" name="browserExecutionMode" value="subagent" v-model="s.browserMode" @change="markDirty"><span><strong>指定模型的子智能体</strong><small>交给独立子智能体操作，使用 browser_operation 场景绑定的 DSH 模型。</small></span></label>
        <label class="tk-radio-choice"><input type="radio" name="browserExecutionMode" value="workflow" v-model="s.browserMode" @change="markDirty"><span><strong>固定浏览器工作流</strong><small>按 Wincu 本机保存的流程名称和步骤执行，不给步骤换模型。</small></span></label>
        <div class="tk-field" v-if="s.browserMode === 'workflow'" style="margin-top:8px"><span>固定工作流名称</span><el-input v-model="s.browserWorkflow" maxlength="128" placeholder="Wincu 固定工作流名称" @change="markDirty" /></div>
        <p class="tk-note">这里只选择浏览器执行方式，值写回 browser_operation 场景。模型请在「场景&模型」给该场景分配；保存不会启动浏览器或子智能体。</p>
        <el-button v-if="!doc.scenarios.browser_operation" size="small" @click="addBrowserScenario">加入浏览器操作场景</el-button>
      </div></div>
    </el-card>
    <div style="display:flex;gap:10px;align-items:center"><el-button type="primary" :loading="busy" @click="submit">保存开发配置</el-button><span class="tk-note">{{ projectDirty ? '开发配置待保存' : '设置将在显式保存后写入客户端数据目录。' }}</span></div>
  </el-card>
</template>