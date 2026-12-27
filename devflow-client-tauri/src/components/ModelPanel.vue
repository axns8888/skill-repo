<script setup>
import { useDisplayOrder, vSortView } from '@/lib/use-display-order.js';
import OrderGrip from '@/components/OrderGrip.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ModelHealth from './ModelHealth.vue';
import RenameModelDialog from './RenameModelDialog.vue';
import ProviderEditor from './ProviderEditor.vue';
import { useResources } from '@/stores/resources';
import { providerChoices, toolLabels as executors } from '@/lib/routing-resources.js';
import { ElMessageBox } from 'element-plus';
import { EXECUTORS, MODEL_CAPABILITIES, STANDARD_LEVELS, reasoningChoices, capabilitySelection, withCapabilities, assertId, clone, duplicateModel, has, upsertModel } from '../lib/config-engine.js';

const props = defineProps({ doc: Object, mutate: Function, notify: Function });
const registry=useResources(), route=useRoute(), router=useRouter();
const health=ref(), renameDialog=ref(), providerEditor=ref(), providerFilter=ref('');
const capabilities = { coding: '编程', reasoning: '推理', search: '搜索', writing: '写作', review: '审查', vision: '图像识别' };
const titles = { create: '新增模型', edit: '编辑模型', copy: '复制模型' };
const query = ref('');
const status = ref('');
const executor = ref('');
const capability = ref('');
const { rows:models,move:moveModel,changed:sorted,reset:resetOrder } = useDisplayOrder('models', () => Object.entries(props.doc.models).map(([id, model]) => ({
  id, ...model, skills: capabilitySelection(model),
})));
const enabledCount = computed(() => models.value.filter(row => row.enabled).length);
const filtered = computed(() => {
  const search = query.value.trim().toLowerCase();
  return models.value.filter(row => {
    if (providerFilter.value && row.provider!==providerFilter.value) return false;
    if (status.value && row.enabled !== (status.value === 'enabled')) return false;
    if (executor.value && row.executor !== executor.value) return false;
    if (capability.value && !row.skills.includes(capability.value)) return false;
    return !search || [row.id, row.label, row.model, row.provider, row.description, row.strengths_description]
      .some(value => value?.toLowerCase().includes(search));
  });
});
function reset() {
  providerFilter.value = query.value = status.value = executor.value = capability.value = '';
}

