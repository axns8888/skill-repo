<script setup>
import { computed, ref } from 'vue';
import { EXECUTORS, MODEL_CAPABILITIES, upsertModel, removeModel, duplicateModel, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const query = ref(''); const filter = ref('all'); const newId = ref(''); const newLabel = ref('');
const entries = computed(() => Object.entries(props.doc.models).filter(([id, m]) => {
  if (filter.value === 'enabled' && !m.enabled) return false;
  if (filter.value === 'disabled' && m.enabled) return false;
  if (filter.value !== 'all' && m.executor !== filter.value) return false;
  const q = query.value.trim().toLowerCase();
  return !q || [id, m.label, m.provider, m.model, m.executor].some(v => String(v ?? '').toLowerCase().includes(q));
}));
function update(id, patch) {
  try { props.mutate(doc => upsertModel(doc, id, patch)); }
  catch (e) { props.notify('模型 ' + id + '：' + e.message, 'error'); }
}
function toggleStrength(id, strength, checked) {
  const cur = props.doc.models[id]?.strengths ?? [];
  const next = checked ? [...new Set([...cur, strength])] : cur.filter(s => s !== strength);
  update(id, { strengths: next });
}
function toggleReasoning(id, level, checked) {
  const cur = props.doc.models[id]?.supported_reasoning ?? [];
  const next = checked ? [...new Set([...cur, level])] : cur.filter(s => s !== level);
  update(id, { supported_reasoning: next });
}
function add() {
  try { assertId(newId.value, '模型 ID'); if (props.doc.models[newId.value]) throw Error('模型 ID 已存在');
    props.mutate(doc => upsertModel(doc, newId.value, { label: newLabel.value || newId.value, enabled: false, executor: 'dsh', provider: '', model: '' }));
    newId.value = ''; newLabel.value = ''; props.notify('模型已新增，填写渠道与模型 ID 后再启用', 'ok');
  } catch (e) { props.notify(e.message, 'error'); }
}
function dup(id) {
  const to = id + '_copy';
  try { props.mutate(doc => duplicateModel(doc, id, to, props.doc.models[id].label + ' 副本')); props.notify('已复制为 ' + to, 'ok'); }
  catch (e) { props.notify(e.message, 'error'); }
}
function del(id) {
  try { props.mutate(doc => removeModel(doc, id)); props.notify('已删除模型 ' + id, 'ok'); }
  catch (e) { props.notify(e.message, 'error'); }
}
</script>
<template>
  <div>
    <div class="toolbar"><input v-model="query" placeholder="搜索 ID / 名称 / 模型 / 渠道"><select v-model="filter"><option value="all">全部模型</option><option value="enabled">仅已启用</option><option value="disabled">仅未启用</option><option v-for="e in EXECUTORS" :key="e" :value="e">执行器 {{ e }}</option></select><span class="spacer"></span><span class="small">共 {{ entries.length }} / {{ Object.keys(doc.models).length }} 项</span></div>
    <div class="cards">
      <div v-for="[id, m] in entries" :key="id" class="card">
        <div class="card-head"><strong>{{ m.label }} <code class="small">{{ id }}</code></strong><span class="badge" :class="m.enabled ? 'ok' : 'warn'">{{ m.enabled ? '已启用' : '未启用' }}</span></div>
        <div class="field"><span>启用</span><input type="checkbox" :checked="m.enabled" @change="update(id, { enabled: $event.target.checked })"></div>
        <div class="field"><span>显示名称</span><input :value="m.label" @change="update(id, { label: $event.target.value })"></div>
        <div class="field"><span>执行器</span><select :value="m.executor" @change="update(id, { executor: $event.target.value })"><option v-for="e in EXECUTORS" :key="e" :value="e">{{ e }}</option></select></div>
        <div class="field"><span>渠道</span><input :value="m.provider ?? ''" @change="update(id, { provider: $event.target.value })"></div>
        <div class="field"><span>模型 ID</span><input :value="m.model ?? ''" @change="update(id, { model: $event.target.value })"></div>
        <div class="field"><span>默认强度</span><input :value="m.reasoning ?? ''" @change="update(id, { reasoning: $event.target.value || undefined })"></div>
        <div class="field"><span>可选强度</span><div class="checks"><label v-for="lv in ['low','medium','high']" :key="lv"><input type="checkbox" :checked="(m.supported_reasoning ?? []).includes(lv)" @change="toggleReasoning(id, lv, $event.target.checked)">{{ lv }}</label></div></div>
        <div class="field"><span>图像输入</span><input type="checkbox" :checked="!!m.supports_vision" @change="update(id, { supports_vision: $event.target.checked })"></div>
        <div class="field top"><span>擅长能力</span><div class="checks"><label v-for="c in MODEL_CAPABILITIES" :key="c"><input type="checkbox" :checked="(m.strengths ?? []).includes(c)" @change="toggleStrength(id, c, $event.target.checked)">{{ c }}</label></div></div>
        <div class="field top"><span>分工说明</span><textarea :value="m.strengths_description ?? ''" @change="update(id, { strengths_description: $event.target.value || undefined })"></textarea></div>
        <div class="field top"><span>描述</span><textarea :value="m.description ?? ''" @change="update(id, { description: $event.target.value || undefined })"></textarea></div>
        <div class="card-actions"><button @click="dup(id)">复制</button><button class="danger" @click="del(id)">删除</button></div>
      </div>
    </div>
    <div class="panel"><div class="panel-head"><h2>新增模型</h2><span class="note">启用前需填写实际渠道与模型 ID</span></div><div class="panel-body">
      <div class="field"><span>模型 ID</span><input v-model="newId" placeholder="例如 my_model"></div>
      <div class="field"><span>显示名称</span><input v-model="newLabel" placeholder="例如 自定义模型"></div>
      <button class="primary" @click="add">新增到草稿</button>
    </div></div>
  </div>
</template>
