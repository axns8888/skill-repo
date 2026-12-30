<script>
// 切换页面再回来时，仍需区分本机状态和配置页快照。
const snapshots = new WeakSet();
</script>

<script setup>
import { useLocalDraft } from '@/lib/local-draft';
import { useConfigStore } from '@/stores/config';
import { useJsonEditor } from '@/stores/editor';
import SaveProfileDialog from '@/components/SaveProfileDialog.vue';
import TemplateUpgrade from '@/components/TemplateUpgrade.vue';
import ProfileLocation from '@/components/ProfileLocation.vue';
import { computed, ref, toRaw, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { onBeforeRouteLeave } from 'vue-router';
import { ElMessageBox } from 'element-plus';
import { parse as parseDoc, inspect as inspectDoc } from '../lib/config-engine.js';

const props = defineProps({ doc: Object, state: Object, dirty: Boolean, loading: Boolean, api: Object, notify: Function });
const emit = defineEmits(['replace', 'loaded']);
const store = useConfigStore();
const snapshot = computed(() => !store.portableDraft && snapshots.has(toRaw(props.state)));
const source = computed(() => JSON.stringify(props.doc, null, 2));
const editor = useJsonEditor();
const version = computed(() => editor.profile?.id.includes('+'));
const { raw, stale } = storeToRefs(editor);
const saver = ref(null);
function saveJson() { if (!disabled.value && !check.value.error) saver.value?.open('editor', editor.profile ?? undefined); else if (check.value.error) props.notify(check.value.error, 'error'); }
const edited = computed(() => raw.value !== source.value);

const pending = ref('');
const disabled = computed(() => props.loading || !!pending.value);
const fileInput = ref(null);
const liveOpen = ref(false);
const url = ref('http://127.0.0.1:19321/');
const token = ref('');
const liveError = ref('');
watch(() => store.portableDraft, () => { liveOpen.value = false; token.value = ''; });
const backups = computed(() => props.state?.backups ?? []);
const size = computed(() => (new TextEncoder().encode(raw.value).length / 1024).toFixed(1));

const check = computed(() => {
  try {
    const doc = parseDoc(raw.value);
    const report = inspectDoc(doc);
    return { doc, report, warnings: report.presets.filter(p => !p.ready) };
  } catch (error) { return { error: error.message }; }
});

async function confirmChange(title, message, action) {
  try {
    await ElMessageBox.confirm(message, title, {
      type: 'warning', confirmButtonText: action, cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger', closeOnClickModal: false
    });
    return true;
  } catch { return false; }
}

onBeforeRouteLeave(() => !pending.value);

async function discard() {
  if (!editor.unsaved || await confirmChange('放弃编辑？', '用当前草稿重新填充编辑器，不改变已保存的配置。', '放弃编辑')) editor.clear();
}

async function applyRaw() {
  const scope = store.portableDraft;
  if (!check.value.doc || disabled.value) return;
  if (stale.value && !await confirmChange('草稿已更新', '继续应用会覆盖其他操作刚刚载入的草稿。', '覆盖草稿')) return;
  if (scope !== store.portableDraft) return;
  emit('replace', check.value.doc);
  editor.clear();
  props.notify(scope ? '已应用到草稿，尚未保存版本。' : '已应用到草稿，请在顶栏保存配置。', 'success');
}

function exportDraft() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([source.value + '\n'], { type: 'application/json;charset=utf-8' }));
  a.download = 'model-routing.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function loadState(next) {
  if (store.portableDraft) return;
  editor.clear();
  emit('loaded', next);
}

async function writeConfig(action, origin, write) {
  if (store.portableDraft || disabled.value || snapshot.value || (action === '恢复备份' && origin.startsWith('project-'))) return;
  const loss = edited.value || props.dirty ? '未保存的草稿和编辑内容会丢失。' : '';
  const message = `来源：${origin}。将直接覆盖本机配置 ${props.state.file}，旧文件会自动备份。${loss}`;
  if (!await confirmChange(action + '？', message, '确认覆盖') || store.portableDraft || disabled.value) return;
  pending.value = action;
  let written = false;
  try {
    await write();
    written = true;
    // 桌面端写入只返回精简状态，需重新读取项目和校验详情。
    if (store.portableDraft) return;
    loadState(await props.api.load());
    props.notify(action + '成功，旧配置已备份。', 'success');
  } catch (error) {
    props.notify(action + (written ? '已完成，但刷新失败，请重新加载：' : '失败：') + error.message, 'error');
  } finally { pending.value = ''; }
}