const visible = ref(false);
const expanded = ref(['reasoning']);
const opened = ref('');
function draftText() { return JSON.stringify([configId.value, draft.value]); }
async function closeEditor(done) {
  if (draftText() !== opened.value) {
    try { await ElMessageBox.confirm('尚未应用到草稿，关闭后本次输入将丢失。','放弃模型编辑？',{type:'warning',confirmButtonText:'放弃修改',cancelButtonText:'继续编辑'}); } catch { return; }
  }
  if (done) done(); else visible.value = false;
}
const mode = ref('create');
const sourceId = ref('');
const configId = ref('');
const draft = ref({});
const error = ref('');
const choices=computed(()=>providerChoices(registry.rows,draft.value.executor));
const known=computed(()=>registry.rows.find(p=>p.id===draft.value.provider));
const bindingIssue=computed(()=>{
  const p=known.value; if (!draft.value.provider) return null;
  if (!p?.registered) return '供应商ID未登记，请核对。';
  if (!p.executors.includes(draft.value.executor)) return '该供应商未关联此工具，请改选或先编辑供应商档案。';
  return p.enabled ? null : '该供应商已从候选中隐藏，已有绑定可保留。';
});
function fromResources() {
  const q=route.query; if (route.path!=='/models') return;
  if (typeof q.executor==='string' && EXECUTORS.includes(q.executor)) executor.value=q.executor;
  if (typeof q.edit==='string' && has(props.doc.models,q.edit)) openEditor('edit',q.edit);
  else if (typeof q.create==='string' && EXECUTORS.includes(q.create)) {
    openEditor('create'); draft.value.executor=q.create; if(typeof q.provider==='string') draft.value.provider=q.provider; opened.value=draftText();
  } else if(typeof q.provider==='string') providerFilter.value=q.provider;
  if (q.edit || q.create || q.executor || q.provider) router.replace({path:'/models'});
}
onMounted(()=>{void registry.refresh();fromResources();});
watch(()=>route.fullPath,()=>{if(!visible.value)fromResources();});
const levelNames = { low:'低', medium:'中', high:'高', xhigh:'极高', minimal:'最低', none:'关闭' };
const levelLabel = level => Object.hasOwn(levelNames,level) ? `${levelNames[level]}（${level}）` : level;
const levels = ref([]);
const available = computed(() => reasoningChoices(draft.value));
const invalidDefault = computed(() => !!draft.value.reasoning && !available.value.includes(draft.value.reasoning));
function updateLevels(selected) {
  draft.value.supported_reasoning = selected;
  if (invalidDefault.value) { delete draft.value.reasoning; props.notify('原默认强度已取消，改为跟随程序默认。', 'info'); }
}
function openEditor(action, id = '') {
  expanded.value = ['reasoning'];
  mode.value = action;
  sourceId.value = configId.value = id;
  draft.value = id ? clone(props.doc.models[id]) : { label: '', enabled: false, executor: 'codex', provider: '', model: '' };
  levels.value = [...new Set([...STANDARD_LEVELS, ...(draft.value.supported_reasoning ?? []), draft.value.reasoning].filter(Boolean))];
  if (action === 'copy') {
    let index = 1;
    do {
      const suffix = index === 1 ? '_copy' : `_copy${index}`;
      configId.value = id.slice(0, 64 - suffix.length) + suffix;
      index++;
    } while (has(props.doc.models, configId.value));
    draft.value.label = draft.value.label.slice(0, 125) + ' 副本';
    draft.value.enabled = false;
  }
  error.value = '';
  opened.value = draftText();
  visible.value = true;
}
function renameFromEditor() {
  if (draftText() !== opened.value) return props.notify('请先应用或取消模型编辑，再重命名。', 'warning');
  visible.value=false; renameDialog.value.open(sourceId.value);
}
function apply() {
  try {
    const id = configId.value.trim();
    assertId(id, '配置标识');
    if (mode.value !== 'edit' && has(props.doc.models, id)) throw Error('配置标识已存在，请换一个标识。');
    if (invalidDefault.value) throw Error('默认强度不在可选范围内，请重新选择或补充支持的档位。');
    const entry = clone(draft.value);
    if (!entry.label.trim()) throw Error('请填写显示名称。');
    const prev=props.doc.models[id];
    const unchanged=mode.value==='edit' && prev?.provider===entry.provider && prev?.executor===entry.executor;
    if (!unchanged && known.value?.registered && bindingIssue.value) throw Error(bindingIssue.value);
    if (entry.enabled && (!entry.provider?.trim() || !entry.model?.trim())) throw Error('启用前，请填写供应商标识和模型标识。');
    for (const key of ['description', 'strengths_description', 'reasoning']) {
      if (entry[key] === '') entry[key] = undefined;
    }
    if (mode.value==='edit' && prev.enabled && !entry.enabled) { health.value.open(id,'disable',entry); return; }
    const base = mode.value === 'copy' ? duplicateModel(props.doc, sourceId.value, id, entry.label) : props.doc;
    // 配置引擎先校验，失败时保留抽屉中的输入。
    const next = upsertModel(base, id, entry);
    props.mutate(() => next);
    visible.value = false;
    if (mode.value !== 'edit') reset();
    props.notify('模型已更新到草稿，请在顶栏保存。', 'success');
  } catch (e) {
    error.value = e.message;
  }
}
function remove() {
  if (draftText() !== opened.value) return props.notify('请先应用或取消编辑，再删除模型。','warning');
  health.value.open(sourceId.value,'delete');
}
function toggleModel(id,enabled) {
  if (!enabled) health.value.open(id,'disable');
  else props.mutate(d=>upsertModel(d,id,{enabled:true}));
}
</script>

