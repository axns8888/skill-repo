<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ApiError, configApi, profileApi, type BrowserPreset, type BrowserScope, type BrowserSettings, type BrowserSettingsState } from '@/api/client';
import { defaultBrowser } from '@/lib/portable-settings.js';
import { useLocalDraft } from '@/lib/local-draft';
import { useConfigStore } from '@/stores/config';

const store = useConfigStore();
const state = ref<BrowserSettingsState>();
const draft = ref<BrowserSettings>();
const profiles = ref(store.profiles);
const busy = ref(false);
const conflict = ref(false);
const error = ref('');
const editing = ref(false);
const baseline = computed<BrowserSettings>(() => store.portableDraft ? store.environment.browser ?? defaultBrowser() : state.value?.settings);
const dirty = computed(() => JSON.stringify(baseline.value) !== JSON.stringify(draft.value));
const clone = (settings: BrowserSettings): BrowserSettings => JSON.parse(JSON.stringify(settings));
let generation = 0;
const scopes = { host: '主机', project: '项目', profile: '配置方案', scene: '场景' };
const source = computed(() => {
  const key = state.value?.effective.source ?? '';
  return Object.hasOwn(scopes, key) ? scopes[key as BrowserScope] : key === 'default' ? '默认' : key;
});
const targets = computed(() => ({
  host: [state.value?.host || ''].filter(Boolean).map(value => ({ value, label: value })),
  project: [state.value?.project || ''].filter(Boolean).map(value => ({ value, label: value })),
  profile: profiles.value.map(p => ({ value: p.id, label: `${p.name} · ${p.id}` })),
  scene: store.scenarios.map(([value, item]) => ({ value, label: `${item.label} · ${value}` }))
}));
const issue = computed(() => {
  const seen = new Set<string>();
  for (const rule of draft.value?.overrides ?? []) {
    if (store.portableDraft && rule.scope !== 'scene') return '方案只支持场景规则。';
    if (!rule.key.trim()) return '请选择或输入覆盖目标。';
    if (store.portableDraft && !validId.test(rule.key)) return '场景标识需以小写字母开头，仅限小写字母、数字、连字符和下划线，最多 64 位。';
    if (rule.key !== rule.key.trim() || rule.key.length > 1024) return '覆盖目标不能含首尾空格，最多 1024 个字符。';
    if (rule.scope === 'project' && !/^(?:[a-z]:[\\/]|\\\\|\/)/i.test(rule.key)) return '请填写项目绝对路径。';
    const key = `${rule.scope}:${rule.scope === 'host' ? rule.key.toLowerCase() : rule.key}`;
    if (seen.has(key)) return `同一${scopes[rule.scope]}只能指定一个预设。`;
    seen.add(key);
  }
  return '';
});

function accept(data: BrowserSettingsState) {
  state.value = data;
  draft.value = clone(data.settings);
  conflict.value = false;
  error.value = '';
}
async function confirmChange(message: string) {
  try {
    await ElMessageBox.confirm(message, '确认操作', { type: 'warning', confirmButtonText: '确定', cancelButtonText: '取消' });
    return true;
  } catch { return false; }
}
async function load() {
  if (store.portableDraft || busy.value || (dirty.value && !await confirmChange('重新加载将放弃未保存的浏览器设置。'))) return;
  const token = generation;
  busy.value = true;
  try {
    const data = await configApi.browserSettings();
    if (token === generation) accept(data);
  } catch (e) { if (token === generation) error.value = `无法加载浏览器设置：${e instanceof Error ? e.message : e}`; }
  finally { if (token === generation) busy.value = false; }
}
watch([() => store.portableDraft, () => store.versionId, () => store.environment.browser], async () => {
  const token = ++generation;
  state.value = undefined;
  editing.value = busy.value = conflict.value = false;
  error.value = '';
  draft.value = store.portableDraft ? clone(baseline.value) : undefined;
  if (store.portableDraft) return;
  void load();
  try { profiles.value = (await profileApi.list()).profiles; }
  catch { if (token === generation) ElMessage.warning('未能刷新配置方案列表，可手动输入方案标识。'); }
}, { immediate: true });
async function importLocal() {
  const token = generation;
  busy.value = true;
  try {
    const { settings } = await configApi.browserSettings();
    if (token !== generation) return;
    const { enabled, defaultPreset, matrix, presets, overrides } = settings;
    draft.value = { version: 1, enabled, defaultPreset, matrix: [...matrix],
      presets: presets.map(({ id, name, width, height }) => ({ id, name, width, height })),
      overrides: overrides.filter(rule => rule.scope === 'scene').map(({ key, preset }) => ({ scope: 'scene', key, preset })) };
  } catch { if (token === generation) ElMessage.warning('无法读取本机尺寸，仍可手动编辑。'); }
  finally { if (token === generation) busy.value = false; }
}
async function restore() {
  const defaults = store.portableDraft ? defaultBrowser() : state.value?.defaults;
  const token = generation;
  if (defaults && await confirmChange('用推荐值替换全部预设、验收选择和覆盖规则？') && token === generation) draft.value = clone(defaults);
}
function applyDraft(value?: BrowserSettings) {
  try { store.setEnvironmentPart('browser', value && clone(value)); }
  catch (e) { ElMessage.error((e as Error).message); }
}
async function save() {
  if (!draft.value || busy.value || conflict.value || issue.value || editing.value || store.busy) return;
  if (store.portableDraft) return applyDraft(draft.value);
  if (!state.value || !dirty.value) return;
  const token = generation;
  busy.value = true;
  try {
    const result = await configApi.saveBrowserSettings(state.value.revision, draft.value);
    if (token !== generation) return;
    accept(result);
    ElMessage.success('浏览器设置已保存');
  } catch (e) {
    if (token !== generation) return;
    conflict.value = e instanceof ApiError && e.status === 409;
    error.value = conflict.value ? '其他窗口已更新设置。已保留本页修改，请记下修改后重新加载并合并。' : `保存失败：${e instanceof Error ? e.message : e}`;
  } finally { if (token === generation) busy.value = false; }
}
useLocalDraft(computed(() => dirty.value || editing.value), { name: '浏览器设置', save });