async function importFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (store.portableDraft || !file || disabled.value) return;
  const revision = props.state.revision;
  try {
    if (file.size > 128 * 1024) throw Error('文件大小不能超过 128 KiB');
    const doc = parseDoc(await file.text());
    const report = inspectDoc(doc);
    const origin = `${file.name}（${report.models.length} 个模型，${report.scenarios.length} 个场景，${report.presets.length} 个方案）`;
    await writeConfig('导入模型表', origin, () => props.api.save(doc, revision));
  } catch (error) { props.notify('导入失败：' + error.message, 'error'); }
}

async function copySnapshot() {
  if (store.portableDraft || disabled.value || !snapshot.value) return;
  const doc = check.value.doc;
  pending.value = '复制快照';
  try {
    const local = await props.api.load();
    if (store.portableDraft) return;
    emit('loaded', local);
    emit('replace', doc);
    props.notify('已返回本机项目，快照中的模型表已复制到草稿，尚未保存。', 'success');
  } catch (error) { props.notify(error.message, 'error'); }
  finally { pending.value = ''; }
}

async function fetchLive() {
  if (store.portableDraft || disabled.value) return;
  liveError.value = '';
  try {
    const address = new URL(url.value.trim());
    if (address.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(address.hostname)) throw Error('仅支持本机回环地址。');
    if (!token.value.trim()) throw Error('请输入配置页令牌。');
    if ((edited.value || props.dirty) && !await confirmChange('用快照替换当前草稿？', '未保存的草稿和编辑内容会丢失。本机文件与原配置页均不会被修改。', '读取并替换')) return;
    if (store.portableDraft || !liveOpen.value) return;
    pending.value = '读取快照';
    const next = await props.api.liveSnapshot(address.href, token.value.trim());
    if (store.portableDraft || !liveOpen.value) return;
    snapshots.add(next);
    loadState(next);
    liveOpen.value = false;
    props.notify('已读取配置与项目状态，未修改本机文件或原配置页。', 'success');
  } catch (error) { liveError.value = error.message; }
  finally { pending.value = ''; }
}
useLocalDraft(computed(() => editor.unsaved), { name: '配置编辑器', save: saveJson }, true);
</script>