<template>
  <header class="df-heading">
    <div>
      <h1>模型库</h1>
      <p>{{ models.length }} 个模型 · {{ enabledCount }} 个已启用 · {{ models.length - enabledCount }} 个已停用</p>
    </div>
    <div class="df-actions"><el-button v-if="sorted" text icon="RefreshLeft" @click="resetOrder">恢复排序</el-button><ModelHealth ref="health" @applied="visible=false"/><el-button icon="Connection" @click="router.push('/resources')">供应商与执行工具</el-button>
    <el-button type="primary" icon="Plus" class="add-model" @click="openEditor('create')">新增模型</el-button></div>
  </header>
  <RenameModelDialog ref="renameDialog"/>
  <ProviderEditor ref="providerEditor" @saved="p=>{if(p.enabled && p.executors.includes(draft.executor))draft.provider=p.id}"/>
  <el-alert v-if="registry.error" type="warning" :title="registry.error"/>
  <el-tag v-if="providerFilter" closable @close="providerFilter=''">供应商：{{providerFilter}}</el-tag>
  <section class="df-panel library" aria-label="模型列表">
    <div class="filters">
      <el-input v-model="query" clearable prefix-icon="Search" aria-label="搜索模型" placeholder="搜索名称、标识或供应商" />
      <el-select v-model="status" clearable aria-label="启用状态" placeholder="全部状态">
        <el-option label="已启用" value="enabled" />
        <el-option label="已停用" value="disabled" />
      </el-select>
      <el-select v-model="executor" clearable aria-label="执行器" placeholder="全部执行器">
        <el-option v-for="key in EXECUTORS" :key="key" :value="key" :label="executors[key]" />
      </el-select>
      <el-select v-model="capability" clearable aria-label="能力" placeholder="全部能力">
        <el-option v-for="(name, key) in capabilities" :key="key" :value="key" :label="name" />
      </el-select>
      <el-button text :disabled="!query && !status && !executor && !capability" @click="reset">重置</el-button>
    </div>
    <div class="model-row legend">
      <span aria-live="polite">模型（{{ filtered.length }}）</span><span>执行器与路由</span><span>声明能力</span><span>启用</span><span>操作</span>
    </div>
    <div v-sort-view="moveModel">
    <article v-for="row in filtered" :key="row.id" :data-order-id="row.id" class="model-row record" :class="{inactive:!row.enabled}">
      <div class="identity">
        <div class="order-name"><OrderGrip :label="row.label"/><strong>{{ row.label }}</strong></div>
        <div class="id-line"><code class="secondary">{{ row.id }}</code><el-button link type="primary" :aria-label="'重命名 '+row.id" @click="renameDialog.open(row.id)">重命名</el-button><el-button link type="primary" :aria-label="'查看依赖 '+row.id" @click="health.open(row.id,'replace')">依赖</el-button></div>
      </div>
      <div class="route">
        <div class="route-name"><b>{{ executors[row.executor] }}</b><span v-if="row.reasoning" class="depth">{{levelLabel(row.reasoning)}}</span></div>
        <div class="endpoint"><span>{{ row.provider || '未填供应商' }}</span><el-icon><Right /></el-icon><span>{{ row.model || '未填模型' }}</span></div>
      </div>
      <div class="skills">
        <span v-for="key in row.skills" :key="key" :class="{ vision: key === 'vision' }">{{ capabilities[key] }}</span>
        <span v-if="!row.skills.length" class="unspecified">未声明</span>
      </div>
      <el-switch :model-value="row.enabled" :aria-label="`启用 ${row.label}`" @change="toggleModel(row.id,$event)" />
      <div class="row-actions">
        <el-button type="primary" plain :aria-label="`编辑 ${row.label}`" @click="openEditor('edit', row.id)">编辑</el-button>
        <el-button text :aria-label="`复制 ${row.label}`" @click="openEditor('copy', row.id)">复制</el-button>
      </div>
    </article>
    </div>
    <el-empty v-if="!filtered.length" :image-size="76" :description="models.length ? '没有符合条件的模型' : '尚未添加模型'">
      <el-button v-if="models.length" @click="reset">清除筛选</el-button>
    </el-empty>
  </section>

  <el-drawer :before-close="closeEditor" v-model="visible" :title="titles[mode]" size="min(560px, 95vw)" append-to-body destroy-on-close :close-on-click-modal="false">
    <el-form :model="draft" label-position="top" class="model-editor" @submit.prevent="apply">
      <div class="switch-row">
        <label for="model-enabled">启用模型</label>
        <el-switch id="model-enabled" v-model="draft.enabled" />
      </div>
      <p>新增与复制的模型默认停用。启用前请核对路由，保存配置不会启动会话。</p>
      <div class="fields">
        <el-form-item label="显示名称" required><el-input v-model="draft.label" maxlength="128" /></el-form-item>
        <el-form-item label="配置ID" required><el-input v-model="configId" :readonly="mode === 'edit'" placeholder="例如 project_claude" maxlength="64" /></el-form-item>
      </div>
      <p v-if="mode === 'edit'">方案通过配置ID引用模型。<el-button link type="primary" @click="renameFromEditor">重命名并替换引用</el-button></p>
      <el-form-item label="模型执行器" required>
        <el-radio-group v-model="draft.executor">
          <el-radio-button v-for="key in EXECUTORS" :key="key" :value="key">{{ executors[key] }}</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <div class="fields">
        <el-form-item label="供应商ID" :required="draft.enabled">
          <el-select aria-label="供应商ID" v-model="draft.provider" filterable allow-create default-first-option clearable placeholder="选择或输入ID">
            <el-option v-for="p in choices" :key="p.id" :value="p.id" :label="p.label===p.id ? p.id : p.label+' · '+p.id"/>
          </el-select>
        </el-form-item>
        <el-form-item label="模型标识" :required="draft.enabled"><el-input v-model="draft.model" maxlength="256" /></el-form-item>
      </div>
      <el-button link type="primary" :disabled="!registry.state || registry.busy || !!registry.error" @click="providerEditor.open(known, draft.executor, {id:draft.provider,label:draft.provider})">{{known?.registered ? '编辑供应商档案' : '登记供应商'}}</el-button>
      <el-alert v-if="bindingIssue" :title="bindingIssue" type="warning" :closable="false"/>
      <p>{{draft.executor==='dsh'?'供应商ID须与自定义模型绑定一致，区分大小写。':'供应商以外部工具配置为准，此处仅作记录。'}}</p>
      <el-collapse v-model="expanded">
        <el-collapse-item title="推理强度" name="reasoning">
          <el-form-item label="默认强度">
            <el-select aria-label="默认强度" :model-value="draft.reasoning ?? ''" :empty-values="[null, undefined]" @change="v => draft.reasoning = v || undefined">
              <el-option label="跟随程序默认" value="" />
              <el-option v-for="level in available" :key="level" :label="levelLabel(level)" :value="level" />
              <el-option v-if="invalidDefault" :value="draft.reasoning" :label="levelLabel(draft.reasoning) + ' · 旧值未声明'" disabled />
            </el-select>
          </el-form-item>
          <el-alert v-if="invalidDefault" type="warning" :closable="false" title="旧默认强度未在支持列表中，请重新选择或勾选对应档位。" />
          <el-form-item label="可选强度">
            <el-checkbox-group :model-value="draft.supported_reasoning ?? []" @change="updateLevels">
              <el-checkbox v-for="level in levels" :key="level" :value="level">{{ levelLabel(level) }}</el-checkbox>
            </el-checkbox-group>
          </el-form-item>
          <p>默认强度从勾选的档位中选择。未声明档位时列出常用选项，请按实际支持情况选择。</p>
        </el-collapse-item>
        <el-collapse-item title="能力声明与描述" name="skills">
          <el-form-item label="擅长能力与输入支持">
            <el-checkbox-group :model-value="capabilitySelection(draft)" @change="draft = withCapabilities(draft, $event)">
              <el-checkbox v-for="key in [...MODEL_CAPABILITIES, 'vision']" :key="key" :value="key">{{ capabilities[key] }}</el-checkbox>
            </el-checkbox-group>
          </el-form-item>
          <p>图像识别表示模型可直接接收图片，和文字任务专长分开保存。</p>
          <el-form-item label="描述"><el-input v-model="draft.description" maxlength="2000" /></el-form-item>
          <el-form-item label="擅长范围"><el-input v-model="draft.strengths_description" maxlength="2000" /></el-form-item>
          <p>声明用于场景匹配提示，不会验证实际权限或效果。</p>
        </el-collapse-item>
      </el-collapse>
    </el-form>
    <template #footer>
      <div v-if="error" role="alert" class="model-error">{{ error }}</div>
      <div class="editor-actions">
        <el-button v-if="mode === 'edit'" type="danger" text @click="remove">删除模型</el-button>
        <div class="df-actions">
          <el-button @click="closeEditor()">取消</el-button>
          <el-button type="primary" icon="Check" @click="apply">应用到草稿</el-button>
        </div>
      </div>
    </template>
  </el-drawer>