const original = ref('');
const form = ref<BrowserPreset>();
function edit(p?: BrowserPreset) {
  original.value = p?.id ?? '';
  form.value = p ? { ...p } : { id: '', name: '', width: 1920, height: 1080 };
  editing.value = true;
}
const validId = /^[a-z][a-z0-9_-]{0,63}$/;
const formIssue = computed(() => {
  const p = form.value;
  if (!p || !validId.test(p.id)) return '标识需以小写字母开头，仅限小写字母、数字、连字符和下划线，最多 64 位。';
  if (!original.value && draft.value?.presets.some(item => item.id === p.id)) return '标识已存在。';
  if (!p.name.trim()) return '请输入预设名称。';
  if (store.portableDraft && /[\x00-\x1f\x7f-\x9f/\\:@=]|bearer\s|sk-|token|password|secret|api[_-]?key/i.test(p.name)) return '方案预设名称不能包含路径、特殊分隔符或凭据信息。';
  if (!Number.isInteger(p.width) || p.width < 320 || p.width > 7680) return '宽度应为 320 至 7680 的整数。';
  if (!Number.isInteger(p.height) || p.height < 240 || p.height > 4320) return '高度应为 240 至 4320 的整数。';
  return '';
});
function commitPreset() {
  if (!draft.value || !form.value || formIssue.value) return;
  const preset = { ...form.value, name: form.value.name.trim() };
  const list = draft.value.presets;
  if (original.value) list.splice(list.findIndex(p => p.id === original.value), 1, preset);
  else list.push(preset);
  editing.value = false;
}
async function remove(p: BrowserPreset) {
  const d = draft.value;
  if (!d) return;
  if (d.defaultPreset === p.id) return ElMessage.warning('请先将其他预设设为默认。');
  if (d.overrides.some(rule => rule.preset === p.id)) return ElMessage.warning('请先更改引用该预设的覆盖规则。');
  if (!await confirmChange(`删除预设「${p.name}」并从多尺寸验收中移除？`)) return;
  d.presets = d.presets.filter(item => item.id !== p.id);
  d.matrix = d.matrix.filter(id => id !== p.id);
}
function changeScope(rule: BrowserSettings["overrides"][number], scope: BrowserScope) {
  rule.scope = scope;
  rule.key = scope === 'scene' ? '' : state.value?.[scope] || '';
}
async function copy(text: string) {
  try { await navigator.clipboard.writeText(text); ElMessage.success('已复制到剪贴板'); }
  catch { ElMessage.error('无法访问剪贴板，请检查权限。'); }
}
function copyCommand(id: string) {
  const project = state.value?.project;
  if (!validId.test(id) || (project && /[\r\n\u2018-\u201b]/.test(project))) return ElMessage.error('预设标识或项目路径无法安全复制。');
  const option = project ? ` --project '${project.replaceAll("'", "''")}'` : '';
  return copy(`node "$env:USERPROFILE/.agents/skills/dsh-browser-execution/viewport.cjs" serve${option} --preset ${id}`);
}
</script>

