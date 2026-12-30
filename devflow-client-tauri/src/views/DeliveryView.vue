<script setup lang="ts">
import { useDisplayOrder } from '@/lib/use-display-order.js';
import { computed, defineAsyncComponent, ref, shallowRef, onBeforeUnmount, watch } from 'vue';
import { useRoute, onBeforeRouteLeave } from 'vue-router';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { ElMessageBox } from 'element-plus';
import { useConfigStore } from '@/stores/config';
import { configApi } from '@/api/client';
import { useLocalDraft } from '@/lib/local-draft';
import DeliveryPilot from '@/components/DeliveryPilot.vue';
import type { ProjectData } from '@/lib/deploy-workbench';
const ApplicationBench=defineAsyncComponent(()=>import('@/components/ApplicationBench.vue'));
type Kind='development'|'application';
type Row=Record<string,any>;
type Snapshot={kind:Kind; revision:string;rows:Row[]};
type Facts={taskId:string;scene:string;elapsedMinutes:number|null;recoveryMinutes:number|null;model:string;routeVerified:boolean;status:string;notes:string[]};
const store=useConfigStore(),route=useRoute(),kind=ref<Kind>('development');
const disk=shallowRef<ProjectData>(),snapshot=shallowRef<Snapshot>(),facts=shallowRef<Facts>();
const project=ref(''),editing=ref(false),busy=ref(false),saving=ref(false),uncertain=ref(false);
const error=ref(''),notice=ref(''),warning=ref(''),file=ref<HTMLInputElement>();
const tasks=ref<{id:string;status:string;source:string}[]>([]);
const seed=computed(()=>{
  const q=route.query; if(q.scope!==store.scopeId)return {};
  const config=disk.value?.config;
  const scene=typeof q.scene==='string' && Object.hasOwn(config?.scenarios??{},q.scene)?q.scene:undefined;
  const preset=typeof q.preset==='string' && Object.hasOwn(config?.presets??{},q.preset)?q.preset:undefined;
  return {task:typeof q.task==='string'?q.task:undefined,scene,preset,sensitive:q.sensitive==='1'};
});
const {rows:scenes}=useDisplayOrder('scenes',
  ()=>Object.entries(disk.value?.config?.scenarios??{}).map(([id,value])=>({id,label:value.label})),
  item=>item.id,()=>disk.value?.config?.stage_scenarios);
