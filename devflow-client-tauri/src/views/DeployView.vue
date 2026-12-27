<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import DeployHostSettings from '@/components/DeployHostSettings.vue';
import { useRoute } from 'vue-router';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { FolderOpened, Refresh, Upload } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import ProjectDiffPanel from '@/components/ProjectDiffPanel.vue';
import ProjectVerification from '@/components/ProjectVerification.vue';
import SaveProfileDialog from '@/components/SaveProfileDialog.vue';
import { describeEnvironment, portableBrowser, portableDsh } from '@/lib/portable-settings.js';
import { configApi, profileApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import { localEditor } from '@/lib/local-draft';
import { validate } from '@/lib/config-engine';
import type { PortableEnvironment } from '@/types/config';
import {
  deploymentPlan, isLocalPath, matchesWrite, optionsFor, routeSummary, sameDirectory,
  type Inspection, type Options, type Plan, type Preview, type ProjectData, type Receipt, type RecordRow, type Verification
} from '@/lib/deploy-workbench';

const desktop = isTauri();
const route = useRoute(), store = useConfigStore();
const editor = useJsonEditor(), saveDialog = ref<InstanceType<typeof SaveProfileDialog>>();
const scopeLabel = computed(() => store.scope ? `主机 ${store.scope.host} / 项目 ${store.scope.project}` : '本机工作副本');
const candidate = ref(''), bound = ref(''), bindingIssue = ref(''), directoryError = ref('');
const disk = ref<ProjectData>(), verification = ref<Verification | null>(null), verifyKey = ref(0);
const routeState = computed(() => routeSummary(verification.value));
const source = ref<'draft' | 'profile' | 'file'>('draft');
const profileId = ref(''), fileName = ref(''), input = ref<HTMLInputElement>();
const imported = ref<Plan>(), loading = ref(false), sourceError = ref('');
const project = ref(''), current = ref<Inspection>(), busy = ref(''), error = ref('');
const history = ref<RecordRow[]>([]), historyError = ref('');
const options = ref<Options>();
const preview = ref<Preview>(), receipt = ref<Receipt>(), dispatchConfirmed = ref(false);
const rollbackId = ref('');
const review = ref<HTMLElement>();
const locked = computed(() => !!busy.value || store.busy || loading.value);
const attached = ref<PortableEnvironment>({ version: 1 });
const pendingPath = computed(() => candidate.value.trim() !== project.value);
const isBound = computed(() => sameDirectory(bound.value, project.value));
const isProjectDraft = computed(() => source.value === 'draft' && sameDirectory(store.projectOrigin?.project, project.value));
const baseRevision = computed(() => isProjectDraft.value ? store.projectOrigin.projectRevision : current.value?.projectRevision);
const stale = computed(() => isProjectDraft.value && current.value && baseRevision.value !== current.value.projectRevision);
const editing = computed(() => editor.unsaved || !!localEditor.value);
const plan = computed(() => deploymentPlan(source.value === 'draft'
  ? { config: store.doc, environment: store.portableDraft ? store.environment : attached.value } : imported.value));
const changes = computed(() => preview.value ?? receipt.value);
const changed = computed(() => changes.value?.files.filter(item => item.action !== 'unchanged').length ?? 0);
const needsConsent = computed(() => rollbackId.value
  ? preview.value?.warnings.includes('回滚将重新启用自动执行，请单独确认') : options.value?.execution);
const canPreview = computed(() => !!(disk.value && baseRevision.value && !pendingPath.value && !stale.value
  && !sourceError.value && plan.value && options.value?.branch.trim() && (!options.value.execution || options.value.autopilot)
  && (source.value !== 'draft' || (!editing.value && !store.conflict))));
const hostEnvironment = computed(() => !error.value && !pendingPath.value && (receipt.value || (preview.value && !changed.value))
  ? disk.value?.environment : undefined);

// 即使正在异步读取，切换方案或选项也会使原预览和确认失效。
let generation = 0, sourceGeneration = 0;
function invalidate() {
  generation++;
  preview.value = receipt.value = undefined;
  dispatchConfirmed.value = false;
  rollbackId.value = error.value = '';
}
watch([options, candidate], invalidate, { deep: true, flush: 'sync' });
watch([source, plan, project, editing, () => store.conflict, () => store.projectOrigin, () => store.versionId], () => {
  sourceGeneration++;
  invalidate();
}, { deep: true, flush: 'sync' });
let readId = 0;
async function includeLocal(key: 'dsh' | 'browser', enabled: boolean) {
  const id = ++readId;
  invalidate(); sourceError.value = '';
  if (!enabled) { delete attached.value[key]; return; }
  loading.value = true;
  try {
    if (key === 'dsh') {
      const values = portableDsh((await configApi.dshSettings()).expected);
      if (!Object.keys(values).length) throw Error('请先在 DSH 设置保存期望值。');
      if (id === readId) attached.value.dsh = values;
    } else {
      const browser = portableBrowser((await configApi.browserSettings()).settings);
      if (id === readId) attached.value.browser = browser;
    }
  } catch (e) { if (id === readId) sourceError.value = (e as Error).message; }
  finally { if (id === readId) loading.value = false; }
}
async function loadPlan(file?: File) {
  const id = ++readId;
  imported.value = undefined;
  sourceError.value = '';
  fileName.value = file?.name ?? '';
  loading.value = false;
  invalidate();
  if (!desktop || (!file && !(source.value === 'profile' && profileId.value))) return;
  loading.value = true;
  try {
    if (file && file.size > 192 * 1024) throw Error();
    const raw = file ? JSON.parse((await file.text()).replace(/^\uFEFF/, '')) : (await profileApi.get(profileId.value)).profile;
    if (id !== readId) return;
    const { config, environment } = raw && 'config' in raw ? raw : { config: raw };
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    if (bytes(config) > 128 * 1024 || (environment !== undefined && (environment?.version !== 1 || bytes(environment) > 32768))) throw Error();
    validate(config);
    if (environment?.browser && !Array.isArray(environment.browser.presets)) throw Error();
    imported.value = environment === undefined ? { config } : { config, environment };
  } catch {
    if (id === readId) sourceError.value = file ? '无法读取文件。请选择不超过 192 KiB 的完整方案或纯模型表（JSON）。' : '读取方案失败，请重新选择。';
  } finally { if (id === readId) loading.value = false; }
}
function readFile() {
  const file = input.value.files?.[0];
  input.value.value = '';
  if (file) void loadPlan(file);
}
watch(() => route.query.profile, id => {
  if (typeof id === 'string' && id) { source.value = 'profile'; profileId.value = id; }
}, { immediate: true });
watch([source, profileId], () => loadPlan(), { immediate: true });

function run<T>(action: string, data: object = {}) {
  return invoke<T>('project_deployment', { payload: { action, project: project.value, ...data } });
}

// 切换工作范围或离页时，之前的异步回执不再影响新目录或共享草稿。
let scopeEpoch = 0;
async function perform(label: string, fn: (active: () => boolean) => Promise<void>, target = error, restore = false) {
  if (!desktop || (!restore && locked.value)) return;
  const epoch = scopeEpoch;
  const active = () => epoch === scopeEpoch;
  busy.value = label; target.value = '';
  try { await fn(active); }
  catch (e) {
    if (active()) target.value = typeof e === 'string' ? e : `${label}失败，请检查项目后重试。`;
  } finally { if (active()) busy.value = ''; }
}

async function loadHistory(active: () => boolean) {
  historyError.value = '';
  try {
    const result = await run<{ records: RecordRow[] }>('history');
    if (active()) history.value = result.records;
  } catch { if (active()) historyError.value = '记录读取失败，请刷新重试。'; }
}

function resetProject(path: string) {
  invalidate();
  directoryError.value = historyError.value = '';
  project.value = candidate.value = path;
  current.value = disk.value = options.value = undefined;
  history.value = []; verification.value = null;
  verifyKey.value++;
}

async function readProject(path: string, active: () => boolean) {
  if (!isLocalPath(path)) throw '请填写本机项目的绝对路径，不支持网络目录、根目录或相对路径。';
  resetProject(path);
  const records = loadHistory(active);
  try {
    const [state, data] = await Promise.all([
      run<Inspection>('inspect'), run<ProjectData>('readProject')
    ]);
    if (!active()) return;
    if (!state.projectRevision || state.projectRevision !== data.projectRevision) {
      throw '读取期间项目已变化，未使用旧数据。请重新读取。';
    }
    current.value = state; disk.value = data; options.value = optionsFor(state);
  } finally { await records; }
}

watch(() => store.scopeId, scope => {
  scopeEpoch++;
  resetProject('');
  bound.value = bindingIssue.value = '';
  void perform('读取绑定', async active => {
    const path = await invoke<string | null>('bound_project_directory', { scope });
    if (!active() || !path) return;
    bound.value = path;
    try { await readProject(path, active); }
    catch (e) { if (active()) directoryError.value = typeof e === 'string' ? e : '绑定目录读取失败，请重新选择。'; }
  }, bindingIssue, true);
}, { immediate: true });
onBeforeUnmount(() => { scopeEpoch++; readId++; });

function choose(pick: boolean) {
  return perform('读取项目', async active => {
    const path = pick ? await invoke<string | null>('pick_project') : candidate.value.trim();
    if (active() && path) await readProject(path, active);
  }, directoryError);
}

function bindDirectory(remove = false) {
  if (!remove && (!disk.value || pendingPath.value)) return;
  return perform(remove ? '解除绑定' : '绑定目录', async active => {
    const path = await invoke<string | null>('bind_project_directory', {
      scope: store.scopeId, project: remove ? null : project.value
    });
    if (!active()) return;
    if (remove ? path !== null : !path) throw '绑定状态不明确，请重新打开项目接入页。';
    invalidate();
    bound.value = path ?? '';
    store.toast(remove ? '已解除绑定，未删除任何项目文件。' : `已将目录绑定到${scopeLabel.value}。`, 'success');
    if (path && path !== project.value) await readProject(path, active);
  }, bindingIssue);
}

function quickStart() {
  if (!options.value || locked.value) return;
  options.value = { ...options.value, initialize: true, associate: true, autopilot: true, execution: false };
}

function importDraft(saveAs = false) {
  const before = store.doc, environment = store.environment;
  if (!disk.value?.config || editing.value || pendingPath.value) return;
  return perform('同步项目', async active => {
    await checkBinding(active);
    if (!active() || !project.value) return;
    // 若上次提交遭遇并发冲突，不能再把预览时的旧项目内容当作最新版本。
    if (error.value) await readProject(project.value, active);
    if (!active()) return;
    const data = disk.value;
    if (!data?.config) throw '项目已无可同步的模型表。';
    if (store.dirty || store.conflict) {
      try {
        await ElMessageBox.confirm('项目模型与环境将替换未保存的客户端草稿，不会修改项目文件。要保留修改，请先另存草稿。',
          '替换当前草稿？', { type: 'warning', confirmButtonText: '替换为项目内容', cancelButtonText: '保留草稿', closeOnClickModal: false });
      } catch { return; }
    }
    if (!active()) return;
    const latest = await run<ProjectData>('readProject');
    if (!active()) return;
    if (latest.projectRevision !== data.projectRevision) {
      await readProject(project.value, active);
      throw '项目已变化，已重新读取，未替换草稿。请核对后再同步。';
    }
    if (store.busy || store.doc !== before || store.environment !== environment || editing.value || data !== disk.value) {
      throw '编辑内容已变化，请重新核对。';
    }
    store.importProjectDraft(data.config, data.environment, project.value, data.projectRevision);
    source.value = 'draft'; sourceError.value = ''; attached.value = { version: 1 };
    store.toast('项目模型与环境已同步到客户端草稿，未修改任何项目文件。', 'success');
    if (saveAs) saveDialog.value?.open('draft');
  }, directoryError);
}

// 已绑定目录在读取后被移动或替换时，停止写入，要求重新选择。
async function checkBinding(active: () => boolean) {
  if (!isBound.value) return;
  try {
    const path = await invoke<string | null>('bound_project_directory', { scope: store.scopeId });
    if (sameDirectory(path, project.value)) return;
  } catch { /* 与绑定变化一并处理，不继续使用上一次的目录。 */ }
  if (active()) {
    bound.value = ''; resetProject('');
    bindingIssue.value = '目录绑定已变化或失效，请重新选择并绑定项目。';
  }
}

function prepare(record = '') {
  if (!project.value || pendingPath.value || (!record && !canPreview.value)) return;
  return perform('生成预览', async active => {
    invalidate();
    const id = generation;
    await nextTick();
    review.value?.focus({ preventScroll: true });
    review.value?.scrollIntoView({ block: 'nearest' });
    await checkBinding(active);
    if (!active() || generation !== id) return;
    const result = record ? await run<Preview>('rollbackPreview', { record })
      : await run<Preview>('preview', { ...plan.value, options: options.value, baseRevision: baseRevision.value });
    if (!active() || id !== generation) return;
    rollbackId.value = record; preview.value = result;
  });
}

function confirmChanges() {
  const pending = preview.value, record = rollbackId.value;
  if (!pending?.revision || !changed.value || pendingPath.value || (!record && !canPreview.value)
      || (needsConsent.value && !dispatchConfirmed.value)) return;
  return perform(record ? '回滚并核验' : '写入并核验', async active => {
    await checkBinding(active);
    if (!active() || pending !== preview.value) return;
    const approval = { confirm: true, revision: pending.revision, confirmExecution: dispatchConfirmed.value };
    const origin = isProjectDraft.value ? store.projectOrigin : null;
    const id = sourceGeneration;
    const desired = record ? undefined : JSON.parse(JSON.stringify({ ...plan.value, options: options.value, baseRevision: baseRevision.value }));
    preview.value = undefined; dispatchConfirmed.value = false;
    const result = record ? await run<Receipt>('rollback', { record, ...approval })
      : await run<Receipt>('apply', { ...desired, ...approval });
    if (!active()) return;
    if (result.verified !== true) throw '未通过文件核验，请重新读取并检查历史记录，不要重复提交。';
    try {
      await readProject(project.value, active);
      if (!active()) return;
      if (!record) {
        if (!matchesWrite(desired, disk.value, desired.options, current.value)) {
          throw '写入后项目内容已变化，未更新草稿来源。请重新读取并核对，不要重复写入。';
        }
        if (origin && id === sourceGeneration && store.projectOrigin === origin) {
          store.acknowledgeProject(origin.project, disk.value.projectRevision);
        }
      }
    } catch (e) {
      if (active()) error.value = typeof e === 'string' ? e : '文件已写入，但项目回读失败。请刷新，不要重复提交。';
    } finally {
      if (active()) { receipt.value = result; rollbackId.value = record; }
    }
  });
}
</script>

<template>
  <section class="df-page deploy">
    <header class="df-heading">
      <div><h1>项目接入</h1><p>只操作本机目录。主机档案用于区分配置，不会连接远程电脑。</p></div>
      <span v-if="busy" role="status">{{ busy }}中…</span>
    </header>
    <el-alert v-if="!desktop" type="info" title="请在桌面客户端选择本机目录，读取、写入或回滚项目。" :closable="false" />
    <template v-else>
      <section class="df-panel block">
        <div class="line between">
          <h2><label for="local-project">本机项目目录</label></h2>
          <span class="scope">绑定范围：{{ scopeLabel }}</span>
        </div>
        <form class="path df-actions" @submit.prevent="choose(false)">
          <el-input id="local-project" v-model="candidate" :disabled="locked" clearable placeholder="输入本机绝对路径，例如 D:\Projects\demo" />
          <el-button :disabled="locked" :icon="FolderOpened" @click="choose(true)">选择目录</el-button>
          <el-button :type="pendingPath ? 'primary' : 'default'" native-type="submit" :icon="Refresh" :disabled="locked || !candidate.trim()">
            {{ pendingPath || !project ? '读取目录' : '重新读取' }}
          </el-button>
        </form>
        <div class="line between">
          <p v-if="bound">已绑定：<code>{{ bound }}</code></p>
          <p v-else>未绑定。绑定后，打开此页或切回该范围时会自动读取项目。</p>
          <div class="df-actions">
            <el-button v-if="disk && !pendingPath && !isBound" :disabled="locked" type="primary" plain @click="bindDirectory()">
              {{ bound ? '改绑当前目录' : '绑定当前目录' }}
            </el-button>
            <el-button v-if="bound || bindingIssue" :disabled="locked" text @click="bindDirectory(true)">解除绑定</el-button>
          </div>
        </div>
        <p v-if="bindingIssue" class="risk" role="alert">{{ bindingIssue }}</p>
        <p v-if="directoryError" class="danger" role="alert">{{ directoryError }}</p>
        <p v-if="bound && project && !isBound && !pendingPath" class="risk">本次操作针对输入框中的目录，与已绑定目录不同。</p>
        <p v-if="pendingPath">请先读取输入的目录。选择、读取和解除绑定均不修改项目文件。</p>
        <p v-else-if="!project && !busy">选择项目根目录，查看已有模型和路由；也可以用草稿或已存方案接入新项目。</p>
        <div v-else-if="disk && current" class="project-summary">
          <div class="line between">
            <div class="line">
              <h2>项目现状</h2>
              <el-tag :type="routeState.tone" effect="light">{{ routeState.text }}</el-tag>
              <span>{{ current.initialized ? '已初始化' : '未初始化' }}</span>
            </div>
            <div v-if="disk.config" class="df-actions">
              <el-button :disabled="locked || editing" type="primary" plain @click="importDraft()">同步到草稿</el-button>
              <el-button :disabled="locked || editing" @click="importDraft(true)">同步并另存为方案</el-button>
            </div>
          </div>
          <div v-if="disk.config" class="line">
            <strong>当前方案：{{ disk.config.presets[disk.config.active_preset]?.label || disk.config.active_preset }}</strong>
            <code>{{ disk.config.active_preset }}</code>
            <span>{{ Object.keys(disk.config.models).length }} 个模型，{{ Object.keys(disk.config.scenarios).length }} 个场景</span>
            <span>{{ describeEnvironment(disk.environment) }}</span>
          </div>
          <strong v-else>项目尚无模型表，写入时将新增。</strong>
          <p>{{ disk.config ? '模型文件' : '拟新增文件' }}：<code>{{ disk.modelFile || '未指定' }}</code></p>
          <p v-if="editing" class="risk" role="alert">还有未保存的编辑内容，请先在源码编辑器（JSON）或原页面保存或撤销，再同步或使用草稿。</p>
          <p v-else-if="disk.config">同步只替换客户端草稿，不写入磁盘。可以在模型配置页继续编辑。</p>
        </div>
      </section>

      <template v-if="project && !pendingPath">
        <div v-if="options && current" class="df-panel columns">
          <section class="block">
            <div class="line between">
              <h2>写入来源</h2>
              <el-button v-if="source === 'draft' && store.doc && (store.dirty || store.projectOrigin)"
                         :disabled="locked || editing" link type="primary" @click="saveDialog?.open('draft')">另存草稿</el-button>
            </div>
            <el-radio-group v-model="source" :disabled="locked" aria-label="方案来源">
              <el-radio-button value="draft">当前草稿</el-radio-button>
              <el-radio-button value="profile">已存方案</el-radio-button>
              <el-radio-button value="file">本机文件</el-radio-button>
            </el-radio-group>
            <p v-if="source === 'draft'">
              {{ store.projectOrigin ? `草稿来自项目：${store.projectOrigin.project}` : store.versionId || scopeLabel }}
            </p>
            <div v-if="source === 'draft' && !store.portableDraft" class="line">
              <el-checkbox :disabled="locked" :model-value="!!attached.dsh" @change="includeLocal('dsh',!!$event)">DSH 期望值</el-checkbox>
              <el-checkbox :disabled="locked" :model-value="!!attached.browser" @change="includeLocal('browser',!!$event)">浏览器预设与场景</el-checkbox>
            </div>
            <div v-if="source === 'profile'" class="line">
              <el-select v-model="profileId" filterable placeholder="按方案名称或编号搜索" aria-label="已存方案" :disabled="locked">
                <el-option v-for="item in store.profiles" :key="item.id" :label="`${item.name} · ${item.id}`" :value="item.id" />
              </el-select>
              <el-button :icon="Refresh" :disabled="locked" aria-label="重新读取方案" title="重新读取方案" @click="loadPlan()" />
            </div>
            <div v-else-if="source==='file'" class="line">
              <input ref="input" hidden type="file" accept=".json,application/json" @change="readFile" />
              <el-button :icon="Upload" :disabled="locked" @click="input?.click()">选择文件</el-button>
              <span>{{ fileName || '完整方案或纯模型表（JSON）' }}</span>
            </div>
            <p v-if="sourceError" class="danger" role="alert">{{ sourceError }} <el-button v-if="source==='draft'" link @click="sourceError=''">关闭</el-button></p>
            <p v-else-if="!plan">{{ loading ? '正在读取…' : '请先载入方案或草稿。' }}</p>
            <template v-else>
              <div class="facts">
                <strong>活动方案：{{ plan.config.presets[plan.config.active_preset]?.label || plan.config.active_preset || '未选择' }}</strong>
                <span>{{ Object.keys(plan.config.models).length }} 个模型，{{ Object.keys(plan.config.scenarios).length }} 个场景</span>
              </div>
              <p>{{ plan.environment ? `${describeEnvironment(plan.environment)}。将整体覆盖项目环境。` : '仅写入模型和接入选项，保留项目原有环境。' }}</p>
            </template>
          </section>
          <section class="block">
            <div class="line between">
              <h2>接入选项</h2>
              <el-button v-if="!current.initialized" :disabled="locked" plain type="primary" @click="quickStart">新项目快速接入</el-button>
            </div>
            <div class="options">
              <el-checkbox v-model="options.initialize" :disabled="locked">初始化并补齐模板</el-checkbox>
              <el-checkbox v-model="options.associate" :disabled="locked">关联项目模型</el-checkbox>
              <el-checkbox v-model="options.worktree" :disabled="locked">独立工作区</el-checkbox>
              <el-input v-model.trim="options.branch" aria-label="集成分支" :disabled="locked"><template #prefix>集成分支</template></el-input>
              <el-checkbox v-model="options.autopilot" :disabled="locked || options.execution">自驱调度</el-checkbox>
              <el-checkbox v-model="options.execution" :disabled="locked || (!options.autopilot && !options.execution)">允许自动派发</el-checkbox>
            </div>
            <p v-if="!options.branch.trim()" class="danger" role="alert">请填写集成分支。</p>
            <p v-if="options.execution" class="risk">允许自动派发后，调度器可实际执行任务。关闭调度前，请先关闭自动派发。</p>
            <p v-else>只读调度与自动派发不同。启用自驱调度并关联模型后可解析路由，不会自动执行任务。</p>
            <p v-if="!current.initialized">快速接入会勾选初始化、关联模型和自驱调度，关闭自动派发。可继续调整。</p>
          </section>
        </div>

        <section ref="review" class="df-panel block review" tabindex="-1" aria-label="项目变更">
          <div class="line between">
            <h2>{{ rollbackId ? '回滚' : '项目变更' }}{{ receipt ? '结果' : '预览' }}</h2>
            <el-button :type="preview ? 'default' : 'primary'" :disabled="locked || !canPreview" @click="prepare()">预览部署变更</el-button>
          </div>
          <el-alert v-if="error" type="error" :title="error" :closable="false" />
          <div v-if="stale" class="risk" role="alert">
            修订冲突：项目与草稿读取时的版本不同，不能直接覆盖。请先另存草稿，再从项目重新同步或选择已存方案。
          </div>
          <div v-if="error || stale" class="df-actions">
            <el-button :disabled="locked" :icon="Refresh" @click="choose(false)">重新读取项目</el-button>
            <el-button v-if="disk?.config" :disabled="locked || editing" @click="importDraft()">从项目重新同步</el-button>
          </div>
          <p v-if="rollbackId">回滚记录：<code>{{ rollbackId }}</code></p>
          <div v-if="receipt" role="status" class="result">
            <strong :class="{ incomplete: error }">{{ rollbackId ? '已回滚' : '已写入' }}，{{ error ? '回读异常，请先复核。' : '文件核验通过。' }}</strong>
            <el-tag :type="routeState.tone">{{ routeState.text }}</el-tag>
            <p>新记录：<code>{{ receipt.record }}</code></p>
            <p v-if="rollbackId">草稿未随回滚更改。如需继续编辑，请从项目重新同步。</p>
          </div>
          <template v-if="changes">
            <p v-if="preview">目标：<code>{{ project }}</code></p>
            <ProjectDiffPanel :files="changes.files" :diff="preview?.diff" :rollback="!!rollbackId" />
            <template v-if="preview">
              <p v-for="warning in preview.warnings" :key="warning" class="risk">{{ warning }}</p>
              <p v-if="rollbackId && changed" class="risk">恢复旧版本可能覆盖当前修改或删除新增文件。不会回滚本机全局设置。</p>
              <el-checkbox v-if="changed && needsConsent" v-model="dispatchConfirmed" :disabled="locked">我确认允许此项目自动派发并执行任务</el-checkbox>
              <div class="df-actions">
                <el-button v-if="changed" :type="rollbackId ? 'danger' : 'primary'" :disabled="locked || (needsConsent && !dispatchConfirmed)" @click="confirmChanges">
                  {{ rollbackId ? '确认回滚并验证' : '确认写入项目并验证' }}
                </el-button>
                <el-button :disabled="locked" @click="invalidate">取消预览</el-button>
              </div>
            </template>
          </template>
          <p v-else-if="!error && !stale" role="status">
            {{ busy ? `${busy}中…` : '预览不会写入。确认后将备份变更文件，并重新读取项目核验路由，不会自动调用模型。' }}
          </p>
        </section>
        <ProjectVerification :key="project" :project="project" :refresh-key="verifyKey" @state="verification = $event" />
        <DeployHostSettings v-if="hostEnvironment" :key="verifyKey" :environment="hostEnvironment" />
        <section class="df-panel block">
          <div class="line between">
            <h2>项目记录</h2>
            <el-button :icon="Refresh" :disabled="locked" @click="perform('读取记录', loadHistory)">刷新记录</el-button>
          </div>
          <p v-if="historyError" class="danger" role="alert">{{ historyError }}</p>
          <p v-else-if="!history.length && !busy">该目录暂无部署记录。</p>
          <div v-for="row in history" :key="row.id" class="line record">
            <span>{{ row.kind === 'rollback' ? '回滚' : '写入' }} · {{ new Date(row.time).toLocaleString('zh-CN') }}</span>
            <code>{{ row.id }}</code>
            <el-button :disabled="locked" @click="prepare(row.id)">预览回滚</el-button>
          </div>
        </section>
      </template>
      <SaveProfileDialog ref="saveDialog" />
    </template>
  </section>
</template>

<style scoped>
.deploy { color: var(--df-ink); font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
.block { padding: clamp(14px, 2vw, 22px); display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.columns { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); container-type: inline-size; }
.columns .block + .block { border-inline-start: 1px solid var(--df-line); }
.options { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 162px), 1fr)); gap: 4px 12px; }
h2 { font-size: 16px; font-weight: 650; }
p, .scope, .project-summary .line > span:not(.el-tag) { color: var(--df-muted); font-size: 13px; }
.line, .facts, .result { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-width: 0; }
.between { justify-content: space-between; }
.path .el-input { flex: 1 1 330px; min-width: 0; }
.line .el-select { min-width: 0; flex: 1; }
.el-checkbox { margin-right: 0; white-space: normal; height: auto; min-height: 34px; }
.project-summary { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; border-top: 1px solid var(--df-line); padding-top: 12px; }
.facts { background: var(--df-soft); border-radius: 8px; padding: 10px 14px; gap: 4px 16px; font-variant-numeric: tabular-nums; }
.facts span, .record code { color: var(--df-muted); font-size: 13px; }
.record { border-top: 1px solid var(--df-line); padding: 9px 0; }
.record code { flex: 1 1 200px; }
code { font-size: 13px; min-width: 0; white-space: pre-wrap; user-select: text; }
.review:focus-visible { outline: 2px solid var(--df-accent); outline-offset: 2px; }
.danger { color: var(--df-danger); }
.result strong { color: var(--df-good); }
.result .incomplete { color: var(--df-amber); }
.risk { padding: 8px 12px; color: var(--df-amber); background: var(--df-amber-bg); border-radius: 6px; }
@container (max-width: 800px) {
  .columns .block { grid-column: 1 / -1; }
  .columns .block + .block { border-inline-start: 0; border-top: 1px solid var(--df-line); }
}
</style>