<template>
  <div class="df-page browser-page" v-loading="busy">
    <header class="df-heading">
      <div><h1>浏览器设置</h1><p v-if="store.portableDraft">仅携带尺寸与场景规则，不修改本机。应用后请保存方案或部署到项目。</p><p v-else>只适用于技能新开的独立窗口，不调整已打开的标签页。</p></div>
      <div v-if="store.portableDraft" class="df-actions">
        <el-button v-if="dirty" @click="draft = clone(baseline)">撤销编辑</el-button>
        <el-button :disabled="dirty" @click="importLocal">引用本机尺寸</el-button>
        <el-button @click="restore">恢复推荐值</el-button>
        <el-button v-if="store.environment.browser" :disabled="dirty || store.busy" @click="applyDraft()">从草稿移除</el-button>
        <el-button type="primary" icon="Check" :disabled="store.busy || (!dirty && !!store.environment.browser) || !!issue" @click="save">应用到草稿</el-button>
      </div>
      <div v-else class="df-actions">
        <el-button icon="Refresh" :disabled="busy" @click="load">重新加载</el-button>
        <el-button v-if="state?.defaults" :disabled="busy" @click="restore">恢复推荐值</el-button>
        <el-button type="primary" icon="Check" :disabled="busy || !dirty || conflict || !!issue" @click="save">保存设置</el-button>
      </div>
    </header>
    <el-alert v-if="error" :title="error" :type="conflict ? 'warning' : 'error'" show-icon :closable="false" />
    <template v-if="(store.portableDraft || state) && draft">
      <section class="df-panel summary">
        <div><h2>自动应用 <el-switch v-model="draft.enabled" aria-label="自动应用浏览器尺寸" /></h2>
          <p v-if="store.portableDraft" role="status">{{ dirty ? '有待应用的修改' : store.environment.browser ? '草稿已包含浏览器设置' : '暂未纳入草稿，当前展示推荐值' }}</p>
          <p v-else role="status">{{ dirty ? '有未保存的修改' : '设置已同步' }}</p></div>
        <div v-if="state"><span class="df-kicker">浏览器操作场景匹配结果（已保存） · {{ source }}</span>
          <h2>{{ state.effective.preset.name }}　{{ state.effective.preset.width }} × {{ state.effective.preset.height }}</h2></div>
        <div v-if="state" class="context"><p>主机：{{ state.host }}</p><p>项目：{{ state.project || '未选择' }}</p><p>配置方案：{{ state.profile || '未应用' }}</p></div>
      </section>
      <div class="df-heading">
        <div><h2>设备预设</h2><p>按页面可用区域的像素数指定宽高。勾选要纳入多尺寸验收的预设，已选 {{ draft.matrix.length }} 项。</p></div>
        <el-button icon="Plus" :disabled="draft.presets.length >= 64" @click="edit()">新增预设</el-button>
      </div>
      <div class="devices">
        <article v-for="p in draft.presets" :key="p.id" class="df-panel device" :class="{ chosen: p.id === draft.defaultPreset }">
          <div class="identity">
            <div class="diagram" aria-hidden="true"><i :style="{width: Math.min(56, 42*p.width/p.height)+'px', height: Math.min(42, 56*p.height/p.width)+'px'}" /></div>
            <div><h3>{{ p.name }}</h3><strong>{{ p.width }} × {{ p.height }}</strong></div>
          </div>
          <div class="row">
            <el-checkbox v-model="draft.matrix" :value="p.id" :aria-label="`${p.name} 纳入多尺寸验收`">多尺寸验收</el-checkbox>
            <el-tag v-if="p.id === draft.defaultPreset">默认</el-tag>
            <el-button v-else link type="primary" @click="draft.defaultPreset = p.id">设为默认</el-button>
          </div>
          <div class="df-actions tools">
            <el-button v-if="state" link :disabled="dirty || conflict" @click="copyCommand(p.id)">复制校准命令</el-button>
            <el-button link type="primary" @click="edit(p)">编辑</el-button>
            <el-button link type="danger" @click="remove(p)">删除</el-button>
          </div>
        </article>
      </div>
      <section class="df-panel rules">
        <div class="df-heading"><div><h2>覆盖规则</h2><p v-if="store.portableDraft">为指定场景选择尺寸，其他场景使用默认预设。</p><p v-else>优先级从高到低：临时指定 → 场景 → 配置方案 → 项目 → 主机 → 默认。</p></div>
          <el-button icon="Plus" :disabled="draft.overrides.length >= 256" @click="draft.overrides.push(store.portableDraft ? { scope: 'scene', key: '', preset: draft.defaultPreset } : { scope: 'host', key: state.host, preset: draft.defaultPreset })">新增规则</el-button>
        </div>
        <p v-if="!draft.overrides.length">尚无覆盖规则。<span v-if="state">可为特定主机、项目、配置方案或场景指定不同尺寸。</span></p>
        <div v-for="(rule, i) in draft.overrides" :key="i" class="rule">
          <span v-if="store.portableDraft">场景</span>
          <el-select v-else :model-value="rule.scope" aria-label="覆盖范围" @change="changeScope(rule, $event)">
            <el-option v-for="(label, scope) in scopes" :key="scope" :value="scope" :label="label" />
          </el-select>
          <el-select :key="rule.scope" v-model="rule.key" filterable allow-create default-first-option :aria-label="scopes[rule.scope]" :placeholder="store.portableDraft ? '选择或输入场景标识' : rule.scope === 'project' ? '选择或输入绝对路径' : '选择或输入标识'">
            <el-option v-for="target in targets[rule.scope]" :key="target.value" v-bind="target" />
          </el-select>
          <el-select v-model="rule.preset" aria-label="覆盖预设">
            <el-option v-for="p in draft.presets" :key="p.id" :value="p.id" :label="`${p.name} · ${p.width} × ${p.height}`" />
          </el-select>
          <el-button text type="danger" @click="draft.overrides.splice(i, 1)">移除</el-button>
        </div>
        <p v-if="issue" role="alert">{{ issue }}</p>
      </section>
      <section v-if="state" class="df-panel calibration">
        <h2>独立窗口校准</h2>
        <p>保存后，新任务由浏览器技能读取并校准独立窗口，无需手工输入尺寸。窗口可能短暂置前。仅手动排查时才需要复制命令。屏幕不足可能导致校准失败，以实测视口为准；不改变缩放或设备像素比。</p>
        <div v-if="state.calibrationUrl" class="df-actions"><el-button @click="copy(state.calibrationUrl)">复制校准地址</el-button><p>地址仅在当前桌面服务会话内有效。</p></div>
        <p>配置文件：{{ state.file }}</p>
      </section>
    </template>
    <el-dialog v-model="editing" :title="original ? '编辑预设' : '新增预设'" width="min(440px, 94vw)" :close-on-click-modal="false">
      <el-form v-if="form" label-position="top" @submit.prevent="commitPreset">
        <el-form-item label="预设标识"><el-input v-model.trim="form.id" maxlength="64" :disabled="!!original" /></el-form-item>
        <el-form-item label="预设名称"><el-input v-model="form.name" maxlength="64" show-word-limit /></el-form-item>
        <div class="row">
          <el-form-item label="宽度（像素）"><el-input-number v-model="form.width" :min="320" :max="7680" controls-position="right" /></el-form-item>
          <el-form-item label="高度（像素）"><el-input-number v-model="form.height" :min="240" :max="4320" controls-position="right" /></el-form-item>
        </div>
        <p v-if="formIssue" role="alert">{{ formIssue }}</p>
      </el-form>
      <template #footer><el-button @click="editing = false">取消</el-button><el-button type="primary" :disabled="!!formIssue" @click="commitPreset">确认修改</el-button></template>
    </el-dialog>
  </div>