<template>
  <div class="df-page advanced">
    <div class="df-heading">
      <div>
        <h1>导入与编辑</h1>
        <p v-if="store.portableDraft">可编辑源码并保存版本。导入、快照和恢复仅限本机工作副本。</p>
        <p v-else>直接保存编辑器中的 JSON 为独立方案，不必选文件。导入模型表则会替换本机配置。</p>
      </div>
      <div class="df-actions">
        <el-button icon="Promotion" :disabled="disabled || edited" @click="$router.push('/deploy')">项目接入</el-button>
        <el-button v-if="!store.portableDraft" icon="Upload" :disabled="disabled || snapshot" @click="fileInput.click()">导入模型表</el-button>
        <el-button type="primary" icon="FolderAdd" :disabled="disabled || !!check.error" @click="saveJson">{{ store.portableDraft ? '保存项目版本' : version ? '保存版本' : editor.profile ? '保存到方案' : '保存为方案' }}</el-button>
        <input ref="fileInput" type="file" accept=".json,application/json" hidden @change="importFile" />
      </div>
    </div>
    <SaveProfileDialog ref="saver"/>
    <TemplateUpgrade :disabled="!!disabled || snapshot"/>
    <section v-if="editor.profile" class="df-panel bound-profile">
      <div class="row"><strong>{{ editor.profile.name }} · {{ editor.unsaved?'有修改未保存':'已保存为方案' }}</strong><div class="df-actions"><el-button v-if="!store.portableDraft && !version" @click="saver.open('editor')" :disabled="disabled || !!check.error" icon="CopyDocument">另存新方案</el-button><el-button @click="$router.push('/profiles')">查看方案库</el-button></div></div>
      <el-alert v-if="version && !store.portableDraft" type="info" :closable="false" title="请先切换到对应主机和项目，再打开该版本编辑并保存。"/>
      <ProfileLocation :id="editor.profile.id" :path="editor.profile.file"/>
    </section>
    <el-alert v-if="snapshot" type="warning" title="正在查看配置页快照。顶栏重新加载后可返回本机配置，继续导入或恢复。" :closable="false" show-icon />
    <div class="workspace df-panel">
      <section class="editor">
        <div class="row">
          <h2>配置源码 <span class="format">JSON</span></h2>
          <el-button text icon="RefreshLeft" :disabled="!editor.hasBuffer || disabled" @click="discard">{{ editor.profile ? '返回模型草稿' : '放弃编辑' }}</el-button>
        </div>
        <el-input v-model="raw" type="textarea" aria-label="模型表源码" spellcheck="false" resize="vertical" :readonly="disabled || snapshot" />
        <div class="row editor-status">
          <span :class="{ changed: edited }">{{ editor.unsaved ? '已保留在本次会话，尚未存为方案' : edited ? '已存为方案，未应用到草稿' : '与草稿一致' }}</span>
          <span>{{ raw.split('\n').length }} 行 · {{ size }} / 128 KiB</span>
        </div>
      </section>
      <aside class="inspector">
        <div class="row">
          <h2>实时校验</h2>
          <span class="verdict" :class="{ invalid: check.error }">{{ check.error ? '未通过' : '结构正确' }}</span>
        </div>
        <div aria-live="polite">
          <p v-if="check.error" class="invalid">{{ check.error }}</p>
          <template v-else>
            <dl>
              <div><dt>模型</dt><dd>{{ check.report.models.length }}</dd></div>
              <div><dt>场景</dt><dd>{{ check.report.scenarios.length }}</dd></div>
              <div><dt>可用方案 / 总数</dt><dd>{{ check.report.presets.length - check.warnings.length }} / {{ check.report.presets.length }}</dd></div>
            </dl>
            <div class="active"><span>当前方案</span><strong>{{ check.report.active_preset }}</strong></div>
            <details v-if="check.warnings.length" class="warnings">
              <summary>{{ check.warnings.length }} 个方案不可用</summary>
              <p v-for="item in check.warnings" :key="item.id">{{ item.label }}：{{ item.reason }}</p>
            </details>
          </template>
        </div>
        <div class="apply">
          <p v-if="stale" class="changed">草稿已更新，请核对后再应用。</p>
          <p v-else-if="store.portableDraft">保存后，模型草稿将更新为左侧源码。</p>
          <p v-else>“保存为方案”使用左侧原文；下方操作针对模型草稿。</p>
          <el-button v-if="snapshot" type="primary" icon="CopyDocument" :disabled="disabled || !!check.error" @click="copySnapshot">复制到本机草稿</el-button>
          <el-button v-else type="primary" icon="Check" :disabled="!edited || !!check.error || disabled" @click="applyRaw">应用到草稿</el-button>
          <el-button icon="Download" :disabled="disabled" @click="exportDraft">导出草稿</el-button>
        </div>
      </aside>
    </div>
    <section v-if="!store.portableDraft && !snapshot" class="df-panel history">
      <div class="row">
        <h2>备份与恢复 <span class="count">{{ backups.length }}</span></h2>
        <span class="revision">当前版本 <code :title="state.revision">{{ state.revision?.slice(0, 12) }}</code></span>
      </div>
      <p>本机目录：{{ state.dataDir }}</p>
      <ul v-if="backups.length" aria-label="备份文件">
        <li v-for="name in backups" :key="name" class="row">
          <code>{{ name }}</code>
          <span v-if="name.startsWith('project-')" class="revision">目标项目备份 · 不可恢复到本机</span>
          <el-button v-else link type="primary" :disabled="disabled" :aria-label="'恢复备份 ' + name" @click="writeConfig('恢复备份', name, () => api.restoreBackup(name))">恢复此版本</el-button>
        </li>
      </ul>
      <p v-else class="empty">还没有备份。保存配置时会自动备份旧版本。</p>
      <div class="row reset">
        <div>
          <strong>初始基线 <code :title="state.baselineRevision">{{ state.baselineRevision?.slice(0, 12) }}</code></strong>
          <p>恢复会覆盖本机文件，未保存的修改不会进入备份。</p>
        </div>
        <el-button type="danger" plain :disabled="disabled" @click="writeConfig('恢复初始基线', '初始基线', () => api.resetBaseline())">恢复初始基线</el-button>
      </div>
    </section>
    <el-dialog v-model="liveOpen" title="读取本机配置页" width="500px" append-to-body :close-on-click-modal="false" :show-close="!pending" :close-on-press-escape="!pending" @closed="token = ''; liveError = ''">
      <p class="snapshot-note">读取配置和项目状态，替换客户端当前视图。不写入原配置页或本机文件。</p>
      <el-form label-position="top" :disabled="disabled" @submit.prevent="fetchLive">
        <el-form-item label="配置页地址"><el-input v-model="url" placeholder="http://127.0.0.1:19321/" /></el-form-item>
        <el-form-item label="页面令牌"><el-input v-model="token" type="password" show-password autocomplete="off" placeholder="配置页源码中的令牌（TOKEN）" /></el-form-item>
        <el-alert v-if="liveError" :title="liveError" type="error" :closable="false" />
        <div class="df-actions dialog-buttons">
          <el-button @click="liveOpen = false">取消</el-button>
          <el-button native-type="submit" type="primary" icon="Connection" :loading="!!pending">读取快照</el-button>
        </div>
      </el-form>
    </el-dialog>
  </div>
