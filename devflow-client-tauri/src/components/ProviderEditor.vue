<script setup>
import { ref, computed } from 'vue';
import { ElMessage } from 'element-plus';
import { useResources } from '@/stores/resources';
import { toolLabels, independentCopy } from '@/lib/routing-resources.js';
const emit = defineEmits(['saved']);
const registry = useResources();
const shown = ref(false), form = ref({}), fixed = ref(false), creating = ref(false), error = ref('');
const required = ref([]);
const copying = ref(false);
const destinations = computed(() => registry.hosts.filter(h => h.id !== registry.host));
const title = computed(() => copying.value ? '复制到其他主机' : !creating.value ? '编辑供应商' : fixed.value ? '登记已有供应商' : '新增供应商');
function open(row, tool, seed) {
  copying.value = false; fixed.value = !!row; creating.value = !row?.registered;
  error.value = ''; required.value = [...new Set((row?.refs ?? []).map(m => m.executor))];
  form.value = {host:registry.host,id:row?.id ?? seed?.id ?? '',label:row?.label ?? seed?.label ?? '', description:row?.description ?? '', enabled:row?.enabled ?? true,
    executors:[...new Set([...(row?.executors ?? seed?.executors ?? []), ...required.value, ...(tool ? [tool] : [])])]};
  shown.value = true;
}
function copyTo(row) {
  copying.value = true; fixed.value = false; creating.value = true; error.value = '';
  required.value = []; form.value = independentCopy(row); shown.value = true;
}
defineExpose({open,copyTo});
async function submit() {
  if (registry.busy) return;
  const draft = {...form.value, label:form.value.label.trim(), description:form.value.description.trim()};
  if (!draft.host) {error.value='请选择目标主机';return;}
  if (!draft.id) {error.value='请填写供应商ID';return;}
  if (!/^[\p{L}\p{N}_. -]{1,128}$/u.test(draft.id) || draft.id !== draft.id.trim()) {error.value='供应商ID仅支持文字、数字、内部空格、点、短横线和下划线'; return;}
  if (!draft.label || !draft.executors.length) { error.value='请填写显示名称并至少选择一个执行工具'; return; }
  try {
    await registry.save(draft.id,draft,creating.value,copying.value);
    shown.value = false; emit('saved',draft); ElMessage.success(copying.value ? `已复制到 ${destinations.value.find(h=>h.id===draft.host)?.label}，未更改来源主机` : '供应商档案已保存，未修改模型分配');
  } catch(e) { error.value = e.message; }
}
</script>
<template>
  <el-dialog v-model="shown" :title="title" width="min(550px,94vw)" append-to-body top="6vh" :close-on-click-modal="false" :show-close="!registry.busy" :close-on-press-escape="!registry.busy">
    <el-form label-position="top" :disabled="registry.busy" @submit.prevent="submit">
      <template v-if="copying">
        <el-form-item label="目标主机" required><el-select v-model="form.host" aria-label="目标主机" placeholder="请选择" @change="form.id=''">
          <el-option v-for="h in destinations" :key="h.id" :label="h.label" :value="h.id"/>
        </el-select></el-form-item>
        <p style="margin:0 0 14px">复制后独立维护，供应商ID需重新填写。</p>
      </template>
      <p v-else style="margin:0 0 12px">主机：{{registry.hosts.find(h=>h.id===form.host)?.label}}</p>
      <el-form-item label="供应商ID" required><el-input v-model="form.id" maxlength="128" :disabled="fixed" placeholder="与自定义模型绑定一致，区分大小写"/></el-form-item>
      <el-form-item label="显示名称" required><el-input v-model="form.label" maxlength="96" placeholder="例如：通用推理"/></el-form-item>
      <el-form-item label="执行工具" required><el-checkbox-group v-model="form.executors">
        <el-checkbox v-for="(label,key) in toolLabels" :key="key" :value="key" :disabled="required.includes(key)">{{ label }}</el-checkbox>
      </el-checkbox-group><small v-if="required.length">取消工具前，请先改派引用它的模型并保存。</small></el-form-item>
      <el-form-item label="用途说明"><el-input v-model="form.description" maxlength="400" type="textarea" :rows="2" placeholder="可选；不要填写密钥、令牌或服务地址"/></el-form-item>
      <el-form-item label="在模型编辑中显示"><el-switch v-model="form.enabled" aria-label="在模型编辑中显示" /><span style="margin-left:10px">隐藏不影响已有模型。</span></el-form-item>
    </el-form>
    <el-alert v-if="error" :title="error" type="error" :closable="false"/>
    <template #footer><el-button :disabled="registry.busy" @click="shown=false">取消</el-button><el-button type="primary" :loading="registry.busy" @click="submit">{{copying?'确认复制':'保存档案'}}</el-button></template>
  </el-dialog>
</template>