</template>

<style scoped>
.add-model, .editor-actions .el-button { height: 36px; }
.library { container-type: inline-size; color: var(--df-ink); font-size: 14px; }
.filters { display: grid; grid-template-columns: minmax(190px, 1fr) 122px 145px 128px auto; gap: 10px; padding: 18px 20px; }
.model-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr) minmax(0, 1fr) 52px 114px; gap: 16px; align-items: center; padding: 12px 20px; border-top: 1px solid var(--df-line); overflow-wrap: anywhere; }
.legend { background: var(--df-soft); padding-block: 10px; font-weight: 600; }
.record:hover, .record:focus-within { background: color-mix(in srgb, var(--df-tint) 40%, transparent); }
.identity, .route { display: grid; gap: 3px; min-width:0; line-height: 1.45; }
.id-line {display:flex;align-items:center;gap:8px;flex-wrap:wrap}.id-line .el-button{font-size:13px;min-height:24px}
.identity strong { font-size: 15px; font-weight: 600; }
.route b { font-weight: 500; }
.secondary, .legend, .endpoint, .model-editor p { color: var(--df-muted); font-size: 13px; }
.endpoint, .skills, .row-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.endpoint .el-icon { color: var(--df-accent); }
.skills span { padding: 3px 7px; font-size: 12px; line-height: 18px; border-radius: 6px; background: var(--df-tint); color: var(--df-accent); }
.skills .vision{background:var(--df-violet-bg);color:var(--df-violet)}
.record.inactive{background:color-mix(in srgb,var(--df-soft) 58%,transparent)}.inactive .identity strong,.inactive .route b{color:var(--df-muted)}.inactive .skills span{color:var(--df-muted);background:var(--df-canvas)}
.record:hover{box-shadow:inset 3px 0 0 var(--df-accent)}.record:last-child{border-radius:0 0 14px 14px}
.route-name{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.depth{border-radius:5px;font-size:12px;line-height:19px;padding:0 6px;background:var(--df-soft);color:var(--df-muted);border:1px solid var(--df-line)}
.endpoint span,.id-line code{overflow-wrap:anywhere;min-width:0}.id-line{line-height:1.4}.skills{gap:5px}.id-line .el-button{margin:0;font-weight:500}
@container(min-width:1150px){.id-line{padding-left:32px}}
.skills .unspecified { padding: 0; color: var(--df-muted); background: transparent; }
.row-actions .el-button { margin: 0; padding-inline: 11px; }
.switch-row, .editor-actions { display: flex; align-items: center; justify-content: space-between; color: var(--df-ink); font-weight: 600; }
.editor-actions .df-actions { margin-left: auto; }
.model-editor p { margin: 4px 0 18px; line-height: 1.6; }
.fields { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
.fields .el-form-item { margin-bottom: 6px; min-width: 0; }
.model-editor :deep(.el-checkbox) { margin-right: 16px; }
.model-editor :deep(.el-collapse-item__header) { color: var(--df-ink); font-size: 14px; font-weight: 600; }
.model-error { margin-bottom: 12px; text-align: left; color: var(--el-color-danger); overflow-wrap: anywhere; max-height: 20vh; overflow: auto; }
@container (max-width: 860px) {
  .filters { grid-template-columns: minmax(175px, 1fr) 110px 126px 112px auto; padding: 14px; gap: 8px; }
  .model-row { gap: 10px; padding-inline: 14px; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) minmax(0, .85fr) 44px 114px; }
}
@container (max-width: 680px) {
  .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .filters .el-input { grid-column: 1 / -1; }
  .legend { display: none; }
  .record { grid-template-columns: minmax(0, 1fr) auto; }
  .route, .skills { grid-column: 1 / -1; }
  .record .el-switch { grid-column: 2; grid-row: 1; }
}
</style>
