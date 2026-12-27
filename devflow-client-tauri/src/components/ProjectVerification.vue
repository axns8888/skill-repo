<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue';
import { ElMessageBox } from 'element-plus';
import { invoke } from '@tauri-apps/api/core';
import { useRoute } from 'vue-router';
type Route = {stage:string; scenario:string; tier:string; executor:string; provider:string; model:string; reasoning:string; source:string};
type Report = {state:string;modelFile:string;configHash:string;preset:string;routes:Route[];checks:{label:string;status:string;detail:string}[];task?:{id:string;stage:string;status:string;source:string;configured:string;effective:string;evidence:string}};
type Result = {status:string;stage:string;executor:string;provider:string;model:string;reasoning:string;evidence:string;time:string};
const props=defineProps<{project:string;refreshKey:number}>();
const emit=defineEmits<{state:[report:Report|null]}>();
const route=useRoute();
const stateNames:Record<string,string>={uninitialized:'未初始化',unlinked:'未关联项目模型',disabled:'未启用选模或调度',loaded:'已加载',error:'配置异常'};
const sourceNames:Record<string,string>={stage:'阶段',unit:'短工单',task:'任务',default:'默认',inherited:'继承'};
const statusLabels:Record<string,string>={pass:'通过',warn:'注意',fail:'失败',unknown:'未核实'};
const resultNames:Record<string,string>={verified:'调用已验证',unverified:'证据不足',failed:'调用失败'};
const report=ref<Report>(), result=ref<Result>(), error=ref(''), busy=ref(false), running=ref(false), stage=ref('P2');
const taskId=ref(typeof route.query.task==='string'?route.query.task:'');
const choices=computed(()=>report.value?.routes.filter(r=>/^P[0-4]$/.test(r.stage) && r.executor==='dsh' && r.provider && r.model) || []);
const current=computed(()=>choices.value.find(r=>r.stage===stage.value));
let generation=0;
async function verify(id='') {
  const seq=++generation;
  error.value=''; report.value=undefined; result.value=undefined; emit('state',null);
  if(!props.project)return;
  busy.value=true;
  try {
    const data=await invoke<Report>('project_deployment',{payload:{action:'verifyProject',project:props.project,...(id?{taskId:id}:{})}});
    if(seq!==generation)return; report.value=data; emit('state',data);
    if(!current.value)stage.value=choices.value[0]?.stage || '';
  } catch(e){if(seq===generation)error.value=typeof e==='string'?e:'核验失败，请检查项目目录和运行环境。';}
  finally{if(seq===generation)busy.value=false;}
}
watch(()=>[props.project,props.refreshKey],()=>{void verify(taskId.value.trim())},{immediate:true});
watch(stage,()=>{result.value=undefined;});
onBeforeUnmount(()=>{generation++;});
async function smoke(){
  const r=current.value, snapshot=report.value, seq=generation;
  if(running.value || busy.value || !r || snapshot?.state!=='loaded')return;
  try {
    await ElMessageBox.confirm(`通过 ${r.provider} / ${r.model} 发起一次最小回显请求，可能产生费用。仅测试 ${r.stage} 的默认路由，不发送项目内容、不代替真实工单。`, '确认模型冒烟测试？',{confirmButtonText:'仅调用一次',cancelButtonText:'取消',type:'warning'});
  } catch {return;}
  if(seq!==generation || current.value!==r || running.value)return;
  running.value=true;result.value=undefined;error.value='';
  try {
    const data=await invoke<Result>('project_deployment',{payload:{action:'smoke',project:props.project,stage:r.stage,configHash:snapshot.configHash,confirm:true}});
    if(seq===generation)result.value=data;
  } catch(e){if(seq===generation)error.value=typeof e==='string'?e:'测试结果未知，请先检查执行记录，勿重复发送。';}
  finally{running.value=false;}
}
</script>
<template>
  <section v-if="project" class="df-panel verification" aria-label="运行时验证">
    <div class="df-heading"><div><h2>运行时验证</h2><p>读取项目实际配置。阶段路由不含任务或短工单的单独指定。</p></div>
      <el-button icon="Refresh" :loading="busy" :disabled="running" @click="verify(taskId.trim())">重新验证</el-button></div>
    <el-alert v-if="error" type="error" :title="error" :closable="false"/>
    <template v-if="report">
      <div class="line"><el-tag :type="report.state==='loaded'?'success':'warning'">{{stateNames[report.state]||'未验证'}}</el-tag><strong>{{report.preset||'未采用方案'}}</strong><code>{{report.modelFile}}</code><code :title="report.configHash">{{report.configHash.slice(0,12)}}</code></div>
      <div class="checks"><div v-for="(c,i) in report.checks" :key="i" class="check">
        <div class="line"><strong>{{c.label}}</strong><el-tag size="small" :type="c.status==='pass'?'success':c.status==='fail'?'danger':c.status==='warn'?'warning':'info'">{{statusLabels[c.status]||'未核实'}}</el-tag></div>
        <p>{{c.detail}}</p></div></div>
      <el-table v-if="report.routes.length" :data="report.routes" size="small">
        <el-table-column prop="stage" label="阶段" width="92"/><el-table-column prop="scenario" label="场景" min-width="125"/>
        <el-table-column prop="tier" label="配置ID" min-width="108"/>
        <el-table-column label="执行工具 / 供应商 / 模型" min-width="240"><template #default="{row}">{{ [row.executor,row.provider,row.model].filter(Boolean).join(' / ') || '沿用会话' }}</template></el-table-column>
        <el-table-column prop="reasoning" label="强度" width="92"/><el-table-column label="来源" width="95"><template #default="{row}">{{sourceNames[row.source]||row.source}}</template></el-table-column>
      </el-table>
      <div class="split">
        <div><h3>跟踪实际工单</h3><p>已运行的会话以执行回执为准，不以当前配置推断。</p>
          <div class="line"><el-input clearable v-model="taskId" placeholder="输入工单编号" aria-label="工单编号" @keyup.enter="!running && !busy && verify(taskId.trim())"/><el-button :disabled="!taskId.trim() || running || busy" @click="verify(taskId.trim())">查询回执</el-button></div>
          <div v-if="report.task && taskId.trim()===report.task.id" class="record"><strong>{{report.task.id}} · {{report.task.stage}} · {{report.task.status}}</strong><p>来源：{{report.task.source||'未知'}}</p><p>声明：{{report.task.configured || '无'}}</p><p>实际：{{report.task.effective || '暂无回执'}}</p><p>{{report.task.evidence}}</p></div>
        </div>
        <div><h3>真实模型测试</h3><p>仅原生路由。每次单独确认，可能产生调用费用。</p>
          <div class="line"><el-select v-model="stage" :disabled="running || report.state!=='loaded'" aria-label="测试阶段" placeholder="无可用路由"><el-option v-for="r in choices" :key="r.stage" :label="r.stage+' · '+r.tier" :value="r.stage"/></el-select><el-button plain type="primary" :loading="running" :disabled="!current || report.state!=='loaded' || busy" @click="smoke">执行冒烟测试</el-button></div>
          <div v-if="result" class="record"><b>{{resultNames[result.status] || '未核实'}} · {{result.stage}}</b><p>{{result.time}}</p><p>{{[result.provider,result.model,result.reasoning].filter(Boolean).join(' / ')}}</p><p>{{result.evidence}}</p></div>
        </div>
      </div>
    </template>
  </section>
</template>
<style scoped>
.verification{padding:20px;display:grid;gap:14px;min-width:0;overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr);container-type:inline-size}.line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.line :is(.el-input,.el-select){flex:1;min-width:130px}.checks,.split{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}.split{grid-template-columns:repeat(auto-fit,minmax(min(100%,335px),1fr))}.split>div,.check{background:var(--df-soft);border-radius:10px;padding:14px}.record{border-top:1px solid var(--df-line);padding-top:10px;margin-top:12px}h2,h3{font-size:16px;margin:0;color:var(--df-ink)}h3{font-size:15px}p,code{font-size:13px;line-height:1.6;color:var(--df-muted);margin:6px 0}.check .line{justify-content:space-between}
</style>
