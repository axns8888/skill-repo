<script setup>
import { useSceneReferences } from '@/lib/use-display-order.js';
import { computed, ref, shallowRef } from 'vue';
import { ElMessageBox } from 'element-plus';
import { healthReport, planModelChange, childPresetAudit, alignChildPreset } from '../lib/model-health.js';
import { modelReferences } from '../lib/model-rename.js';
import { sceneModelOptions } from '../lib/routing-resources.js';
import { useConfigStore } from '@/stores/config';
import { api } from '../lib/api.js';
import { useJsonEditor } from '@/stores/editor';
const store=useConfigStore(), editor=useJsonEditor();
const emit=defineEmits(['applied']);
const includeAll=ref(false);
const relevantIds=computed(()=>new Set([store.doc?.active_preset,store.doc?.dsh?.child_preset,protectedPreset.value].filter(Boolean)));
const report=computed(()=>{
  const doc=store.doc;
  if(!doc) return {presets:[],issues:[]};
  if(includeAll.value) return healthReport(doc);
  const presets=Object.fromEntries(Object.entries(doc.presets).filter(([id])=>relevantIds.value.has(id)));
  return healthReport({...doc,presets});
});
const issues=useSceneReferences(()=>store.doc,()=>report.value.issues);
const failed=computed(()=>report.value.presets.filter(p=>!p.ready));
const activeFailed=computed(()=>report.value.presets.filter(p=>p.active && !p.ready));
const childIssues=computed(()=>childPresetAudit(store.doc ?? {}));
const unusedIssues=computed(()=>report.value.issues.filter(i=>!i.active).length);
const actions={replace:'批量改派',disable:'停用模型',delete:'删除模型'};
const showHealth=ref(false), showPlan=ref(false), source=ref(''), target=ref(''), action=ref('replace');
const probePlan=shallowRef(null), probeResult=shallowRef(null), probeBusy=ref(false), probeError=ref('');
const original=shallowRef(null), entry=shallowRef(null), retire=ref([]);
const protectedPreset=computed(()=>store.scope ? null : store.state?.projectSettings?.model_association?.preset);
function open(id,operation,patch=null) {
  if (store.busy) return;
  source.value=id; target.value=''; retire.value=[]; action.value=operation; entry.value=patch; original.value=store.doc; showPlan.value=true;
}
defineExpose({open});
async function runProbePlan() {
  if (store.busy || probeBusy.value || !store.doc) return;
  probeBusy.value=true; probeError.value='';
  try { const r=await api.routeProbePlan(store.doc); probePlan.value=r.plan; probeResult.value=r.comparison; }
  catch(e) { probeError.value=e.message; }
  finally { probeBusy.value=false; }
}
async function runProbeReceipts() {
  if (store.busy || probeBusy.value || !probePlan.value) return;
  probeBusy.value=true; probeError.value='';
  try { probeResult.value=await api.routeProbeReceipts(probePlan.value); }
  catch(e) { probeError.value=e.message; }
  finally { probeBusy.value=false; }
}
async function copyProbeList() {
  if (!probePlan.value) return;
  const lines=probePlan.value.probes.map(p=>p.mode==='no_route'
    ? '默认对照：不传供应商/模型/强度，只回报 MARKER='+p.marker
    : 'MARKER='+p.marker+'；provider='+p.expected.provider+'；model='+p.expected.model+'；reasoning_effort='+(p.expected.reasoning||'默认'));
  try { await navigator.clipboard.writeText(lines.join('\n')); store.toast('探针清单已复制，可在 DSH 会话中逐项执行。','success'); }
  catch(e) { probeError.value='无法访问剪贴板，请手动复制计划表。'; }
}
function alignChild() {
  if (store.busy || !store.doc) return;
  try { store.replaceDraft(alignChildPreset(store.doc)); store.toast('子级方案已对齐到活动方案，保存后生效。','success'); }
  catch(e) { store.toast(e.message,'error'); }
}
const refs=computed(()=>original.value && modelReferences(original.value,source.value));
const removable=computed(()=>refs.value.defaults.filter(k=>![original.value.active_preset,original.value.dsh?.child_preset,protectedPreset.value].includes(k)));
const affected=useSceneReferences(()=>original.value,()=>refs.value?.affected.filter(row=>!retire.value.includes(row.presetId)) ?? []);
const needsTarget=computed(()=>action.value==='replace' || refs.value.defaults.some(k=>!retire.value.includes(k)) || refs.value.scenarios.some(r=>!retire.value.includes(r.presetId)));
function plan(to) {return planModelChange(original.value,source.value,{action:action.value,target:to,entry:entry.value,retire:retire.value,protectedPreset:protectedPreset.value});}
const candidates=computed(()=>sceneModelOptions(original.value.models).filter(m=>m.id!==source.value).map(m=>{
  try {plan(m.id);return {...m,reason:''};}catch(e){return {...m,reason:e.message};}
}));
const preview=computed(()=>{
  if (!showPlan.value) return {};
  if (store.doc!==original.value || store.conflict) return {error:'模型表已变化，请重新载入。'};
  if (editor.unsaved) return {error:'请先保存或撤销源码编辑。'};
  if (needsTarget.value && !target.value) return {};
  try {return plan(target.value);}catch(e){return {error:e.message};}
});
async function apply() {
  if (!preview.value.doc || store.busy) return;
  if (retire.value.length) {
    try {await ElMessageBox.confirm('以下方案将从草稿中移除：'+retire.value.map(k=>original.value.presets[k].label).join('、'),'确认移除方案？',{type:'warning',confirmButtonText:'确认移除',cancelButtonText:'取消'});}catch{return;}
  }
  if (!preview.value.doc || store.busy) return;
  store.replaceDraft(preview.value.doc);
  showPlan.value=false;emit('applied');store.toast('已更新模型草稿，保存后生效。','success');
}
</script>
<template>
  <el-button icon="FirstAidKit" :title="'健康检查 · 当前生效方案 '+activeFailed.length+' 套异常 / '+report.issues.length+' 项提示'" @click="showHealth=true">
    健康检查 <span v-if="activeFailed.length || report.issues.length" class="health-count">{{activeFailed.length || report.issues.length}} {{activeFailed.length ? '套异常' : '项提示'}}</span>
  </el-button>
  <el-dialog v-model="showHealth" title="模型依赖与健康检查" width="min(860px,95vw)" append-to-body top="6vh">
    <p>按当前草稿检查当前生效方案（活动方案、子任务方案与项目关联方案）· {{report.presets.length-failed.length}} / {{report.presets.length}} 套可编译。仅检查配置，不调用供应商。</p>
    <el-checkbox v-model="includeAll" style="margin-bottom:8px">同时检查未启用预设（含历史方案继承的默认模型）</el-checkbox>
    <el-alert v-if="activeFailed.length" title="当前活动方案无法完整编译，请优先修复" :closable="false" type="error"/>
    <el-alert v-if="childIssues.length" :title="'子级方案与活动方案存在 '+childIssues.length+' 处模型或强度差异'" :closable="false" type="warning">
      <template #default><div v-for="(i,k) in childIssues" :key="k">{{i.message}}</div><el-button link type="primary" @click="alignChild">对齐到活动方案</el-button></template>
    </el-alert>
    <div v-for="p in failed" :key="p.id" class="issue"><b>{{p.label}}</b><span>{{p.reason}}</span></div>
    <el-table v-if="report.issues.length" :data="issues" max-height="370">
      <el-table-column label="是否启用" width="100"><template #default="{row}"><el-tag size="small" :type="row.active ? 'warning' : 'info'">{{row.active ? '当前活动' : '未启用'}}</el-tag></template></el-table-column>
      <el-table-column label="方案 / 分配" min-width="160"><template #default="{row}"><strong>{{store.doc.presets[row.preset].label}}</strong><div>{{store.doc.scenarios[row.scene]?.label || '默认模型'}}</div></template></el-table-column>
      <el-table-column label="模型" prop="tier" min-width="110"/>
      <el-table-column label="检查结果" prop="message" min-width="200"/>
      <el-table-column width="106"><template #default="{row}"><el-button link type="primary" @click="open(row.tier,'replace')">批量改派</el-button></template></el-table-column>
    </el-table>
    <el-empty v-else-if="!failed.length" description="未发现配置问题" :image-size="66"/>
    <el-divider content-position="left">路由实测</el-divider>
    <p>按当前草稿生成最小只读探针计划；探针在 DSH 会话内执行后，可只读读取会话回执并逐项核对。不登录、不提交表单、不修改运行中的会话。</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
      <el-button :disabled="probeBusy || store.busy" @click="runProbePlan">生成探针计划</el-button>
      <el-button :disabled="!probePlan" @click="copyProbeList">复制探针清单</el-button>
      <el-button type="primary" :disabled="!probePlan || probeBusy || store.busy" @click="runProbeReceipts">读取回执并核对</el-button>
    </div>
    <el-alert v-if="probeError" :title="probeError" :closable="false" type="error"/>
    <el-alert v-if="probePlan && probePlan.summary.unauthorized" :title="'有 '+probePlan.summary.unauthorized+' 个组合不在 DSH 允许列表，已标记为未授权，不会静默回退'" :closable="false" type="warning"/>
    <el-table v-if="probePlan" :data="probePlan.probes" max-height="240" size="small">
      <el-table-column label="标记" prop="marker" min-width="200"/>
      <el-table-column label="覆盖场景" min-width="110"><template #default="{row}">{{row.scenarios.length ? row.scenarios.join('、') : '默认对照'}}</template></el-table-column>
      <el-table-column label="期望路由" min-width="180"><template #default="{row}">{{row.expected ? (row.expected.provider+' / '+row.expected.model+' / '+(row.expected.reasoning||'默认')) : '不传路由参数'}}</template></el-table-column>
      <el-table-column label="授权" width="100"><template #default="{row}"><el-tag size="small" :type="row.authorized ? 'success' : 'danger'">{{row.authorized ? '已授权' : '未授权'}}</el-tag></template></el-table-column>
    </el-table>
    <p v-if="probeResult">核对结果：通过 {{probeResult.summary.pass}} / 显式 {{probePlan.summary.explicit}}；失败 {{probeResult.summary.fail}}；缺回执 {{probeResult.summary.missing}}；默认对照实测 {{probeResult.summary.defaultModel ? (probeResult.summary.defaultModel.provider+' / '+probeResult.summary.defaultModel.model) : '未观测'}}</p>
    <el-table v-if="probeResult" :data="probeResult.rows" max-height="220" size="small">
      <el-table-column label="标记" prop="marker" min-width="190"/>
      <el-table-column label="状态" width="90"><template #default="{row}"><el-tag size="small" :type="row.status==='pass'?'success':(row.status==='fail'?'danger':'info')">{{row.status}}</el-tag></template></el-table-column>
      <el-table-column label="实测路由" min-width="200"><template #default="{row}">{{row.actual ? (row.actual.provider+' / '+row.actual.model+' / '+(row.actual.reasoningEffort||'默认')) : '—'}}</template></el-table-column>
    </el-table>
    <template #footer><el-button @click="showHealth=false">关闭</el-button></template>
  </el-dialog>
  <el-dialog v-model="showPlan" :title="actions[action]" append-to-body width="min(660px,95vw)" top="6vh" :close-on-click-modal="false">
    <template v-if="refs">
      <h3>{{original.models[source].label}} · {{source}}</h3>
      <p>默认模型 {{refs.defaults.length}} 项 · 单独指定 {{refs.scenarios.length}} 项 · 含继承共 {{refs.affected.length}} 个场景分配</p>
      <p v-if="refs.defaults.length">关联方案：{{refs.defaults.map(k=>original.presets[k].label).join('、')}}</p>
      <div v-if="action==='delete' && removable.length"><p>可同时移除不再使用的方案（默认保留）</p>
        <el-checkbox-group v-model="retire" @change="target=''"><el-checkbox v-for="k in removable" :key="k" :value="k">{{original.presets[k].label}} · {{k}}</el-checkbox></el-checkbox-group>
      </div>
      <template v-if="needsTarget">
        <el-select v-model="target" aria-label="替代模型" placeholder="选择替代模型" filterable>
          <el-option v-for="m in candidates" :key="m.id" :value="m.id" :disabled="!!m.reason" :label="m.label"/>
        </el-select>
        <details v-if="candidates.some(m=>m.reason)"><summary>不可选原因</summary><p v-for="m in candidates.filter(m=>m.reason)" :key="m.id">{{m.id}}：{{m.reason}}</p></details>
        <p v-if="!candidates.length">没有其他启用的模型，请先启用合适的替代模型。</p>
      </template>
      <details v-if="affected.length"><summary>受影响的场景和阶段 · {{affected.length}} 项</summary>
        <div class="detail"><p v-for="r in affected" :key="r.presetId+':'+r.scene">{{original.presets[r.presetId].label}} / {{original.scenarios[r.scene].label}} · {{r.inherited?'继承':'指定'}} {{r.stages.join('、')}}</p></div>
      </details>
      <p v-if="refs.native">原生强度设置不会转给替代模型。{{action==='delete'?'删除时将清除原引用。':''}}</p>
      <p>仅修改本份草稿，涵盖全部方案。保留团队策略与场景继承，不改历史版本。</p>
      <el-alert v-if="preview.error" type="error" :closable="false" :title="preview.error"/>
      <el-alert v-else-if="preview.doc" :type="preview.after.presets.some(p=>!p.ready)?'warning':'success'" :closable="false" :title="`变更后：${preview.after.presets.filter(p=>p.ready).length} / ${preview.after.presets.length} 套方案可编译`"/>
    </template>
    <template #footer><el-button @click="showPlan=false">取消</el-button><el-button :type="action==='delete'?'danger':'primary'" :disabled="!preview.doc || store.busy" @click="apply">{{actions[action]}}并更新草稿</el-button></template>
  </el-dialog>
</template>
<style scoped>
.health-count{font-size:12px;border-radius:6px;line-height:20px;background:var(--df-amber-bg);color:var(--df-amber);margin-left:8px;padding:0 6px;font-weight:600}
p,.issue{font-size:14px;line-height:1.6;color:var(--df-muted);margin:10px 0;overflow-wrap:anywhere}.issue{display:grid;grid-template-columns:30% 1fr;gap:14px}.issue b,h3{color:var(--df-ink)}summary{cursor:pointer;color:var(--df-accent);margin:12px 0}.detail{max-height:180px;overflow:auto}.detail p{margin:4px 0}
</style>
