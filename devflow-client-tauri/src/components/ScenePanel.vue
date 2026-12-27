<script setup>
import { useDisplayOrder, vSortView } from '@/lib/use-display-order.js';
import OrderGrip from '@/components/OrderGrip.vue';
import { computed, ref } from 'vue';
import { ElMessageBox } from 'element-plus';
import { sceneModelOptions } from '../lib/routing-resources.js';
import { changeScenarioModel, SCENARIO_CAPABILITIES, REQUIRED_SCENARIOS, upsertScenario, removeScenario, setDefaultSelection, setScenarioSelection, assertId, scenarioSelection } from '../lib/config-engine.js';
const props = defineProps({ doc: Object, projectState: Object, mutate: Function, notify: Function });

const query = ref('');
const filter = ref('all');
const dialog = ref('');
const form = ref({});
const selectedTemplate = ref('database_migration');
const capabilities = { coding: '编码', reasoning: '推理', vision: '视觉', search: '搜索', writing: '写作', review: '复核' };
const readOnly = computed(() => !props.projectState?.projectSettings?.model_association);
const preset = computed(() => props.doc.presets[props.doc.active_preset]);
const {rows:modelOptions} = useDisplayOrder('models', () => sceneModelOptions(props.doc.models));
const reasoningOptions = m => (Array.isArray(m?.supported_reasoning) && m.supported_reasoning.length ? m.supported_reasoning : (m?.reasoning ? [m.reasoning] : [])).map(level => ({ level, label: level + (m?.reasoning === level ? '（模型默认）' : '') }));
const defaultReasoningOptions = computed(() => reasoningOptions(props.doc.models[preset.value?.default?.tier]));

const defaultModel = computed(() => props.doc.models[preset.value?.default?.tier]);
const {rows:scenes,move:moveScene,changed:sorted,reset:resetOrder} = useDisplayOrder('scenes', () => Object.entries(props.doc.scenarios).map(([id, scene]) => {
  const own = preset.value.scenarios?.[id] ?? {};
  const tier = own.tier ?? preset.value.default.tier;
  const model = props.doc.models[tier];
  let depth;
  try {
    const base = { ...own };
    delete base.reasoning;
    const inherited = { ...preset.value, scenarios: { [id]: base } };
    depth = scenarioSelection(props.doc, inherited, id).reasoning ?? model?.reasoning ?? '原生';
  }
  catch { depth = '请检查推理深度'; }
  return { ...scene, id, own, model, depth, options: reasoningOptions(model) };
}));
const rows = computed(() => {
  const term = query.value.trim().toLowerCase();
  return scenes.value.filter(row => {
    if (filter.value !== 'all' && filter.value !== (row.own.tier ? 'custom' : 'default')) return false;
    return [row.id, row.label, row.description, row.model?.label, row.own.tier ?? preset.value.default.tier]
      .some(text => text?.toLowerCase().includes(term));
  });
});
const customIds = computed(() => scenes.value.filter(row => row.own.tier).map(row => row.id));
async function assignMany(ids, tier, bulk = false) {
  if (readOnly.value || !ids.length || !props.doc.models[tier || preset.value.default.tier]?.enabled) return;
  const original = props.doc;
  try {
    const result = changeScenarioModel(original, original.active_preset, ids, tier);
    if (bulk || result.cleared.length) {
      const text = bulk ? `当前方案中 ${ids.length} 个指定模型的场景将跟随默认任务模型「${defaultModel.value.label}」。范围包含被筛选隐藏的场景，其他方案不变。` : '切换模型将影响当前场景。';
      const note = result.cleared.length ? `以下场景的强度与目标模型不兼容，将改为继承：${result.cleared.map(id => original.scenarios[id].label).join('、')}。` : '保留独立推理强度和团队设置。';
      await ElMessageBox.confirm(text + note, bulk ? '全部跟随默认任务模型？' : '更新场景模型？', {confirmButtonText:'应用到草稿',cancelButtonText:'取消',type:'warning'});
    }
    if (props.doc !== original || readOnly.value) throw Error('配置已变化，请重新确认。');
    props.mutate(() => result.doc);
    if (bulk) { filter.value = 'all'; query.value = ''; props.notify(`已将 ${ids.length} 个场景改为跟随默认，保存模型草稿后生效。`, 'success'); }
  } catch (err) { if (err !== 'cancel' && err !== 'close') props.notify(err.message || String(err), 'error'); }
}
function assignReasoning(id, reasoning) {
  props.mutate(d => {
    const next = { ...d.presets[d.active_preset].scenarios?.[id] };
    if (reasoning) next.reasoning = reasoning; else delete next.reasoning;
    return setScenarioSelection(d, d.active_preset, id, next);
  });
}
function changeDefault(tier, reasoning) {
  if (readOnly.value || !props.doc.models[tier]?.enabled) return;
  props.mutate(d => {
    const next = { ...d.presets[d.active_preset].default, tier };
    const levels = d.models[tier]?.supported_reasoning;
    if (reasoning && (!levels || levels.includes(reasoning))) next.reasoning = reasoning;
    else delete next.reasoning;
    return setDefaultSelection(d, d.active_preset, next);
  });
}
const templates = {
  database_migration: ['数据库迁移', '结构或数据迁移方案、回滚设计及验证；执行前遵循项目审批要求。'],
  security_review: ['安全复核', '认证、权限、输入边界与敏感信息处理复核。'],
  frontend_implementation: ['前端实现', '页面、组件、交互及状态集成。'],
  api_integration: ['接口联调', '前后端契约、错误处理与外部接口联调。'],
  deployment: ['部署准备', '构建产物、环境配置、发布及回滚检查；不自动授予发布权限。'],
  browser_operation: ['浏览器操作', '网页导航、页面字段读取及表单操作；截图按任务需要与权限决定。', ['reasoning'], { mode: 'direct' }]
};

