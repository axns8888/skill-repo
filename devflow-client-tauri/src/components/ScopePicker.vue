<script setup>
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import { localEditor } from '@/lib/local-draft';
const store=useConfigStore(), editor=useJsonEditor(), router=useRouter();
const visible=ref(false), host=ref(''), project=ref('');
const title=computed(()=>store.scope ? [store.catalog.hosts.find(h=>h.id===store.scope.host)?.name || store.scope.host,
  store.catalog.projects.find(p=>p.id===store.scope.project)?.name || store.scope.project].join(' / ') : '本机工作副本');
const prefix=computed(()=>`${host.value}+${project.value}+`);
const latest=computed(()=>store.profiles.map(p=>p.id).filter(id=>id.startsWith(prefix.value)).sort().at(-1));
async function open() {
  if (localEditor.value && !editor.unsaved) return ElMessage.warning('请先保存或撤销本页修改');
  host.value=store.scope?.host || ''; project.value=store.scope?.project || '';
  visible.value=true; await store.loadCatalog();
}
function catalog(){visible.value=false;router.push('/catalog');}
async function change(local=false) {
  if (store.busy) return;
  if (store.dirty || editor.unsaved || localEditor.value) {
    try {await ElMessageBox.confirm('切换将丢弃未保存的模型草稿和编辑器内容。需要保留时请先保存。','确认切换范围？',{confirmButtonText:'丢弃并切换',cancelButtonText:'继续编辑',type:'warning'});} catch{return;}
  }
  try {
    await store.switchScope(local?null:{host:host.value,project:project.value});
    editor.clear(); visible.value=false; ElMessage.success('已切换到 '+title.value);
  } catch(e) {ElMessage.error('切换失败：'+e.message);}
}
</script>
<template>
  <button type="button" class="context" :title="title" aria-label="切换主机和项目" :disabled="store.busy || !store.doc" @click="open"><el-icon><Monitor/></el-icon><b>{{title}}</b><el-icon><ArrowDown/></el-icon></button>
  <el-dialog v-model="visible" append-to-body title="切换主机与项目" width="min(540px,94vw)" :close-on-click-modal="false">
    <el-form label-position="top" :disabled="store.busy">
      <el-form-item label="主机"><el-select aria-label="选择主机" filterable v-model="host" placeholder="请选择"><el-option v-for="h in store.catalog.hosts" :key="h.id" :value="h.id" :label="h.name+' · '+h.id"/></el-select></el-form-item>
      <el-form-item label="项目"><el-select aria-label="选择项目" filterable v-model="project" placeholder="请选择"><el-option v-for="p in store.catalog.projects" :key="p.id" :value="p.id" :label="p.name+' · '+p.id"/></el-select></el-form-item>
    </el-form>
    <el-alert v-if="host && project" :closable="false" :title="latest ? '载入最新版本：'+latest+'.json' : '首次使用：以已保存的本机模型表为起点，不自动改写供应商。'"/>
    <p>切换只载入配置，不会连接远端或修改运行环境。</p>
    <el-button link type="primary" @click="catalog">管理主机与项目 →</el-button>
    <template #footer><el-button v-if="store.scope" :disabled="store.busy" @click="change(true)">返回本机副本</el-button><el-button @click="visible=false">取消</el-button><el-button type="primary" :disabled="!host || !project" :loading="store.busy" @click="change(false)">切换范围</el-button></template>
  </el-dialog>
</template>
<style scoped>
.context{border:1px solid var(--el-color-primary-light-7);background:var(--df-tint);color:var(--df-accent);padding:0 12px;min-width:96px;max-width:250px;display:flex;align-items:center;gap:8px;height:36px;border-radius:9px;cursor:pointer}.context b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:13px}.context:hover{border-color:var(--df-accent)}p{color:var(--df-muted);font-size:14px;line-height:1.65;margin:12px 0}
</style>
