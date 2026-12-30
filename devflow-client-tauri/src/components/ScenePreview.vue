<script setup lang="ts">
import SceneWorkOrder from './SceneWorkOrder.vue';
import { useSceneEntries } from '@/lib/use-display-order.js';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
import { invoke } from '@tauri-apps/api/core';
import type { ModelConfig } from '@/types/config';
type Preview = {scene:string; preset:string; sensitive:boolean; available:boolean; baseRevision:string; source:string; resource:string; delegation:string; read:string; action:string; evidence:string; stop:string; guard:string};
const store=useConfigStore();
const props=defineProps<{ linked?:boolean;project:string; config:ModelConfig; revision:string }>();
const scene=ref(''), preset=ref(''), sensitive=ref(false), open=ref(false), busy=ref(false), error=ref('');
const result=ref<Preview>();
const scenes=useSceneEntries(()=>props.config);
const presets=computed(()=>Object.entries(props.config.presets));
let generation=0;
function invalidate(){ generation++;result.value=undefined;error.value='';busy.value=false; }
watch(()=>[props.project,props.revision,props.config],()=>{
  invalidate();preset.value=props.config.active_preset;scene.value='';sensitive.value=false;open.value=false;
},{immediate:true});
watch([scene,preset,sensitive],invalidate,{flush:'sync'});
onBeforeUnmount(invalidate);
async function preview(){
  if(!scene.value || !preset.value || busy.value)return;
  invalidate();const seq=generation;busy.value=true;
  try{
    const payload={action:'previewScene',project:props.project,scene:scene.value,preset:preset.value,baseRevision:props.revision,sensitive:sensitive.value};
    const data=await invoke<Preview>('project_deployment',{payload});
    if(seq===generation)result.value=data;
  }catch(e){if(seq===generation)error.value=typeof e==='string'?e:'试算不可用，请重新读取项目。';}
  finally{if(seq===generation)busy.value=false;}
}
</script>
<template>
  <section class="df-panel scene-audit" aria-label="场景试算">
    <div class="df-heading"><div><h2>场景与验收</h2><p>当前项目有 {{scenes.length}} 个场景。选择现有场景对照方案，不修改项目、不调用模型。</p></div>
      <el-button :aria-expanded="open" @click="open=!open">{{open?'收起试算':'展开试算'}}</el-button></div>
    <template v-if="open">
      <div class="inputs">
        <label>场景<select v-model="scene" aria-label="试算场景"><option disabled value="">请选择场景</option><option v-for="[id,row] in scenes" :key="id" :value="id">{{row.label}} · {{id}}</option></select></label>
        <label>配置方案<select v-model="preset" aria-label="对照方案"><option v-for="[id,row] in presets" :key="id" :value="id">{{row.label}} · {{id===config.active_preset?'当前 · ':''}}{{id}}</option></select></label>
        <el-checkbox v-model="sensitive">涉及权限或其他高风险</el-checkbox>
        <el-button type="primary" :loading="busy" :disabled="!scene" @click="preview">只读试算</el-button>
      </div>
      <el-alert v-if="error" type="warning" :title="error" :closable="false"/>
      <article v-if="result" aria-live="polite">
        <div class="line"><el-tag :type="result.available?'info':'warning'">{{result.available?'预览 · 未实跑':'该方案不可用'}}</el-tag><strong>{{result.source}}</strong></div>
        <el-button text type="primary" v-if="linked && result.available" @click="$router.push({path:'/delivery',query:{scope:store.scopeId,scene,preset,sensitive:sensitive?'1':'0'}})">带入试点</el-button>
        <SceneWorkOrder v-if="linked && result.available && preset===config.active_preset && scene!=='browser_operation'"
          :project="project" :revision="revision" :scene="scene" :preset="preset" :evidence="result.evidence" :stop="result.stop" :resource="result.resource" :sensitive="sensitive"/>
        <p class="resource">{{result.resource}}</p><p v-if="result.delegation">{{result.delegation}}</p>
        <dl><dt>只需核对</dt><dd>{{result.read}}</dd><dt>执行建议</dt><dd>{{result.action}}</dd><dt>验收依据</dt><dd>{{result.evidence}}</dd><dt>停止条件</dt><dd>{{result.stop}}</dd></dl>
        <el-alert v-if="result.guard" :title="result.guard" type="warning" :closable="false"/>
      </article>
      <p>试算基于项目磁盘配置，不含未保存草稿。短工单、任务指定优先于阶段；已领取的任务看原回执。现有持权、清单和人工验收要求始终保留。</p>
    </template>
  </section>
</template>
<style scoped>
.scene-audit{display:grid;gap:14px;padding:18px;min-width:0;overflow-wrap:anywhere}.inputs,.line{display:flex;align-items:center;flex-wrap:wrap;gap:12px}.inputs label:not(.el-checkbox){flex:1;min-width:min(210px,100%);display:grid;gap:5px;color:var(--df-muted);font-size:13px}.inputs select{height:36px;max-width:100%;min-width:0;border-radius:7px;background:var(--el-bg-color);border:1px solid var(--el-border-color);color:var(--el-text-color-primary);padding:0 8px}.inputs .el-checkbox{margin:0}.resource{font-weight:600;color:var(--df-accent);margin:8px 0}.scene-audit h2{font-size:16px;margin:0}p{margin:4px 0;color:var(--df-muted);font-size:13px;line-height:1.55}article{background:var(--df-soft);padding:14px;border-radius:10px}dl{display:grid;grid-template-columns:5em minmax(0,1fr);gap:8px;font-size:14px;line-height:1.6}dt{color:var(--df-muted)}dd{margin:0}
</style>