const titles = { edit: '场景设置', custom: '添加项目场景', template: '从模板添加' };
const error = ref('');
function open(mode, row) {
  form.value = { id: row?.id ?? '', label: row?.label ?? '', description: row?.description ?? '',
    required_capabilities: [...(row?.required_capabilities ?? [])], mode: row?.browser?.mode ?? 'direct', workflow: row?.browser?.workflow ?? '' };
  selectedTemplate.value = Object.keys(templates).find(id => !props.doc.scenarios[id]) ?? 'database_migration';
  error.value = '';
  dialog.value = mode;
}
function submit() {
  try {
    const fromTemplate = dialog.value === 'template';
    const editing = dialog.value === 'edit';
    const id = fromTemplate ? selectedTemplate.value : form.value.id;
    assertId(id, '场景标识');
    if (!editing && props.doc.scenarios[id]) throw Error('项目已包含此场景');
    if (editing && !props.doc.scenarios[id]) throw Error('场景已移除，请关闭后重新选择');
    const { label, description, required_capabilities, mode, workflow } = form.value;
    let patch = { label, description };
    if (fromTemplate) {
      const [name, text, required, browser] = templates[id];
      patch = { label: name, description: text };
      if (required) patch.required_capabilities = required;
      if (browser) patch.browser = browser;
    } else if (editing) {
      patch.required_capabilities = required_capabilities;
      if (id === 'browser_operation') patch.browser = mode === 'workflow' ? { mode, workflow } : { mode };
    }
    const next = upsertScenario(props.doc, id, patch);
    props.mutate(() => next);
    if (!editing) { query.value = ''; filter.value = 'all'; }
    dialog.value = '';
    props.notify(editing ? '场景已更新到草稿' : '场景已添加到草稿', 'success');
  } catch (e) { error.value = e.message; }
}
function remove() {
  try {
    const next = removeScenario(props.doc, form.value.id);
    props.mutate(() => next);
    dialog.value = '';
  } catch (e) { error.value = e.message; }
}
</script>
<template>
  <div class="df-page scene-page">
    <header class="df-heading">
      <div><h1>场景与模型</h1><p>新场景跟随默认任务模型。单独指定模型的场景不受默认模型变化影响。</p></div>
      <div class="df-actions">
        <el-button type="primary" plain icon="RefreshLeft" :disabled="readOnly || !customIds.length || !defaultModel?.enabled" @click="assignMany(customIds, null, true)">一键跟随默认模型</el-button>
        <el-button @click="open('template')">从模板添加</el-button>
        <el-button type="primary" icon="Plus" @click="open('custom')">添加场景</el-button>
      </div>
    </header>
    <el-alert v-if="readOnly" type="warning" show-icon :closable="false" title="当前跟随会话模型，分配只读。">
      <router-link to="/project">前往开发配置，选择“按项目方案”并保存 →</router-link>
    </el-alert>
    <el-alert v-else-if="!defaultModel?.enabled" type="warning" show-icon :closable="false" :title="modelOptions.length ? `默认任务模型「${defaultModel?.label || preset.default.tier}」已停用，请重新选择。` : '暂无可用模型，请先在模型配置中启用模型。'"/>
    <section class="df-panel defaults">
      <div><span class="df-kicker">当前方案</span><h2>{{ preset.label }}</h2></div>
      <div><div class="caption">默认任务模型</div>
        <el-select class="default-picker" popper-class="scene-model-list" aria-label="默认任务模型" filterable
          :model-value="defaultModel?.enabled ? preset.default.tier : undefined" :disabled="readOnly || !modelOptions.length"
          :placeholder="modelOptions.length ? '请选择已启用的模型' : '暂无启用模型'" @change="changeDefault($event, preset.default.reasoning)">
          <el-option v-for="m in modelOptions" :key="m.id" :label="m.label" :value="m.id" />
        </el-select>
      </div>
      <div><div class="caption">默认推理深度</div>
        <el-select :empty-values="[null, undefined]" aria-label="默认推理深度" :model-value="preset.default.reasoning ?? ''" :disabled="readOnly || !defaultModel?.enabled" @change="changeDefault(preset.default.tier, $event)">
          <el-option :label="'模型默认 · ' + (defaultModel?.reasoning ?? '原生')" value="" />
          <el-option v-for="r in defaultReasoningOptions" :key="r.level" :label="r.label" :value="r.level" />
        </el-select>
      </div>
      <div class="inherit-count"><strong>{{ scenes.length - customIds.length }}</strong> 个跟随默认 · {{ customIds.length }} 个指定模型</div>
    </section>
    <section class="df-panel">
      <div class="tools">
        <h2>场景映射 <span>{{ rows.length }} / {{ scenes.length }}</span></h2>
        <el-button v-if="sorted" text icon="RefreshLeft" @click="resetOrder">恢复排序</el-button>
        <el-radio-group v-model="filter" aria-label="按模型分配筛选">
          <el-radio-button value="all">全部</el-radio-button><el-radio-button value="default">继承模型</el-radio-button><el-radio-button value="custom">指定模型</el-radio-button>
        </el-radio-group>
        <el-input v-model="query" prefix-icon="Search" placeholder="搜索场景、标识或模型" clearable aria-label="搜索场景或模型" />
      </div>
      <div class="mapping headings"><span>场景 / 标识</span><span>分配模型</span><span>推理深度</span><span>详情</span></div>
      <div v-sort-view="moveScene">
      <div v-for="row in rows" :key="row.id" :data-order-id="row.id" class="mapping">
        <div class="order-name"><OrderGrip :label="row.label"/><div :title="row.description"><strong>{{ row.label }}</strong><div class="identifier">{{ row.id }}</div></div></div>
        <el-select :empty-values="[null, undefined]" :aria-label="row.label + '分配模型'" filterable popper-class="scene-model-list"
          :disabled="readOnly || !modelOptions.length" :model-value="row.model?.enabled ? (row.own.tier ?? '') : undefined"
          :placeholder="row.own.tier ? '原模型已停用，请改选' : '请先设置默认模型'" @change="assignMany([row.id], $event)">
          <el-option v-if="defaultModel?.enabled" :label="'跟随默认 · ' + defaultModel?.label" value="" />
          <el-option v-for="m in modelOptions" :key="m.id" :label="m.label" :value="m.id" />
        </el-select>
        <el-select :empty-values="[null, undefined]" :aria-label="row.label + '推理深度'" :disabled="readOnly || !row.model?.enabled" :model-value="row.own.reasoning ?? ''" @change="assignReasoning(row.id, $event)">
          <el-option :label="'继承 · ' + row.depth" value="" />
          <el-option v-for="r in row.options" :key="r.level" :label="r.label" :value="r.level" />
        </el-select>
        <el-button link type="primary" :aria-label="row.label + '设置'" @click="open('edit', row)">设置</el-button>
      </div>
      </div>
      <el-empty v-if="!rows.length" description="没有匹配的场景" :image-size="70"><el-button @click="query = ''; filter = 'all'">清空筛选</el-button></el-empty>
    </section>
    <el-dialog append-to-body :model-value="!!dialog" :title="titles[dialog]" width="550px" :close-on-click-modal="false" @close="dialog = ''">
      <el-form label-position="top" @submit.prevent="submit">
        <template v-if="dialog === 'template'">
          <el-form-item label="常见项目场景">
            <el-select v-model="selectedTemplate">
              <el-option v-for="(v, k) in templates" :key="k" :label="v[0] + (doc.scenarios[k] ? '（已添加）' : '')" :value="k" :disabled="!!doc.scenarios[k]" />
            </el-select>
          </el-form-item>
          <div class="identifier">{{ selectedTemplate }}</div><p>{{ templates[selectedTemplate][1] }}</p>
        </template>
        <template v-else>
          <el-form-item label="场景标识"><el-input v-model.trim="form.id" :disabled="dialog === 'edit'" placeholder="以小写字母开头，例如 database_migration" maxlength="64" /></el-form-item>
          <el-form-item label="场景名称"><el-input v-model="form.label" maxlength="128" /></el-form-item>
          <el-form-item label="使用边界"><el-input v-model="form.description" type="textarea" :rows="3" placeholder="用一行文字说明何时使用这个场景" /></el-form-item>
          <template v-if="dialog === 'edit'">
            <el-form-item label="能力要求">
              <el-checkbox-group v-model="form.required_capabilities"><el-checkbox v-for="c in SCENARIO_CAPABILITIES" :key="c" :value="c">{{ capabilities[c] }}</el-checkbox></el-checkbox-group>
            </el-form-item>
            <template v-if="form.id === 'browser_operation'">
              <el-form-item label="浏览器模式"><el-select v-model="form.mode">
                <el-option label="当前会话执行" value="direct" /><el-option label="子智能体执行" value="subagent" /><el-option label="固定工作流" value="workflow" />
              </el-select></el-form-item>
              <el-form-item v-if="form.mode === 'workflow'" label="工作流名称"><el-input v-model.trim="form.workflow" maxlength="128" /></el-form-item>
            </template>
          </template>
        </template>
        <el-alert v-if="error" :title="error" type="error" :closable="false" />
      </el-form>
      <template #footer>
        <div class="df-actions footer-actions">
          <el-popconfirm v-if="dialog === 'edit'" width="310" title="删除场景会一并移除所有方案的相关分配和阶段关联。确认删除？" confirm-button-text="删除" cancel-button-text="取消" confirm-button-type="danger" @confirm="remove">
            <template #reference><el-button type="danger" plain :disabled="REQUIRED_SCENARIOS.includes(form.id)">删除场景</el-button></template>
          </el-popconfirm>
          <el-button style="margin-left:auto" @click="dialog = ''">取消</el-button>
          <el-button type="primary" :disabled="dialog === 'template' && !!doc.scenarios[selectedTemplate]" @click="submit">{{ dialog === 'edit' ? '应用到草稿' : '添加到项目' }}</el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.scene-page { container-type: inline-size; color: var(--df-ink); overflow-wrap: anywhere; }
