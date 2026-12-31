<script setup>
import { computed } from 'vue';
import { inspect, STAGES, setActivePreset, updateDsh, updateMeta } from '../lib/config-engine.js';
import { childPresetAudit, alignChildPreset } from '../lib/model-health.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const report = computed(() => { try { return inspect(props.doc); } catch (e) { return { error: e.message, presets: [], scenarios: [], models: [], ready: false }; } });
const childIssues = computed(() => childPresetAudit(props.doc));
const stageRows = computed(() => STAGES.map(stage => {
  const scene = props.doc.stage_scenarios?.[stage];
  const sel = scene ? report.value.scenarios.find(s => s.id === scene)?.selection : null;
  return { stage, scenario: scene || '', label: sel?.label || '', tier: sel?.tier || '' };
}));
function applyActive(event) {
  try { props.mutate(doc => setActivePreset(doc, event.target.value)); props.notify('活动方案已切换为 ' + event.target.value, 'ok'); }
  catch (e) { props.notify(e.message, 'error'); }
}
function alignChild() {
  try { props.mutate(doc => alignChildPreset(doc)); props.notify('子级方案已对齐到活动方案', 'ok'); }
  catch (e) { props.notify(e.message, 'error'); }
}
function setNote(index, value) {
  props.mutate(doc => { const notes = [...(doc.notes ?? [])]; if (value) notes[index] = value; else notes.splice(index, 1); return updateMeta(doc, { notes }); });
}
function addNote() { props.mutate(doc => updateMeta(doc, { notes: [...(doc.notes ?? []), '新说明'] })); }
function toggleDshScenario(id, checked) {
  props.mutate(doc => {
    const current = doc.dsh?.scenarios ?? [];
    const next = checked ? [...new Set([...current, id])] : current.filter(x => x !== id);
    return updateDsh(doc, { scenarios: next });
  });
}
</script>
<template>
  <div>
    <div class="stat-grid">
      <div class="stat"><strong>{{ Object.keys(doc.models).length }}</strong><span>模型配置</span></div>
      <div class="stat"><strong>{{ Object.keys(doc.scenarios).length }}</strong><span>使用场景</span></div>
      <div class="stat"><strong>{{ Object.keys(doc.presets).length }}</strong><span>模型方案</span></div>
      <div class="stat"><strong>{{ report.presets.filter(p => p.ready).length }}/{{ report.presets.length }}</strong><span>可用方案</span></div>
    </div>
    <div v-if="report.error" class="status error">{{ report.error }}</div>
    <div class="panel">
      <div class="panel-head"><h2>当前生效方案</h2><span class="note">切换只作用于后续新会话；保存后生效</span></div>
      <div class="panel-body">
        <div class="field"><span>活动方案</span><select :value="doc.active_preset" @change="applyActive"><option v-for="p in report.presets" :key="p.id" :value="p.id">{{ p.label }}（{{ p.id }}）{{ p.ready ? '' : ' · 不可用' }}</option></select></div>
        <div v-if="report.warnings?.length" class="status error">{{ report.warnings.join('；') }}</div>
        <div class="small">可用性说明：{{ report.availability }}</div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>阶段 → 场景 → 模型 实时预览</h2><span class="note">{{ doc.active_preset }}</span></div>
      <div class="table-wrap"><table><thead><tr><th>阶段</th><th>场景</th><th>模型档位</th><th>执行路由</th></tr></thead><tbody>
        <tr v-for="row in stageRows" :key="row.stage"><td><strong>{{ row.stage }}</strong></td><td>{{ row.label || row.scenario || '未关联' }}</td><td><code>{{ row.tier || '—' }}</code></td><td class="small">{{ row.tier ? (doc.models[row.tier]?.executor + ' / ' + doc.models[row.tier]?.provider + ' / ' + doc.models[row.tier]?.model) : '—' }}</td></tr>
      </tbody></table></div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>DSH 协同配置</h2><span class="note">仅影响纯 DSH 普通 subagent 会话</span></div>
      <div class="panel-body">
        <div class="field"><span>子级方案</span><select :value="doc.dsh?.child_preset ?? ''" @change="mutate(d => updateDsh(d, { child_preset: $event.target.value }))"><option v-for="p in report.presets" :key="p.id" :value="p.id">{{ p.label }}{{ p.ready ? '' : ' · 不可用' }}</option></select></div>
        <div v-if="childIssues.length" class="status error">子级方案与活动方案存在 {{ childIssues.length }} 处差异：{{ childIssues.map(i => i.message).join('；') }}</div>
        <div v-if="doc.dsh?.child_preset && doc.dsh.child_preset !== doc.active_preset" class="field"><button @click="alignChild">对齐到活动方案</button></div>
        <div class="field top"><span>子级场景</span><div class="checks"><label v-for="s in report.scenarios" :key="s.id"><input type="checkbox" :checked="(doc.dsh?.scenarios ?? []).includes(s.id)" @change="toggleDshScenario(s.id, $event.target.checked)">{{ s.id }}</label></div></div>
        <div class="field top"><span>原生强度模型</span><div class="checks"><label v-for="m in report.models.filter(m => ['codex','claude'].includes(m.executor))" :key="m.id"><input type="checkbox" :checked="(doc.dsh?.native_reasoning_models ?? []).includes(m.id)" @change="mutate(d => { const cur=d.dsh?.native_reasoning_models??[]; const next=$event.target.checked?[...new Set([...cur,m.id])]:cur.filter(x=>x!==m.id); return updateDsh(d,{ native_reasoning_models: next }); })">{{ m.id }}</label></div></div>
      </div>
    </div>
    <div class="panel">
      <div class="panel-head"><h2>配置说明</h2><button @click="addNote">新增说明</button></div>
      <div class="panel-body">
        <div class="field top"><span>描述</span><textarea :value="doc.description ?? ''" @change="mutate(d => updateMeta(d, { description: $event.target.value }))"></textarea></div>
        <div v-for="(note, i) in (doc.notes ?? [])" :key="i" class="field"><span>说明 {{ i + 1 }}</span><div style="display:flex;gap:8px"><input :value="note" @change="setNote(i, $event.target.value)"><button class="danger" @click="setNote(i, '')">删除</button></div></div>
      </div>
    </div>
  </div>
</template>
