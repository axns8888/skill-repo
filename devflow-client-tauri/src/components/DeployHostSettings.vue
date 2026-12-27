<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessageBox } from 'element-plus';
import { configApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import type { PortableEnvironment, DshSettings } from '@/types/config';
import { dshFields } from '@/lib/portable-settings.js';
const props=defineProps<{environment:PortableEnvironment}>();
const store=useConfigStore(), snapshot=ref<DshSettings>(), preview=ref<DshSettings>();
const busy=ref(false), message=ref(''), error=ref('');
const expected=computed(()=>props.environment.dsh ?? {});
const rows=computed(()=>dshFields.filter(f=>Object.hasOwn(expected.value,f.key)));
const show=(v:unknown)=>typeof v==='boolean' ? v?'开启':'关闭' : v ?? '未设置';
watch(()=>props.environment,()=>{snapshot.value=preview.value=undefined;message.value=error.value='';});
async function run(task:()=>Promise<void>){
  if(busy.value)return;busy.value=true;error.value='';
  try {await task();} catch(e){error.value=(e as Error).message;}
  finally {busy.value=false;}
}
function inspectLocal(){return run(async()=>{
  preview.value=undefined;message.value='';snapshot.value=await configApi.dshSettings();
});}
async function merge(){
  const old=snapshot.value;if(!old)return;
  try { await ElMessageBox.confirm('只将表中列出的值合并至本机期望表，不修改运行参数。其他期望保持不变。','合并期望值？',{confirmButtonText:'确认合并',cancelButtonText:'取消'}); }catch{return;}
  if(old.desiredRevision!==snapshot.value?.desiredRevision)return;
  await run(async()=>{
    const saved=await configApi.saveDshSettings(old.desiredRevision,{...old.expected,...expected.value});
    store.dshSettings=saved;snapshot.value=saved;message.value='期望值已保存，尚未修改本机运行参数。';
    const check=await configApi.checkDshEnv();
    if(check.desiredRevision!==saved.desiredRevision)throw Error('本机期望值已变化，请重新读取');
    preview.value=check;
    message.value=check.changes?.length?'以下为本机全部待应用差异（含原有期望值），请逐项核对。':'本机参数与期望值一致，无需应用。';
  });
}
async function apply(){
  const p=preview.value;if(!p?.changes?.length)return;
  try {await ElMessageBox.confirm('即将备份并修改这台电脑的 DSH 全局参数，影响其他项目。项目回滚不会撤销本机参数。','确认应用全部差异？',{confirmButtonText:'备份并应用',cancelButtonText:'取消',type:'warning'});} catch{return;}
  if(preview.value!==p)return;
  await run(async()=>{
    preview.value=undefined;
    const result=await configApi.applyDshEnv(p.revision,p.desiredRevision);
    store.dshSettings=snapshot.value=result;
    message.value=result.changes?.length?'应用后仍有差异，请重新检查。':`已复检，重启 DSH 后生效。${result.backupFile || ''}`;
  });
}
</script>
<template>
  <section class="df-panel host-panel" v-if="rows.length">
    <div class="df-heading"><div><h2>DSH 本机设置 · 可选</h2><p>项目只保存期望值。此处操作另行确认，影响本机所有项目。</p></div><el-button :loading="busy" @click="inspectLocal">对照本机</el-button></div>
    <template v-if="snapshot"><div v-for="f in rows" :key="f.key" class="host-row"><span>{{f.label}}</span><span>当前 {{show(snapshot.effective[f.key])}}</span><b>方案 {{show(expected[f.key])}}</b></div>
      <el-button v-if="!preview" :disabled="busy" @click="merge">合并到本机期望表</el-button></template>
    <el-alert v-if="error || message" :title="error || message" :type="error?'error':'info'" :closable="false"/>
    <div v-for="d in preview?.changes" :key="d.key" class="host-row"><span>{{d.label}}</span><span>{{show(d.from)}}</span><b>→ {{show(d.to)}}</b></div>
    <el-button v-if="preview?.changes?.length" type="primary" :disabled="busy" @click="apply">确认按差异应用到本机</el-button>
  </section>
</template>
<style scoped>
.host-panel{padding:20px;display:grid;gap:12px;overflow-wrap:anywhere}.host-row{display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px;border-top:1px solid var(--df-line);padding-top:10px}h2{font-size:16px;margin:0}.host-row b{color:var(--df-accent)}
</style>
