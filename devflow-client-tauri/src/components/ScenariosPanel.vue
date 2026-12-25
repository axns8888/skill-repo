<script setup>
import { computed, ref } from 'vue';
import { SCENARIO_CAPABILITIES, REQUIRED_SCENARIOS, upsertScenario, removeScenario, duplicateScenario, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const query = ref(''); const newId = ref(''); const newLabel = ref('');
const entries = computed(() => Object.entries(props.doc.scenarios).filter(([id, s]) => !query.value.trim() || [id, s.label, s.description].some(v => String(v ?? '').toLowerCase().includes(query.value.trim().toLowerCase()))));
function update(id, patch) { try { props.mutate(doc => upsertScenario(doc, id, patch)); } catch (e) { props.notify('场景 ' + id + '：' + e.message, 'error'); } }
function toggleCap(id, cap, checked) { const cur = props.doc.scenarios[id]?.required_capabilities ?? []; update(id, { required_capabilities: checked ? [...new Set([...cur, cap])] : cur.filter(x => x !== cap) }); }
function add() {
  try { assertId(newId.value, '场景 ID'); if (props.doc.scenarios[newId.value]) throw Error('场景 ID 已存在');
    props.mutate(doc => upsertScenario(doc, newId.value, { label: newLabel.value || newId.value, description: '' }));
    newId.value = ''; newLabel.value = ''; props.notify('场景已新增', 'ok');
  } catch (e) { props.notify(e.message, 'error'); }
}
function dup(id) { try { props.mutate(doc => duplicateScenario(doc, id, id + '_copy', props.doc.scenarios[id].label + ' 副本')); props.notify('已复制场景', 'ok'); } catch (e) { props.notify(e.message, 'error'); } }
function del(id) { try { props.mutate(doc => removeScenario(doc, id)); props.notify('已删除场景 ' + id, 'ok'); } catch (e) { props.notify(e.message, 'error'); } }
</script>
<template>
  <div>
    <div class="toolbar"><input v-model="query" placeholder="搜索场景 ID / 名称"><span class="spacer"></span><span class="small">共 {{ entries.length }} / {{ Object.keys(doc.scenarios).length }} 项</span></div>
    <div class="cards">
      <div v-for="[id, s] in entries" :key="id" class="card">
        <div class="card-head"><strong>{{ s.label }} <code class="small">{{ id }}</code></strong><span class="badge" :class="REQUIRED_SCENARIOS.includes(id) ? '' : 'ok'">{{ REQUIRED_SCENARIOS.includes(id) ? '必备' : '可扩展' }}</span></div>
        <div class="field"><span>名称</span><input :value="s.label" @change="update(id, { label: $event.target.value })"></div>
        <div class="field top"><span>使用边界</span><textarea :value="s.description" @change="update(id, { description: $event.target.value })"></textarea></div>
        <div class="field top"><span>能力要求</span><div class="checks"><label v-for="c in SCENARIO_CAPABILITIES" :key="c"><input type="checkbox" :checked="(s.required_capabilities ?? []).includes(c)" @change="toggleCap(id, c, $event.target.checked)">{{ c }}</label></div></div>
        <div v-if="id === 'browser_operation'" class="field"><span>浏览器模式</span><select :value="s.browser?.mode ?? 'direct'" @change="update(id, { browser: { mode: $event.target.value } })"><option value="direct">direct</option><option value="subagent">subagent</option><option value="workflow">workflow</option></select></div>
        <div class="card-actions"><button @click="dup(id)">复制</button><button class="danger" :disabled="REQUIRED_SCENARIOS.includes(id)" @click="del(id)">删除</button></div>
      </div>
    </div>
    <div class="panel"><div class="panel-head"><h2>新增场景</h2></div><div class="panel-body">
      <div class="field"><span>场景 ID</span><input v-model="newId" placeholder="例如 data_analysis"></div>
      <div class="field"><span>名称</span><input v-model="newLabel" placeholder="例如 数据分析"></div>
      <button class="primary" @click="add">新增到草稿</button>
    </div></div>
  </div>
</template>