const presets=computed(()=>Object.entries(disk.value?.config?.presets??{}).map(([id,value])=>({id,label:value.label})));
const disabled=computed(()=>busy.value || saving.value || store.busy);
useLocalDraft(computed(()=>editing.value || saving.value),{name:'评估样本'});
onBeforeRouteLeave(()=>!saving.value);
let seq=0;onBeforeUnmount(()=>{seq++});
const message=(e:unknown)=>typeof e==='string'?e:(e instanceof Error?e.message:'评估数据不可用，请重新读取');
const request=<T,>(action:string, extra:Record<string,unknown>={})=>invoke<T>('project_deployment',{payload:{action,project:project.value,scope:store.scopeId,...(action==='pilotFacts'?{}:{kind:kind.value}),...extra}});
async function load(){
  const token=++seq;busy.value=true;error.value=notice.value=warning.value='';editing.value=false;uncertain.value=false;
  project.value='';disk.value=undefined;facts.value=undefined;snapshot.value=undefined;tasks.value=[];
  if(!isTauri()){busy.value=false;return;}
  try{
    const path=await invoke<string|null>('bound_project_directory',{scope:store.scopeId});
    if(token!==seq || !path)return;project.value=path;
    const state=await request<Snapshot>('pilotRead');
    if(token!==seq)return;snapshot.value=state;
    try {const data=await invoke<ProjectData>('project_deployment',{payload:{action:'readProject',project:path}});if(token===seq)disk.value=data;}
    catch{if(token===seq)warning.value='项目配置当前不可读取。仅显示已有观察，不会自动选模或改写项目。';}
  }catch(e){if(token===seq)error.value=message(e);}
  finally{if(token===seq)busy.value=false;}
}
watch(()=>store.scopeId,()=>{kind.value='development';void load()},{immediate:true});
async function switchTo(next:Kind){
  if(disabled.value)return;
  if(editing.value || uncertain.value){try{await ElMessageBox.confirm('请先确认已保存的记录。继续将丢弃未保存的输入，只读取磁盘现状。','重新读取评估？',{confirmButtonText:'丢弃并读取',cancelButtonText:'继续编辑'});}catch{return;}}
  kind.value=next;await load();
}
async function readTasks(){
  if(disabled.value)return;const token=seq;busy.value=true;error.value='';
  try{const data=await configApi.executionCenter(store.scopeId);if(token!==seq)return;
    if(data.boundProject!==project.value)throw Error('绑定目录已变更，请重新读取。');
    tasks.value=data.tasks.map(t=>({id:t.task_id,status:t.stage||'未知',source:t.source}));
    notice.value=tasks.value.length?`读取到 ${tasks.value.length} 条工单索引。仅作选择，不计为已验收。`:'未找到工单索引，仍可按编号核实，不代表没有工作。';
  }catch{if(token===seq)error.value='工单索引暂不可用。可按编号查原始记录，不会重派或新增样本。';}
  finally{if(token===seq)busy.value=false;}
}
async function lookup(taskId:string){
  if(disabled.value)return;const token=seq;busy.value=true;error.value=notice.value='';facts.value=undefined;
  try{const next=await request<Facts>('pilotFacts',{taskId});if(token===seq && next.taskId===taskId)facts.value=next;}
  catch(e){if(token===seq)error.value=message(e);}
  finally{if(token===seq)busy.value=false;}
}
async function save(rows:Row[]){
  if(disabled.value || !snapshot.value)return;
  if(uncertain.value){error.value='上次写入未核实，请先重新读取，禁止重复提交。';return;}
  const token=seq;error.value=notice.value='';saving.value=true;
  try{
    const saved=await request<Snapshot>('pilotSave',{revision:snapshot.value.revision,rows,confirm:true});
    if(token!==seq)return;snapshot.value=saved;editing.value=false;facts.value=undefined;notice.value=`已保存 ${saved.rows.length} 条观察并回读，未修改项目。`;
  }catch(e){if(token===seq){uncertain.value=true;error.value=message(e)+'。已保留本次输入，请先核对当前文件，勿重复提交。';}}
  finally{if(token===seq)saving.value=false;}
}
async function importRows(){
  const selected=file.value?.files?.[0];if(file.value)file.value.value='';
  if(!selected || disabled.value || editing.value || !snapshot.value)return;
  const token=seq,previous=snapshot.value;error.value='';busy.value=true;
  try{
    if(selected.size>128*1024)throw Error('导入文件不能超过 128 KiB');
    const incoming=JSON.parse((await selected.text()).replace(/^\uFEFF/,''));
    if(!Array.isArray(incoming)||!incoming.length)throw Error('请提供非空样本数组，不能直接导入汇总报告');
    const validator=kind.value==='development'?await import('@/lib/delivery-pilot.mjs'):await import('@/lib/application-bench.mjs');
    const rows=[...previous.rows,...incoming];validator.validateRows(rows);
    if(token!==seq)return;
    try{await ElMessageBox.confirm(`追加 ${incoming.length} 条脱敏观察，合计 ${rows.length} 条，不覆盖已有编号。请确认不含隐私和业务原文。`,'确认导入？',{confirmButtonText:'确认追加',cancelButtonText:'取消'});}catch{return;}
    if(token!==seq || snapshot.value!==previous)return;busy.value=false;await save(rows);
  }catch(e){if(token===seq)error.value=e instanceof SyntaxError?'文件格式错误，请使用有效的 JSON 数组。':message(e);}
  finally{if(token===seq)busy.value=false;}
}
async function exportSummary(){
  if(disabled.value || !snapshot.value?.rows.length)return;const token=seq;busy.value=true;error.value='';
  try{
    const result=await request<{name:string;revealed:boolean}>('pilotExport',{revision:snapshot.value.revision,confirm:true});
    if(token===seq)notice.value=`已导出至客户端 data/deployments/pilot-reports/${result.name}。报告含匿名编号及分组，请核实后分享。`;
  }catch(e){if(token===seq)error.value=message(e);}
  finally{if(token===seq)busy.value=false;}
}
</script>
<template>
  <section class="df-page delivery" aria-label="交付评估">
    <header class="df-heading"><div><h1>交付评估</h1><p>自愿记录，按当前主机、范围和绑定目录隔离。不修改项目、派发任务或发起模型请求。</p></div>
      <div class="df-actions"><el-button icon="Refresh" :disabled="disabled" @click="switchTo(kind)">重新读取</el-button><el-button icon="FolderOpened" @click="$router.push('/deploy')">项目接入</el-button></div>
    </header>
    <el-alert v-if="error" :title="error" :closable="false" type="error"/>
    <el-alert v-if="warning" :title="warning" :closable="false" type="warning"/>
    <el-alert v-if="notice" :title="notice" :closable="false" type="info"/>
    <section v-if="!project && !busy && !error" class="df-panel intro"><h2>先绑定本机项目</h2><p>绑定只记录目录，不要求初始化、切换方案或开启调度。普通任务不必参加试点。</p></section>
    <section v-if="project" class="df-panel intro">
      <div class="df-heading"><div><small>当前项目 · {{store.scopeId}}</small><strong>{{project}}</strong></div>
        <div class="df-actions">
          <el-button :type="kind==='development'?'primary':'default'" :disabled="disabled || kind==='development'" @click="switchTo('development')">开发交付试点</el-button>
          <el-button :type="kind==='application'?'primary':'default'" :disabled="disabled || kind==='application'" @click="switchTo('application')">智能应用评测</el-button>
        </div>
      </div>
      <div class="df-actions tools" v-if="snapshot">
        <el-button v-if="kind==='development'" :disabled="disabled || editing" @click="readTasks">读取工单索引</el-button>
        <input hidden type="file" accept=".json,application/json" ref="file" @change="importRows"/>
        <el-button :disabled="disabled || editing || uncertain" icon="Upload" @click="file?.click()">导入脱敏样本</el-button>
        <el-button :disabled="disabled || editing || uncertain || !snapshot.rows.length" icon="Download" @click="exportSummary">导出已存汇总</el-button>
        <small>只存本机客户端数据区 · 每类最多 80 条 · 请勿填写真实姓名、凭据或问答原文</small>
      </div>
      <p v-if="kind==='development' && (seed.task || seed.scene)">带入：{{seed.task || seed.scene}} {{seed.preset || ''}} {{seed.sensitive?'· 高风险':''}}。仅为填写参考，不代表实际调用或验收通过。</p>
    </section>
    <template v-if="snapshot && project">
      <DeliveryPilot v-if="kind==='development'" :rows="snapshot.rows" :project="project" :disabled="disabled" :scenes="scenes" :presets="presets" :tasks="tasks" :seed="seed" :facts="facts" @save="save" @editing="editing=$event" @lookup="lookup"/>
      <ApplicationBench v-else :rows="snapshot.rows" :project="project" :disabled="disabled" :scenes="scenes" :presets="presets" :tasks="tasks" @save="save" @editing="editing=$event"/>
    </template>
  </section>
</template>
<style scoped>
.intro{padding:18px;display:grid;gap:12px;overflow-wrap:anywhere}.intro strong{display:block;font-size:15px;margin-top:6px}.intro h2{font-size:17px;margin:0}.intro p,.intro small{line-height:1.65;color:var(--df-muted);margin:0}.tools{padding-top:12px;border-top:1px solid var(--df-line)}.delivery{min-width:0}.delivery :deep(.el-alert__title){overflow-wrap:anywhere}
</style>
