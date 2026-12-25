<script setup>
import { computed, ref } from 'vue';
import { inspect, upsertPreset, removePreset, duplicatePreset, setActivePreset, setDefaultSelection, setScenarioSelection, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const query = ref(''); const newId = ref(''); const newLabel = ref(''); const compareId = ref('');
const report = computed(() => { try { return inspect(props.doc); } catch (e) { return { presets: [], scenarios: [], error: e.message }; } });
const entries = computed(() => Object.entries(props.doc.presets).filter(([id, p]) => !query.value.trim() || [id, p.label, p.description].some(v => String(v ?? '').toLowerCase().includes(query.value.trim().toLowerCase()))));
const modelOptions = computed(() => Object.entries(props.doc.models).map(([id, m]) => ({ id, label: m.label + ' (' + id + ')' + (m.enabled ? '' : ' · 未启用') })));
function patch(id, fields) { try { props.mutate(doc => upsertPreset(doc, id, fields)); } catch (e) { props.notify(e.message, 'error'); } }
function patchDefault(id, fields) { try { props.mutate(doc => setDefaultSelection(doc, id, { ...props.doc.presets[id].default, ...fields })); } catch (e) { props.notify(e.message, 'error'); } }
function patchTeam(id, fields) {
  const cur = props.doc.presets[id].default.team ?? {};
  const team = { ...cur, ...fields };
  if (!team.enabled) delete team.mode; delete team.max_members;
  patchDefault(id, { team: Object.keys(team).length ? team : undefined });
}
function patchOverride(id, scene, tier) {
  try { props.mutate(doc => setScenarioSelection(doc, id, scene, tier ? { tier } : {})); }
  catch (e) { props.notify(e.message, 'error'); }
}
function add() {
  try { assertId(newId.value, '方案 ID'); if (props.doc.presets[newId.value]) throw Error('方案 ID 已存在');
    props.mutate(doc => upsertPreset(doc, newId.value, { label: newLabel.value || newId.value, description: '', default: { tier: Object.keys(doc.models).find(k => doc.models[k].enabled) ?? Object.keys(doc.models)[0] }, scenarios: {} }));
    newId.value = ''; newLabel.value = ''; props.notify('方案已新增', 'ok');
  } catch (e) { props.notify(e.message, 'error'); }
}
function dup(id) { try { props.mutate(doc => duplicatePreset(doc, id, id + '_copy', props.doc.presets[id].label + ' 副本')); props.notify('已复制方案', 'ok'); } catch (e) { props.notify(e.message, 'error'); } }
function del(id) { try { props.mutate(doc => removePreset(doc, id)); props.notify('已删除方案 ' + id, 'ok'); } catch (e) { props.notify(e.message, 'error'); } }
function activate(id) { try { props.mutate(doc => setActivePreset(doc, id)); props.notify('活动方案已设为 ' + id, 'ok'); } catch (e) { props.notify(e.message, 'error'); } }
const compareRows = computed(() => {
  if (!compareId.value || !props.doc.presets[compareId.value]) return [];
  const target = props.doc.presets[compareId.value], active = props.doc.presets[props.doc.active_preset];
  return Object.keys(props.doc.scenarios).map(scene => ({ scene, active: active.scenarios?.[scene]?.tier ?? active.default.tier, target: target.scenarios?.[scene]?.tier ?? target.default.tier }));
});
</script>
<template>
  <div>
    <div v-if="report.error" class="status error">{{ report.error }}</div>
    <div class="toolbar"><input v-model="query" placeholder="搜索方案"><select v-model="compareId"><option value="">对比方案…</option><option v-for="p in report.presets" :key="p.id" :value="p.id">{{ p.label }}</option></select><span class="spacer"></span><span class="small">共 {{ entries.length }} / {{ Object.keys(doc.presets).length }} 项</span></div>
    <div v-if="compareId" class="panel"><div class="panel-head"><h2>对比：{{ doc.active_preset }} ↔ {{ compareId }}</h2><button @click="compareId = ''">关闭对比</button></div><div class="table-wrap"><table><thead><tr><th>场景</th><th>当前活动方案</th><th>对比方案</th><th>差异</th></tr></thead><tbody><tr v-for="r in compareRows" :key="r.scene"><td><code>{{ r.scene }}</code></td><td><code>{{ r.active }}</code></td><td><code>{{ r.target }}</code></td><td><span class="badge" :class="r.active === r.target ? '' : 'warn'">{{ r.active === r.target ? '相同' : '不同' }}</span></td></tr></tbody></table></div></div>
    <div class="cards">
      <div v-for="[id, p] in entries" :key="id" class="card">
        <div class="card-head"><strong>{{ p.label }} <code class="small">{{ id }}</code></strong><span class="badge" :class="doc.active_preset === id ? 'ok' : ''">{{ doc.active_preset === id ? '当前活动' : '可选' }}</span></div>
        <div class="field"><span>名称</span><input :value="p.label" @change="patch(id, { label: $event.target.value })"></div>
        <div class="field"><span>描述</span><input :value="p.description" @change="patch(id, { description: $event.target.value })"></div>
        <div class="field"><span>用途</span><input :value="p.use_case ?? ''" @change="patch(id, { use_case: $event.target.value || undefined })"></div>
        <div class="field"><span>默认模型</span><select :value="p.default.tier" @change="patchDefault(id, { tier: $event.target.value })"><option v-for="m in modelOptions" :key="m.id" :value="m.id">{{ m.label }}</option></select></div>
        <div class="field"><span>Team 启用</span><input type="checkbox" :checked="!!p.default.team?.enabled" @change="patchTeam(id, { enabled: $event.target.checked, mode: $event.target.checked ? 'subagent' : undefined })"></div>
        <div v-if="p.default.team?.enabled" class="field"><span>Team 模式</span><select :value="p.default.team.mode ?? 'subagent'" @change="patchTeam(id, { mode: $event.target.value, max_members: $event.target.value === 'team' ? 3 : undefined })"><option value="subagent">subagent（普通）</option><option value="team">team（实验，最大成员）</option></select></div>
        <div v-if="p.default.team?.mode === 'team'" class="field"><span>最大成员</span><input type="number" min="1" max="32" :value="p.default.team.max_members ?? 3" @change="patchTeam(id, { max_members: Number($event.target.value) })"></div>
        <div class="field"><span>独立工作区</span><input type="checkbox" :disabled="!p.default.team?.enabled" :checked="!!p.default.team?.worktree" @change="patchTeam(id, { worktree: $event.target.checked })"></div>
        <details><summary class="small" style="cursor:pointer">按场景覆盖（{{ Object.keys(p.scenarios ?? {}).length }}）</summary>
          <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>场景</th><th>模型覆盖</th></tr></thead><tbody><tr v-for="s in report.scenarios" :key="s.id"><td><code>{{ s.id }}</code></td><td><select :value="p.scenarios?.[s.id]?.tier ?? ''" @change="patchOverride(id, s.id, $event.target.value)"><option value="">继承默认</option><option v-for="m in modelOptions" :key="m.id" :value="m.id">{{ m.label }}</option></select></td></tr></tbody></table></div>
        </details>
        <div class="card-actions" style="margin-top:10px"><button :disabled="doc.active_preset === id" @click="activate(id)">设为活动</button><button @click="dup(id)">复制</button><button class="danger" @click="del(id)">删除</button></div>
      </div>
    </div>
    <div class="panel"><div class="panel-head"><h2>新增模型方案</h2></div><div class="panel-body">
      <div class="field"><span>方案 ID</span><input v-model="newId" placeholder="例如 my_preset"></div>
      <div class="field"><span>名称</span><input v-model="newLabel" placeholder="例如 我的方案"></div>
      <button class="primary" @click="add">新增到草稿</button>
    </div></div>
  </div>
</template>
