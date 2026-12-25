<script setup>
import { computed, ref } from 'vue';
import { SCENARIO_CAPABILITIES, REQUIRED_SCENARIOS, upsertScenario, removeScenario, setDefaultSelection, setScenarioSelection, assertId } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, projectState: Object, mutate: Function, notify: Function });
const query = ref(''); const form = ref({ id: '', label: '', description: '' }); const selectedTemplate = ref('database_migration');
const readOnly = computed(() => !props.projectState?.projectSettings?.model_association);
const preset = computed(() => props.doc.presets[props.doc.active_preset]);
const modelOptions = computed(() => Object.entries(props.doc.models).map(([id, m]) => ({ id, label: m.label + ' (' + id + ')' + (m.enabled ? '' : ' · 未启用') })));
const reasoningOptions = m => (Array.isArray(m?.supported_reasoning) && m.supported_reasoning.length ? m.supported_reasoning : (m?.reasoning ? [m.reasoning] : [])).map(level => ({ level, label: level + (m?.reasoning === level ? '（模型默认）' : '') }));
const defaultReasoningOptions = computed(() => reasoningOptions(props.doc.models[preset.value?.default?.tier]));
const rows = computed(() => Object.entries(props.doc.scenarios).filter(([id, s]) => !query.value.trim() || [id, s.label, s.description].some(v => String(v ?? '').toLowerCase().includes(query.value.trim().toLowerCase()))).map(([id, s]) => { const tier = preset.value?.scenarios?.[id]?.tier ?? preset.value?.default?.tier ?? ''; const model = props.doc.models[tier]; return { id, ...s, assigned: tier, reasoning: preset.value?.scenarios?.[id]?.reasoning ?? '', reasoningOptions: reasoningOptions(model) }; }));
function update(id, patch) { try { props.mutate(d => upsertScenario(d, id, patch)); } catch (e) { props.notify('场景 ' + id + '：' + e.message, 'error'); } }
function assign(id, tier) { try { props.mutate(d => setScenarioSelection(d, d.active_preset, id, tier && tier !== preset.value.default.tier ? { tier } : {})); } catch (e) { props.notify(e.message, 'error'); } }
function assignReasoning(id, reasoning) { try { props.mutate(d => { const current = d.presets[d.active_preset].scenarios?.[id] ?? {}; setScenarioSelection(d, d.active_preset, id, reasoning ? { ...current, reasoning } : { tier: current.tier }); }); } catch (e) { props.notify(e.message, 'error'); } }
function setDefaultReasoning(d, reasoning) { const next = { ...d.presets[d.active_preset].default }; if (reasoning) next.reasoning = reasoning; else delete next.reasoning; setDefaultSelection(d, d.active_preset, next); }
function add() {
  try { assertId(form.value.id, '场景 ID'); if (props.doc.scenarios[form.value.id]) throw Error('场景 ID 已存在');
    props.mutate(d => upsertScenario(d, form.value.id, { label: form.value.label, description: form.value.description }));
    form.value = { id: '', label: '', description: '' }; props.notify('场景已添加', 'success');
  } catch (e) { props.notify(e.message, 'error'); }
}
const templates = {
  database_migration: ['数据库迁移', '结构或数据迁移方案、回滚设计及验证；执行前遵循项目审批要求。', 'codex_main'],
  security_review: ['安全复核', '认证、权限、输入边界与敏感信息处理复核。', 'codex_main'],
  frontend_implementation: ['前端实现', '页面、组件、交互及状态集成。', 'codex_main'],
  api_integration: ['接口联调', '前后端契约、错误处理与外部接口联调。', 'codex_main'],
  deployment: ['部署准备', '构建产物、环境配置、发布及回滚检查；不自动授予发布权限。', 'codex_main'],
  browser_operation: ['浏览器操作', '网页导航、页面字段读取及表单操作；截图按任务需要与权限决定。', null, ['reasoning'], { mode: 'direct' }]
};
function addTemplate() {
  try { const id = selectedTemplate.value; if (props.doc.scenarios[id]) throw Error('项目已包含此场景');
    const [label, description, tier, required_capabilities, browser] = templates[id];
    props.mutate(d => { d.scenarios[id] = { label, description, ...(required_capabilities ? { required_capabilities } : {}), ...(browser ? { browser } : {}) }; if (tier && d.models[tier]?.enabled) (d.presets[d.active_preset].scenarios ??= {})[id] = { tier }; return d; });
    props.notify('常见项目场景已加入', 'success');
  } catch (e) { props.notify(e.message, 'error'); }
}
</script>
<template>
  <el-card class="tk-card" shadow="never">
    <template #header><div class="tk-card-title"><span>场景&模型</span><span>模型分配直接生效于草稿，保存后用于新会话</span></div></template>
    <el-alert v-if="readOnly" type="warning" show-icon :closable="false" title="当前使用会话模型，场景分配仅供查看。要编辑并使用场景分配，请在“开发配置”中选择“按项目方案选择模型”。" style="margin-bottom:14px" />
    <div class="tk-field"><span>默认任务模型</span><div><el-select :model-value="preset?.default?.tier ?? ''" :disabled="readOnly" style="width:340px" @change="v => mutate(d => setDefaultSelection(d, d.active_preset, { ...d.presets[d.active_preset].default, tier: v }))"><el-option v-for="m in modelOptions" :key="m.id" :label="m.label" :value="m.id" /></el-select><el-select :model-value="preset?.default?.reasoning ?? ''" :disabled="readOnly" placeholder="继承模型默认推理深度" style="width:240px;margin-left:10px" @change="v => mutate(d => setDefaultReasoning(d, v))"><el-option label="继承模型默认" value="" /><el-option v-for="r in defaultReasoningOptions" :key="r.level" :label="r.label" :value="r.level" /></el-select><p class="tk-note route-id"><code>{{ preset?.default?.tier }} · {{ doc.models[preset?.default?.tier]?.executor }} / {{ doc.models[preset?.default?.tier]?.provider }} / {{ doc.models[preset?.default?.tier]?.model }} · 推理深度 {{ preset?.default?.reasoning ?? doc.models[preset?.default?.tier]?.reasoning ?? '原生' }}</code></p></div></div>
    <div class="tk-toolbar"><el-input v-model="query" placeholder="按场景名称或 ID 搜索" clearable style="width:300px" /><span class="tk-note">共 {{ rows.length }} / {{ Object.keys(doc.scenarios).length }} 项</span></div>
    <el-table class="tk-data-table" :data="rows" border size="small" row-key="id">
      <el-table-column type="expand" width="44">
        <template #default="{ row }">
          <div class="tk-detail-grid" style="padding:14px 18px">
            <div class="tk-field wide"><span>使用边界</span><el-input type="textarea" :rows="2" :model-value="row.description" @change="update(row.id, { description: $event })" /></div>
            <div class="tk-field"><span>能力要求</span><el-checkbox-group :model-value="row.required_capabilities ?? []" @change="update(row.id, { required_capabilities: $event })"><el-checkbox v-for="c in SCENARIO_CAPABILITIES" :key="c" :value="c" size="small">{{ c }}</el-checkbox></el-checkbox-group></div>
            <div class="tk-field" v-if="row.id === 'browser_operation'"><span>浏览器模式</span><el-select :model-value="row.browser?.mode ?? 'direct'" @change="update(row.id, { browser: { mode: $event } })"><el-option label="direct" value="direct" /><el-option label="subagent" value="subagent" /><el-option label="workflow" value="workflow" /></el-select></div>
            <div class="tk-field wide"><span>操作</span><div><el-button size="small" type="danger" plain :disabled="REQUIRED_SCENARIOS.includes(row.id)" @click="mutate(d => removeScenario(d, row.id))">删除场景</el-button></div></div>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="场景名称" width="210"><template #default="{ row }">{{ row.label }}</template></el-table-column>
      <el-table-column label="场景 ID" width="190"><template #default="{ row }"><code>{{ row.id }}</code></template></el-table-column>
      <el-table-column label="分配模型" width="260"><template #default="{ row }"><el-select size="small" :model-value="row.assigned" :disabled="readOnly" style="width:100%" @change="v => assign(row.id, v)"><el-option label="继承默认" :value="preset?.default?.tier" /><el-option v-for="m in modelOptions" :key="m.id" :label="m.label" :value="m.id" /></el-select></template></el-table-column>
      <el-table-column label="推理深度" width="180"><template #default="{ row }"><el-select size="small" :model-value="row.reasoning" :disabled="readOnly" style="width:100%" @change="v => assignReasoning(row.id, v)"><el-option label="继承默认" value="" /><el-option v-for="r in row.reasoningOptions" :key="r.level" :label="r.label" :value="r.level" /></el-select></template></el-table-column>
      <el-table-column label="使用边界" min-width="260"><template #default="{ row }"><span class="tk-note">{{ row.description }}</span></template></el-table-column>
    </el-table>
    <div class="tk-add" style="border-top:0">
      <el-input v-model="form.id" placeholder="场景 ID，例如 database_migration" style="width:220px" />
      <el-input v-model="form.label" placeholder="场景名称" style="width:180px" />
      <el-input v-model="form.description" placeholder="何时使用这个场景" style="width:280px" />
      <el-button type="primary" @click="add">添加项目场景</el-button>
    </div>
    <div class="tk-add">
      <span>常见项目场景</span>
      <el-select v-model="selectedTemplate" style="width:290px"><el-option v-for="(v, k) in templates" :key="k" :label="v[0] + '（' + k + '）'" :value="k" /></el-select>
      <el-button @click="addTemplate">加入当前项目</el-button>
    </div>
  </el-card>
</template>
