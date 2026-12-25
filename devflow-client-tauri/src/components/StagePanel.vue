<script setup>
import { computed, ref } from 'vue';
import { STAGES, inspect, upsertPreset, duplicatePreset, setActivePreset, setStageScenario, setDefaultSelection, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const report = computed(() => { try { return inspect(props.doc); } catch (e) { return { presets: [], scenarios: [], error: e.message }; } });
const active = computed(() => props.doc.presets[props.doc.active_preset]);
const newId = ref(''); const newLabel = ref('');
const modelOptions = computed(() => Object.entries(props.doc.models).map(([id, m]) => ({ id, label: m.label + ' (' + id + ')' + (m.enabled ? '' : ' · 未启用') })));
function patch(fields) { try { props.mutate(d => upsertPreset(d, d.active_preset, fields)); } catch (e) { props.notify(e.message, 'error'); } }
function patchDefault(fields) { try { props.mutate(d => setDefaultSelection(d, d.active_preset, { ...d.presets[d.active_preset].default, ...fields })); } catch (e) { props.notify(e.message, 'error'); } }
function patchTeam(fields) { const team = { ...(active.value.default.team ?? {}), ...fields }; if (!team.enabled) { delete team.mode; delete team.max_members; } patchDefault({ team: Object.keys(team).length ? team : undefined }); }
function stageModel(scene) {
  const sel = report.value.scenarios.find(s => s.id === scene)?.selection;
  if (!sel) return '未关联场景';
  const m = props.doc.models[sel.tier];
  return m ? sel.tier + ' → ' + m.executor + ' / ' + m.provider + ' / ' + m.model : '模型未启用';
}
function addPreset() {
  try { assertId(newId.value, '新模型方案 ID'); if (props.doc.presets[newId.value]) throw Error('方案 ID 已存在');
    props.mutate(d => { const next = duplicatePreset(d, d.active_preset, newId.value, newLabel.value); return setActivePreset(next, newId.value); });
    newId.value = ''; newLabel.value = ''; props.notify('已复制模型分配并切换到新方案', 'success');
  } catch (e) { props.notify(e.message, 'error'); }
}
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>项目阶段与模型方案</span><span>设置阶段场景，定制当前模型方案</span></div></template>
    <div v-if="report.error" class="tk-note" style="color:var(--el-color-danger)">{{ report.error }}</div>
    <div style="padding:12px 14px;background:var(--el-fill-color-lighter);border-radius:6px;margin-bottom:14px">
      <strong>{{ active?.label }}（{{ doc.active_preset }}）</strong>
      <p class="tk-note" style="margin:4px 0">{{ active?.description }}</p>
      <p class="tk-note" v-if="active?.use_case">用途：{{ active.use_case }}</p>
      <el-tag size="small" :type="report.presets.find(p => p.id === doc.active_preset)?.ready ? 'success' : 'warning'">{{ report.presets.find(p => p.id === doc.active_preset)?.ready ? '可用' : '不可用' }}</el-tag>
    </div>
    <div class="tk-field"><span>方案名称</span><el-input :model-value="active?.label" @change="patch({ label: $event })" /></div>
    <div class="tk-field"><span>说明</span><el-input :model-value="active?.description" @change="patch({ description: $event })" /></div>
    <div class="tk-field"><span>用途</span><el-input :model-value="active?.use_case ?? ''" @change="patch({ use_case: $event || undefined })" /></div>
    <div class="tk-field"><span>默认模型</span><el-select :model-value="active?.default?.tier" @change="patchDefault({ tier: $event })" style="width:340px"><el-option v-for="m in modelOptions" :key="m.id" :label="m.label" :value="m.id" /></el-select></div>
    <div class="tk-field"><span>Team 策略</span><div>
      <el-checkbox :model-value="!!active?.default?.team?.enabled" @change="patchTeam({ enabled: $event, mode: $event ? 'subagent' : undefined })">启用 Team</el-checkbox>
      <el-select v-if="active?.default?.team?.enabled" :model-value="active.default.team.mode ?? 'subagent'" size="small" style="margin-left:10px;width:200px" @change="patchTeam({ mode: $event, max_members: $event === 'team' ? 3 : undefined })"><el-option label="subagent（普通）" value="subagent" /><el-option label="team（实验）" value="team" /></el-select>
      <el-input-number v-if="active?.default?.team?.mode === 'team'" :model-value="active.default.team.max_members ?? 3" :min="1" :max="32" size="small" style="margin-left:10px" @change="patchTeam({ max_members: $event })" />
      <el-checkbox v-if="active?.default?.team?.enabled" :model-value="!!active?.default?.team?.worktree" style="margin-left:10px" @change="patchTeam({ worktree: $event })">独立工作区</el-checkbox>
    </div></div>
    <p class="tk-note">阶段自动使用这里关联的场景。任务或短工单可以用 launch.scenario 指定自定义场景；优先级沿用 Devflow 的任务与工单覆盖规则。</p>
    <div class="tk-stage-grid">
      <div v-for="stage in STAGES" :key="stage" class="tk-stage-card">
        <strong>{{ stage }}</strong>
        <div class="tk-field" style="grid-template-columns:90px minmax(0,1fr);margin-bottom:8px"><span>使用场景</span><el-select size="small" :model-value="doc.stage_scenarios?.[stage] ?? ''" @change="v => mutate(d => setStageScenario(d, stage, v))"><el-option label="不关联" value="" /><el-option v-for="s in report.scenarios" :key="s.id" :label="s.label + ' (' + s.id + ')'" :value="s.id" /></el-select></div>
        <small class="tk-note">模型：<code>{{ stageModel(doc.stage_scenarios?.[stage]) }}</code></small>
      </div>
    </div>
    <div class="tk-add" style="border:1px solid var(--el-border-color-lighter);border-radius:6px;margin-top:14px">
      <el-input v-model="newId" placeholder="新模型方案 ID，例如 project_frontend" style="width:250px" />
      <el-input v-model="newLabel" placeholder="显示名称，例如 前端项目配置" style="width:220px" />
      <el-button type="primary" @click="addPreset">复制模型分配并切换</el-button>
    </div>
  </el-card>
</template>