</template>

<style scoped>
.bound-profile{padding:14px 18px;display:grid;gap:10px}
.advanced { min-width: 0; font-size: 14px; color: var(--df-ink); }
.advanced h2 { margin: 0; font-size: 16px; font-weight: 600; }
.advanced p, .snapshot-note { font-size: 13px; line-height: 1.65; color: var(--df-muted); overflow-wrap: anywhere; }
.advanced section p, .inspector p { margin: 6px 0 0; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.workspace { display: grid; grid-template-columns: minmax(0, 1fr) clamp(252px, 26%, 340px); }
.editor, .inspector, .history { padding: 20px; min-width: 0; }
.editor, .inspector { display: flex; flex-direction: column; gap: 14px; }
.editor > .row:first-child, .inspector > .row:first-child { min-height: 32px; }
.editor :deep(.el-textarea__inner) { height: clamp(318px, 42vh, 640px); min-height: 240px !important; padding: 15px 18px; border-radius: 8px; background: var(--df-soft); color: var(--df-ink); font: 14px/1.65 Consolas, monospace; tab-size: 2; }
.editor-status, .revision, .inspector dt { font-size: 13px; color: var(--df-muted); }
.format, .count, .verdict { display: inline-block; vertical-align: middle; background: var(--df-tint); color: var(--df-accent); border-radius: 6px; padding: 3px 8px; font-size: 13px; font-weight: 500; }
.format, .count, .revision code, .reset code { margin-left: 6px; }
.inspector { border-left: 1px solid var(--df-line); overflow-wrap: anywhere; }
.inspector dl { margin: 0; }
.inspector dl div { display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--df-line); }
.inspector dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
.active { margin-top: 16px; display: grid; gap: 5px; }
.active span { color: var(--df-muted); font-size: 13px; }
.warnings { margin-top: 12px; max-height: 160px; overflow: auto; }
.warnings summary { cursor: pointer; font-size: 13px; }
.advanced .changed, .warnings summary { color: var(--el-color-warning-dark-2); }
.advanced .invalid { color: var(--el-color-danger); }
.verdict.invalid { background: var(--el-color-danger-light-9); }
.apply { display: grid; gap: 10px; margin-top: auto; }
.apply .el-button { margin: 0; width: 100%; }
.history ul, .history .empty { margin: 16px 0; padding: 0; max-height: 280px; overflow: auto; }
.history .empty { text-align: center; background: var(--df-soft); padding: 16px; border-radius: 8px; }
.history li { padding: 10px 4px; border-top: 1px solid var(--df-line); flex-wrap: nowrap; }
.history code { font: 13px/1.6 Consolas, monospace; overflow-wrap: anywhere; }
.reset { border-top: 1px solid var(--df-line); padding-top: 16px; }
.snapshot-note { margin: 0 0 18px; }
.dialog-buttons { justify-content: flex-end; margin-top: 20px; }
</style>
