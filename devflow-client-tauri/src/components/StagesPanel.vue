<script setup>
import { computed } from 'vue';
import { STAGES, inspect, setStageScenario } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const report = computed(() => { try { return inspect(props.doc); } catch (e) { return { scenarios: [], error: e.message }; } });
function change(stage, event) {
  try { props.mutate(doc => setStageScenario(doc, stage, event.target.value)); }
  catch (e) { props.notify(e.message, 'error'); }
}
function effective(stage, scene) {
  const sel = report.value.scenarios.find(s => s.id === scene)?.selection;
  if (!sel) return '';
  const m = props.doc.models[sel.tier];
  return m ? sel.tier + ' → ' + m.executor + ' / ' + m.provider + ' / ' + m.model : '';
}
</script>
<template>
  <div>
    <div v-if="report.error" class="status error">{{ report.error }}</div>
    <div class="panel"><div class="panel-head"><h2>阶段与场景映射</h2><span class="note">按活动方案 {{ doc.active_preset }} 展示实际模型路由</span></div>
      <div class="table-wrap"><table><thead><tr><th>阶段</th><th>关联场景</th><th>生效模型路由</th></tr></thead><tbody>
        <tr v-for="stage in STAGES" :key="stage"><td><strong>{{ stage }}</strong></td><td><select :value="doc.stage_scenarios?.[stage] ?? ''" @change="change(stage, $event)"><option value="">不关联</option><option v-for="s in report.scenarios" :key="s.id" :value="s.id">{{ s.label }} ({{ s.id }})</option></select></td><td class="small"><code>{{ effective(stage, doc.stage_scenarios?.[stage]) || '—' }}</code></td></tr>
      </tbody></table></div>
    </div>
  </div>
</template>