</template>

<style scoped>
.browser-page { overflow-wrap:anywhere; }
h2, h3 { font-size:16px; font-weight:650; color:var(--df-ink); }
h3 { font-size:14px; }
p { font-size:13px; line-height:1.65; color:var(--df-muted); }
p[role=alert] { color:var(--el-color-danger); }
.summary, .row, .identity { display:flex; align-items:center; gap:12px; }
.summary, .row { justify-content:space-between; flex-wrap:wrap; }
.summary, .rules, .calibration { padding:18px 22px; }
.summary { gap:16px 32px; }
.context { flex:1 1 240px; min-width:0; }
.devices { display:grid; gap:14px; grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr)); }
.device, .rules, .calibration { display:grid; gap:12px; }
.device { padding:16px 18px; grid-template-columns:minmax(0,1fr); }
.chosen { border-color:var(--df-accent); }
.diagram { flex:0 0 70px; height:56px; display:grid; place-items:center; border-radius:9px; background:var(--df-soft); }
.diagram i { border:2px solid var(--df-muted); border-radius:4px; }
.chosen .diagram { background:var(--df-tint); }
.chosen .diagram i{border-color:var(--df-accent);background:color-mix(in srgb,var(--df-accent) 12%,transparent)}.chosen strong{color:var(--df-accent)}.device .tools{flex-wrap:wrap;gap:4px 10px}.tools .el-button+.el-button{margin-left:0}
strong { font-size:19px; font-variant-numeric:tabular-nums; }
.tools { border-top:1px solid var(--df-line); padding-top:10px; }
.tools .el-button:first-child { margin-right:auto; }
.rule { display:grid; grid-template-columns:130px minmax(0,1fr) minmax(0,.7fr) auto; gap:10px; }
@media (max-width:850px) { .rule { grid-template-columns:minmax(0,1fr); padding-top:12px; border-top:1px solid var(--df-line); } }
</style>
