<script setup lang="ts">
import { computed,ref, watch, onBeforeUnmount } from 'vue';
import { invoke } from '@tauri-apps/api/core';
import { useConfigStore } from '@/stores/config';
import { ElMessageBox } from 'element-plus';
const props=defineProps<{project:string; revision:string; scene:string; preset:string; resource:string; evidence:string; stop:string; sensitive:boolean}>();
const store=useConfigStore();
type Result={revision:string;scene:string;preset:string;name:string;folder:string};
const visible=ref(false),busy=ref(false),error=ref(''),saved=ref('');
const id=ref(''),goal=ref(''),files=ref(''),outputs=ref(''),accept=ref(''),negative=ref('');
const steps=ref(12),minutes=ref(20);
const checked=ref<Result>();
const list=(text:string)=>text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
const unit=computed(()=>({id:id.value.trim(),goal:goal.value.trim(),inputs:list(files.value),write_scope:list(outputs.value),
  done_when:[...list(accept.value),...list(negative.value),props.evidence],stop_when:[props.stop],
  budget:{max_steps:steps.value,max_minutes:minutes.value},launch:{scenario:props.scene}}));
let generation=0;
function reset(){generation++;checked.value=undefined;error.value=saved.value='';}
watch(unit,reset,{flush:'sync'});
watch(()=>[props.project,props.revision,props.scene,props.preset],()=>{reset();visible.value=false;});
onBeforeUnmount(()=>generation++);
const valid=computed(()=>/^[a-z0-9][a-z0-9._-]{0,63}$/.test(unit.value.id) && !!unit.value.goal && !!accept.value.trim() && (!props.sensitive || !!negative.value.trim()));
async function run(save=false){
  if(!valid.value || busy.value || (save && !checked.value))return;
  const token=generation;busy.value=true;error.value='';
  const payload={project:props.project,scope:store.scopeId,unit:unit.value,baseRevision:props.revision,preset:props.preset};
  try {
    if(save){
      try {await ElMessageBox.confirm('仅导出到本机客户端目录，包含本页填写的目标和相对路径。请确认无敏感内容。不会登记、执行或授权写入。','导出短工单？',{confirmButtonText:'确认导出',cancelButtonText:'取消'});}catch{return;}
      if(token!==generation)return;
    }
    const result=await invoke<Result>('project_deployment',{payload:{...payload,action:save?'unitExport':'unitPreview',...(save?{confirm:true,revision:checked.value.revision}:{})}});
    if(token!==generation)return;
    checked.value=result;
    if(save)saved.value=`已导出到客户端 data/deployments/${result.folder}/work-orders/${result.name}。尚未登记或派发。`;
  }catch(e){if(token===generation){checked.value=undefined;error.value=typeof e==='string'?e:'请核对项目版本、文件边界与短单内容。';}}
  finally{busy.value=false;}
}
</script>
<template>
  <el-button type="primary" plain @click="visible=true">生成短工单</el-button>
  <el-dialog v-model="visible" append-to-body :close-on-click-modal="false" width="min(740px,94vw)" title="场景短工单草案" :show-close="!busy" :close-on-press-escape="!busy">
    <div class="draft-shell"><strong>{{scene}} · {{resource}}</strong>
    <p>仅指定场景，按实际领取时的活动方案解析。请核对授权和原有计划，勿写入凭据。导出不会创建任务或运行模型。</p>
    <el-form label-position="top" :disabled="busy" @submit.prevent>
      <div class="fields"><el-form-item label="短单编号"><el-input v-model="id" maxlength="64" aria-label="短单编号" placeholder="如 fix-filter"/></el-form-item>
      <el-form-item label="步骤上限"><el-input-number :min="1" :max="1000" v-model="steps"/></el-form-item>
      <el-form-item label="分钟上限"><el-input-number :min="1" :max="1440" v-model="minutes"/></el-form-item></div>
      <el-form-item label="本次目标"><el-input v-model="goal" maxlength="1000" aria-label="本次目标"/></el-form-item>
      <div class="files"><el-form-item label="输入文件 · 每行一个相对路径"><el-input type="textarea" v-model="files" placeholder="例如 src/view.vue"/></el-form-item>
      <el-form-item label="允许修改的文件 · 不填则不声明写入"><el-input type="textarea" v-model="outputs" placeholder="例如 tests/view.test.js"/></el-form-item></div>
      <el-form-item label="可验证的完成条件"><el-input v-model="accept" aria-label="可验证的完成条件" placeholder="说明真实操作与预期结果"/></el-form-item>
      <el-form-item :label="sensitive?'风险反例（必填）':'风险反例（适用时）'"><el-input v-model="negative" aria-label="风险反例" placeholder="例如普通用户操作被拒，原数据未改变"/></el-form-item>
    </el-form>
    <el-alert v-if="error || saved" :type="error?'error':'success'" :title="error || saved" :closable="false"/>
    <pre v-if="checked">{{JSON.stringify(unit,null,2)}}</pre></div>
    <template #footer><el-button :disabled="busy" @click="visible=false">关闭</el-button>
      <el-button :disabled="busy || !valid" @click="run(false)">校验短工单</el-button>
      <el-button type="primary" :disabled="busy || !checked || !!saved" @click="run(true)">导出到本机</el-button></template>
  </el-dialog>
</template>
<style scoped>
.draft-shell{overflow-wrap:anywhere;line-height:1.5}.fields,.files{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:10px}.files{grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr))}pre{white-space:pre-wrap;max-height:220px;overflow:auto;margin-top:10px;background:var(--df-soft);padding:12px}
</style>