<script setup>
import { useSceneReferences } from '@/lib/use-display-order.js';
import { computed, ref, shallowRef } from 'vue';
import { modelReferences, renameModels } from '../lib/model-rename.js';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
const store = useConfigStore(), editor = useJsonEditor();
const shown = ref(false), source = ref(''), target = ref(''), original = shallowRef(null);
const refs = computed(() => original.value && modelReferences(original.value,source.value));
const affected = useSceneReferences(() => original.value, () => refs.value?.affected ?? []);
function open(id) {
  source.value = id; target.value = ''; original.value = store.doc; shown.value = true;
}
defineExpose({open});
const preview = computed(() => {
  if (!shown.value) return {};
  if (store.doc !== original.value || store.conflict) return {error:'模型表已变化，请重新加载后再试。'};
  if (editor.unsaved) return {error:'请先处理未保存的 JSON 编辑，避免旧内容覆盖新编号。'};
  if (!target.value) return {};
  try { return {doc:renameModels(original.value,{[source.value]:target.value})}; }
  catch(e) { return {error:e.message}; }
});
function confirm() {
  if (store.busy || !preview.value.doc) return;
  store.replaceDraft(preview.value.doc); shown.value = false;
  store.toast(`已将 ${source.value} 改为 ${target.value} 并更新引用。${store.scope?'请选择覆盖保存或另存为新版本。':'请保存模型草稿。'}`,'success');
}
</script>
<template>
  <el-dialog v-model="shown" title="重命名配置ID" width="min(620px, 94vw)" append-to-body :close-on-click-modal="false">
    <template v-if="refs">
      <div class="rename"><code>{{source}}</code><el-icon><Right/></el-icon><el-input v-model.trim="target" aria-label="新配置ID" placeholder="新配置ID，例如 planning" maxlength="64" clearable /></div>
      <p>以小写字母开头，可用小写字母、数字、下划线和短横线。</p>
      <div class="counts"><span>默认模型 <b>{{refs.defaults.length}}</b></span><span>场景指定 <b>{{refs.scenarios.length}}</b></span><span>原生强度 <b>{{Number(refs.native)}}</b></span></div>
      <p v-if="refs.defaults.length">默认模型：{{refs.defaults.map(k=>original.presets[k].label).join('、')}}</p>
      <details v-if="refs.affected.length"><summary>查看涉及的场景和阶段（含继承，共 {{refs.affected.length}} 项）</summary>
        <div class="affected"><div v-for="row in affected" :key="row.presetId+':'+row.scene">
          {{original.presets[row.presetId].label}} / {{original.scenarios[row.scene].label}} · {{row.inherited?'继承':'指定'}} {{row.stages.join('、')}}
        </div></div>
      </details>
      <p>只替换本份草稿中的模型编号与引用。供应商ID、调用模型、场景名称、历史版本和其他项目文件不变。</p>
      <el-alert v-if="preview.error" :title="preview.error" type="error" :closable="false"/>
      <el-alert v-else-if="preview.doc" title="路由校验通过，确认后写入草稿。" type="success" :closable="false"/>
    </template>
    <template #footer><el-button @click="shown=false">取消</el-button><el-button type="primary" :disabled="store.busy || !preview.doc" @click="confirm">重命名并替换引用</el-button></template>
  </el-dialog>
</template>
<style scoped>
.rename,.counts{display:flex;align-items:center;gap:12px}.rename code{max-width:44%;overflow-wrap:anywhere;font-size:15px}.rename .el-input{flex:1}.counts{justify-content:space-between;flex-wrap:wrap;background:var(--df-soft);padding:14px;border-radius:10px}.counts b,summary{color:var(--df-accent)}summary{cursor:pointer}.affected{max-height:200px;overflow:auto;line-height:1.9;padding:8px 0;overflow-wrap:anywhere}p{font-size:13px;color:var(--df-muted);line-height:1.7;margin:12px 0;overflow-wrap:anywhere}
</style>
