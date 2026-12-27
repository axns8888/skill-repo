<script setup>
import { useDisplayOrder, vSortView } from '@/lib/use-display-order.js';
import OrderGrip from '@/components/OrderGrip.vue';
import { computed, ref } from 'vue';
import { STAGES, inspect, upsertPreset, duplicatePreset, setActivePreset, setStageScenario, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const report = computed(() => { try { return inspect(props.doc); } catch (e) { return { presets: [], scenarios: [], error: e.message }; } });
const active = computed(() => props.doc.presets[props.doc.active_preset]);
const status = computed(() => report.value.presets.find(item => item.id === props.doc.active_preset));
const sortingPresets = ref(false);
const {rows:presets,move:movePreset,reset:resetPresets,changed:sortedPresets} = useDisplayOrder('presets',()=>Object.entries(props.doc.presets).map(([id,p])=>({id,label:p.label})));
const {rows:scenes} = useDisplayOrder('scenes',()=>report.value.scenarios);
const {rows:models} = useDisplayOrder('models',()=>Object.entries(props.doc.models).map(([id,model])=>({id,...model})));
const {rows:steps,move:moveStage,reset:resetStages,changed:sortedStages} = useDisplayOrder('stages', () => STAGES.map(stage => {
  const id = props.doc.stage_scenarios?.[stage];
  const scene = report.value.scenarios.find(item => item.id === id);
  const selection = scene?.selection;
  return { stage, id, selection, model: props.doc.models[selection?.tier] };
}), step=>step.stage);
const dialog = ref('');
const form = ref({});
const error = ref('');
function open(mode) {
  const { label, description, use_case, default: defaults } = active.value;
  form.value = { id: '', label: mode === 'copy' ? '' : label, description, use_case, tier: defaults.tier,
    team: { mode: 'subagent', ...defaults.team } };
  error.value = '';
  dialog.value = mode;
}
function editPreset() {
  const { label, description, use_case, tier, team } = form.value;
  const defaults = { ...active.value.default, tier };
  const levels = props.doc.models[tier]?.supported_reasoning;
  if (tier !== active.value.default.tier && levels && !levels.includes(defaults.reasoning)) delete defaults.reasoning;
  if (team.enabled || active.value.default.team) {
    defaults.team = { ...team, enabled: !!team.enabled };
    if (!team.enabled) delete defaults.team.mode;
    if (!team.enabled || team.mode !== 'team') delete defaults.team.max_members;
  }
  return upsertPreset(props.doc, props.doc.active_preset, { label, description, use_case: use_case || undefined, default: defaults });
}
function copyPreset() {
  const { id, label } = form.value;
  assertId(id, '方案标识');
  if (props.doc.presets[id]) throw Error('方案标识已存在');
  const next = duplicatePreset(props.doc, props.doc.active_preset, id, label);
  return setActivePreset(next, id);
}
function submit() {
  try {
    const copying = dialog.value === 'copy';
    const next = copying ? copyPreset() : editPreset();
    props.mutate(() => next);
    dialog.value = '';
    props.notify(copying ? '已复制模型分配并切换到新方案' : '方案已更新到草稿', 'success');
  } catch (e) { error.value = e.message; }
}
</script>
<template>
  <div class="df-page stage-page">
    <header class="df-heading">
      <div><h1>阶段与模型方案</h1><p>先为阶段选择场景，再由当前方案决定每个场景使用的模型。</p></div>
      <div class="df-actions"><el-button icon="Sort" @click="sortingPresets=true">方案排序</el-button><el-button type="primary" icon="CopyDocument" @click="open('copy')">复制方案</el-button></div>
    </header>
    <el-alert v-if="report.error || status?.reason" type="warning" show-icon :closable="false" :title="report.error || status.reason" />
    <section class="df-panel summary">
      <div class="overview">
        <div>
          <div class="df-kicker">当前方案 · {{ doc.active_preset }}</div>
          <div class="df-actions title-line"><h2>{{ active.label }}</h2><el-tag :type="status?.ready ? 'success' : 'warning'">{{ status?.ready ? '可用' : '不可用' }}</el-tag></div>
          <p>{{ active.description }}</p><p v-if="active.use_case">用途：{{ active.use_case }}</p>
        </div>
        <div class="df-actions switch-preset">
          <el-select filterable aria-label="切换模型方案" :model-value="doc.active_preset" @change="id => mutate(d => setActivePreset(d, id))">
            <el-option v-for="entry in presets" :key="entry.id" :value="entry.id" :label="entry.label"/>
          </el-select>
          <el-button icon="Edit" @click="open('edit')">编辑方案</el-button>
        </div>
      </div>
      <div class="policy">
        <div><span>默认模型</span>{{ doc.models[active.default.tier]?.label }}（{{ active.default.tier }}）</div>
        <div><span>团队协作</span>
          <template v-if="active.default.team?.enabled">
            {{ active.default.team.mode === 'team' ? `实验团队 · 最多 ${active.default.team.max_members ?? 3} 人` : '普通子智能体' }}
            {{ active.default.team.worktree ? ' · 独立工作区' : '' }}
          </template>
          <template v-else>未启用</template>
        </div>
      </div>
    </section>
    <section class="df-panel">
      <div class="flow-intro"><div class="df-heading"><h2>阶段映射</h2><el-button v-if="sortedStages" text icon="RefreshLeft" @click="resetStages">恢复排序</el-button></div><p>拖动仅调整显示顺序，不改变执行顺序。阶段关联由所有方案共享。</p></div>
      <div class="step labels"><span>项目阶段</span><span>关联场景</span><span></span><span>方案模型 / 执行路径</span></div>
      <div v-sort-view="moveStage">
      <div v-for="step in steps" :key="step.stage" :data-order-id="step.stage" class="step">
        <div class="order-name"><OrderGrip :label="step.stage"/><div class="node" :class="{ linked: step.id }" :title="step.stage">{{ step.stage === 'conductor' ? '调度器' : step.stage }}</div></div>
        <el-select filterable :aria-label="step.stage + '关联场景'" :model-value="step.id ?? ''" @change="v => mutate(d => setStageScenario(d, step.stage, v))">
          <el-option label="不关联" value="" />
          <el-option v-for="s in scenes" :key="s.id" :label="s.label + '（' + s.id + '）'" :value="s.id" />
        </el-select>
        <el-icon aria-hidden="true"><Right /></el-icon>
        <div v-if="step.selection && step.model">
          <strong>{{ step.model.label }}</strong> <span class="muted">{{ step.selection.tier }}</span>
          <p>{{ step.model.executor }} / {{ step.model.provider }} / {{ step.model.model }}</p>
        </div>
        <span v-else class="muted">{{ step.id ? '方案不可用，无法解析模型' : '未关联场景' }}</span>
      </div>
      </div>
    </section>
    <el-dialog v-model="sortingPresets" title="方案排序" width="min(480px, 94vw)" append-to-body>
      <p>拖动调整下拉列表与开发配置卡片的顺序，自动保存在本机。</p>
      <div v-sort-view="movePreset"><div v-for="p in presets" :key="p.id" :data-order-id="p.id" class="order-name sort-preset"><OrderGrip :label="p.label"/>{{p.label}}<span v-if="p.id===doc.active_preset" class="df-kicker">已选</span></div></div>
      <template #footer><el-button :disabled="!sortedPresets" @click="resetPresets">恢复排序</el-button><el-button type="primary" @click="sortingPresets=false">完成</el-button></template>
    </el-dialog>
    <el-dialog :model-value="!!dialog" :title="dialog === 'copy' ? '复制方案并切换' : '编辑当前方案'" width="540px" :close-on-click-modal="false" @close="dialog = ''">
      <el-form v-if="dialog" label-position="top" @submit.prevent="submit">
        <template v-if="dialog === 'copy'">
          <p class="copy-tip">复制「{{ active.label }}」的模型分配，切换到新方案。原方案不变。</p>
          <el-form-item label="新方案标识"><el-input v-model.trim="form.id" placeholder="以小写字母开头，例如 project_frontend" maxlength="64" /></el-form-item>
        </template>
        <el-form-item label="方案名称"><el-input v-model="form.label" maxlength="128" /></el-form-item>
        <template v-if="dialog === 'edit'">
          <el-form-item label="说明"><el-input v-model="form.description" /></el-form-item>
          <el-form-item label="用途（可选）"><el-input v-model="form.use_case" /></el-form-item>
          <el-form-item label="默认模型">
            <el-select v-model="form.tier" filterable>
              <el-option v-for="model in models" :key="model.id" :label="model.label + '（' + model.id + '）' + (model.enabled ? '' : ' · 未启用')" :value="model.id" />
            </el-select>
          </el-form-item>
          <el-checkbox v-model="form.team.enabled" @change="form.team.mode = 'subagent'">启用团队协作</el-checkbox>
          <template v-if="form.team.enabled">
            <div class="df-actions">
              <el-radio-group v-model="form.team.mode" aria-label="协作模式" @change="form.team.max_members = 3">
                <el-radio value="subagent">普通子智能体</el-radio><el-radio value="team">实验团队</el-radio>
              </el-radio-group>
              <el-checkbox v-model="form.team.worktree">独立工作区</el-checkbox>
            </div>
            <el-form-item v-if="form.team.mode === 'team'" label="团队人数上限">
              <el-input-number :model-value="form.team.max_members ?? 3" :min="1" :max="32" :precision="0" @change="form.team.max_members = $event" />
            </el-form-item>
          </template>
        </template>
        <el-alert v-if="error" type="error" :title="error" :closable="false" />
      </el-form>
      <template #footer>
        <el-button @click="dialog = ''">取消</el-button>
        <el-button type="primary" @click="submit">{{ dialog === 'copy' ? '复制并切换' : '应用到草稿' }}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.sort-preset{padding:6px 0;border-bottom:1px solid var(--df-line)}
.overview > div:first-child { flex: 1 1 290px; min-width:0; } .switch-preset { flex-shrink: 0; max-width: 100%; } .switch-preset .el-select {width: 210px;max-width: 100%;}
.stage-page { color: var(--df-ink); overflow-wrap: anywhere; }
.overview, .flow-intro { padding: 18px 20px; }
.overview { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 18px; }
.title-line { margin-top: 6px; align-items: center; }
h2 { font-size: 16px; margin: 0; }
.title-line h2 { font-size: 18px; }
p, .muted, .policy span, .labels { font-size: 13px; color: var(--df-muted); }
p { line-height: 1.55; margin: 5px 0 0; }
.copy-tip { margin: 0 0 16px; overflow-wrap: anywhere; }
.policy, .step { display: grid; align-items: center; gap: 16px; padding: 12px 20px; border-top: 1px solid var(--df-line); }
.policy { grid-template-columns: 1.2fr 1fr; padding-block: 15px; }
.policy span { margin-right: 12px; }
.step { grid-template-columns: 112px minmax(0, 1fr) 20px minmax(0, 1.2fr); min-height: 72px; }
.step.labels { min-height: 0; padding-block: 10px; }
.step:hover, .labels { background: var(--df-soft); }
.step p { margin-top: 2px; }
.step .el-icon { color: var(--df-muted); }
.step .muted { margin-left: 4px; }
.node { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 12px; }
.node::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: var(--df-line); }
.linked::before { background: var(--df-accent); box-shadow: 0 0 0 4px var(--df-tint); }.node.linked{color:var(--df-accent)}.policy{background:var(--df-soft);border-radius:0 0 14px 14px}.labels {font-weight:600}.step:not(.labels):hover{box-shadow:inset 3px 0 var(--df-accent)}
</style>