h2 { font-size: 16px; margin: 0; }
.defaults, .mapping { display: grid; align-items: center; gap: 16px; }
.defaults { grid-template-columns: minmax(158px,1fr) minmax(0,3fr) minmax(162px,1fr); padding: 20px; row-gap: 10px; }
.defaults > *, .mapping > * { min-width: 0; }
.caption, .identifier, .headings, h2 span { font-size: 13px; font-weight: 400; color: var(--df-muted); }
.caption { margin-bottom: 6px; }
.identifier, .defaults h2 { margin-top: 4px; }
.inherit-count {font-size:13px;color:var(--df-muted)} .inherit-count strong{color:var(--df-accent)}
.defaults > :nth-child(2), .defaults > :nth-child(3) { grid-row: span 2; }
.default-picker :deep(.el-select__placeholder) { position:static; transform:none; white-space:normal; }
.default-picker :deep(.el-select__placeholder span) { white-space:normal; overflow-wrap:anywhere; }
.default-picker :deep(.el-select__input-wrapper) { position:absolute; }
:global(.scene-model-list .el-select-dropdown__item) { height:auto; min-height:36px; padding-block:8px; white-space:normal; overflow-wrap:anywhere; line-height:20px; }
@container (max-width: 840px) {
.defaults { grid-template-columns:minmax(0,1fr) minmax(156px, .5fr); }
.defaults > :nth-child(2), .defaults > :nth-child(3) { grid-row:2; }
.inherit-count { grid-column:2;grid-row:1; }
}
.tools { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 16px 20px; }
.tools h2 { margin-right: auto; }
h2 span { margin-left: 6px; font-variant-numeric: tabular-nums; }
.tools .el-input { width: clamp(210px, 26cqw, 320px); }
.mapping { grid-template-columns: 1.1fr 1.45fr .95fr 48px; padding: 11px 20px; border-top: 1px solid var(--df-line); }
.mapping:hover,.mapping:focus-within{background:color-mix(in srgb,var(--df-tint) 45%,transparent)}
.headings,.headings:hover{background:var(--df-soft);font-weight:600}.mapping .identifier{font:12px/1.5 Consolas,monospace}
.defaults{background:linear-gradient(105deg,var(--df-tint),var(--df-surface) 54%)}.defaults .caption{font-weight:550}
.mapping:not(.headings):hover{box-shadow:inset 3px 0 var(--df-accent)}
.headings { padding-block: 10px; }
.headings span:last-child { text-align: center; }
.footer-actions { justify-content: flex-end; }
@container (max-width: 850px) {
.tools, .mapping { gap: 10px; padding-inline: 14px; }
.tools :deep(.el-radio-button__inner) { padding-inline: 10px; }
}
</style>
