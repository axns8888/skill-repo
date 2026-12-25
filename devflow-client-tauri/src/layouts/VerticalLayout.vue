<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Fold, Expand, Moon, Sunny, Refresh, Download, Document, Files } from '@element-plus/icons-vue';
import { menuItems } from '@/router';
import { useConfigStore } from '@/stores/config';
import { templateKinds, templateFields } from '@/lib/template-engine';

const route = useRoute();
const router = useRouter();
const store = useConfigStore();
const collapse = ref(false);
const dark = ref(false);
const tabs = ref<string[]>(['/diagnostics']);
const showCompare = ref(false), showTemplate = ref(false), showUpgrade = ref(false), showInfo = ref(false);
const compareId = ref('');
const templateSource = ref('personal'), templateFilter = ref('all'), templatePreview = ref<any>(null), templateSelection = ref(new Set<string>()), templateBusy = ref(false);

const activeMenu = computed(() => route.path);
const sortedTabs = computed(() => menuItems.filter(m => tabs.value.includes(m.path)).map(m => m.path));
watch(activeMenu, () => { store.status.text = ''; });
const currentTitle = computed(() => menuItems.find(m => m.path === route.path)?.title ?? '项目配置中心');
function openTab(path: string) { if (!tabs.value.includes(path)) tabs.value.push(path); router.push(path); }
function toggleDark() { dark.value = !dark.value; document.documentElement.classList.toggle('dark', dark.value); }
async function reload() {
  if (store.dirty) { try { await ElMessageBox.confirm('重新加载会丢弃未保存草稿。继续？', '提示', { type: 'warning' }); } catch { return; } }
  await store.load();
}
async function exportDraft() {
  const text = store.dirty ? JSON.stringify(store.doc, null, 2) + '\n' : await (await fetch((window as any).__DEVFLOW_API__ ?? '')).text();
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' })); a.download = 'model-routing.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function templatePath(entry: any) { return entry.path.map((key: string, i: number) => { if (i === 1 && ['models','scenarios','presets'].includes(entry.path[0])) { const item = store.doc?.[entry.path[0] as keyof any]?.[key] ?? entry.incoming; return (item?.label ?? key) + ' (' + key + ')'; } return (templateFields as Record<string,string>)[key] ?? key; }).join(' / '); }
function templateValue(v: unknown) { if (v === undefined) return '未配置'; if (typeof v === 'boolean') return v ? '是' : '否'; if (Array.isArray(v) && v.every(x => typeof x === 'string')) return v.join('、'); return typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v); }
async function checkTemplate() {
  templateBusy.value = true;
  try { templatePreview.value = await store.templatePreview(templateSource.value); templateSelection.value = new Set(); }
  finally { templateBusy.value = false; }
}
function openTemplate() { showTemplate.value = true; checkTemplate(); }
function selectRecommended() { templateSelection.value = new Set((templatePreview.value?.entries ?? []).filter((e: any) => e.selectable && ['added','updated'].includes(e.kind)).map((e: any) => e.key)); }
async function applyTemplate(missingOnly = false) {
  const prev = templatePreview.value; if (!prev) return;
  const keys = missingOnly ? prev.entries.filter((e: any) => e.selectable && e.kind === 'added').map((e: any) => e.key) : [...templateSelection.value];
  await store.templateApply(prev, keys); if (!store.status.text.includes('失败')) showTemplate.value = false;
}
const filteredEntries = computed(() => (templatePreview.value?.entries ?? []).filter((e: any) => templateFilter.value === 'all' || e.kind === templateFilter.value));
const compareRows = computed(() => {
  if (!compareId.value || !store.doc?.presets[compareId.value]) return [];
  const target = store.doc.presets[compareId.value], active = store.doc.presets[store.doc.active_preset];
  return Object.keys(store.doc.scenarios).map(scene => ({ scene, active: active.scenarios?.[scene]?.tier ?? active.default.tier, target: target.scenarios?.[scene]?.tier ?? target.default.tier }));
});
async function copyUpgrade() { try { await navigator.clipboard.writeText(store.state?.upgradePrompt ?? ''); ElMessage.success('升级提示词已复制'); } catch { ElMessage.error('复制失败，请手动选择文本'); } }
function downloadUpgrade() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([(store.state?.upgradePrompt ?? '') + '\n'], { type: 'text/plain;charset=utf-8' })); a.download = '项目增量升级提示词.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }
</script>
<template>
  <el-container class="tk-shell">
    <el-aside class="tk-aside" :style="{ width: collapse ? '64px' : '220px' }">
      <div class="tk-logo"><span class="mark">D</span><span v-if="!collapse">Devflow 配置中心</span></div>
      <el-menu :default-active="activeMenu" :collapse="collapse" :collapse-transition="false" class="tk-menu" @select="openTab">
        <el-menu-item v-for="item in menuItems" :key="item.path" :index="item.path">
          <el-icon><component :is="item.icon" /></el-icon>
          <template #title>{{ item.title }}<span v-if="store.dirty && ['/models','/project','/scenes','/stages'].includes(item.path)" style="color:#e6a23c"> •</span></template>
        </el-menu-item>
      </el-menu>
      <div class="tk-aside-footer" v-if="!collapse">
        <div>活动方案 <strong>{{ store.activePreset }}</strong></div>
        <div>版本 <code>{{ (store.revision || '').slice(0, 12) }}</code></div>
        <div>本地服务模式</div>
      </div>
    </el-aside>
    <el-container>
      <el-header class="tk-header">
        <div class="tk-header-left">
          <el-button text :icon="collapse ? Expand : Fold" @click="collapse = !collapse" />
          <span class="tk-breadcrumb">项目配置 / {{ currentTitle }}</span>
        </div>
        <span class="tk-status"><span class="tk-dot" :class="{ dirty: store.dirty }" />{{ store.dirty ? '草稿未保存' : '已同步' }}</span>
        <span class="spacer" />
        <el-button size="small" @click="showInfo = true">配置说明</el-button>
        <el-button size="small" @click="openTemplate"><el-icon><Files /></el-icon>检查模板更新{{ store.state?.templateSync?.update_available ? ' · 有更新' : '' }}</el-button>
        <el-button size="small" @click="showUpgrade = true"><el-icon><Document /></el-icon>升级提示词</el-button>
        <el-button size="small" :icon="Refresh" @click="reload" :loading="store.busy">重新加载</el-button>
        <el-button size="small" :icon="Download" @click="exportDraft">导出草稿</el-button>
        <el-button size="small" :icon="dark ? Sunny : Moon" circle title="切换深色模式" @click="toggleDark" />
        <el-button size="small" type="primary" @click="store.save()" :loading="store.busy" :disabled="!store.dirty">保存模型配置</el-button>
      </el-header>
      <div class="tk-tabs">
        <button v-for="path in sortedTabs" :key="path" :class="{ active: route.path === path }" @click="openTab(path)">{{ menuItems.find(m => m.path === path)?.title }}</button>
      </div>
      <el-main class="tk-main">
        <el-alert v-if="store.conflict" type="error" show-icon :closable="false" title="配置已被其他窗口修改，请重新加载或强制覆盖" style="margin-bottom:12px">
          <template #default><el-button size="small" @click="reload">重新加载</el-button><el-button size="small" type="danger" @click="store.save(true)">强制覆盖</el-button></template>
        </el-alert>
        <el-alert v-if="store.status.text" :type="store.status.kind" :closable="false" show-icon style="margin-bottom:12px">{{ store.status.text }}</el-alert>
        <router-view />
      </el-main>
    </el-container>
  </el-container>

  <el-dialog v-model="showInfo" title="配置说明" width="480px">
    <p class="tk-note">当前项目：<code>{{ store.state?.project }}</code></p>
    <p class="tk-note">项目与模型配置统一保存。保存后用于后续新会话。</p>
    <p class="tk-note" v-if="store.state?.shared" style="color:var(--el-color-warning)">这份文件位于项目外，保存会影响其他引用它的项目。</p>
  </el-dialog>
  <el-dialog v-model="showCompare" title="对比模型方案" width="760px">
    <p class="tk-note">模型方案是一组场景与模型的分配规则。选用后进入草稿，保存模型配置后用于新会话。</p>
    <el-select v-model="compareId" placeholder="选择对比方案" style="width:280px;margin-bottom:12px"><el-option v-for="(p, id) in store.doc?.presets ?? {}" :key="id" :label="p.label + '（' + id + '）'" :value="id" /></el-select>
    <el-table class="tk-data-table" :data="compareRows" border size="small" v-if="compareId"><el-table-column prop="scene" label="场景" /><el-table-column prop="active" label="当前活动方案" /><el-table-column prop="target" label="对比方案" /><el-table-column label="差异"><template #default="{ row }"><el-tag size="small" :type="row.active === row.target ? 'info' : 'warning'">{{ row.active === row.target ? '相同' : '不同' }}</el-tag></template></el-table-column></el-table>
  </el-dialog>
  <el-dialog v-model="showTemplate" title="检查模板更新" width="980px">
    <div class="tk-toolbar"><span>对照模板</span><el-select v-model="templateSource" style="width:160px" @change="checkTemplate"><el-option label="常用模板" value="personal" /><el-option label="通用模板" value="generic" /></el-select>
      <el-button size="small" :loading="templateBusy" @click="checkTemplate">重新检查</el-button>
      <span>查看差异</span><el-select v-model="templateFilter" style="width:160px"><el-option label="全部差异" value="all" /><el-option v-for="(label, key) in templateKinds" :key="key" :label="label" :value="key" /></el-select>
      <span class="spacer" /><el-button size="small" @click="showCompare = true">对比模型方案</el-button>
    </div>
    <div class="tk-note" style="margin-bottom:10px">{{ templatePreview?.template?.label }} · 技能 {{ templatePreview?.template?.version }} · 内容 {{ (templatePreview?.template?.revision ?? '').slice(0,12) }} · {{ templatePreview?.last_sync?.updated_at ? '上次检查 ' + new Date(templatePreview.last_sync.updated_at).toLocaleString() : '尚未建立同步基线' }} {{ templatePreview ? '· ' + Object.entries(templatePreview.counts).map(([k, v]) => (templateKinds as Record<string,string>)[k] + ' ' + v).join(' / ') : '' }}</div>
    <div class="tk-toolbar"><el-button size="small" @click="selectRecommended">选择新增及可更新项</el-button><el-button size="small" @click="templateSelection = new Set()">清空选择</el-button><span class="tk-note">已选 {{ templateSelection.size }} 项</span></div>
    <div class="tk-dialog-body">
      <div v-for="entry in filteredEntries" :key="entry.key" style="border:1px solid var(--el-border-color-lighter);border-radius:6px;padding:12px;margin-bottom:10px">
        <el-checkbox :model-value="templateSelection.has(entry.key)" :disabled="!entry.selectable" @change="(v: any) => { const next = new Set(templateSelection); v ? next.add(entry.key) : next.delete(entry.key); templateSelection = next; }">{{ templatePath(entry) }}</el-checkbox>
        <div class="tk-note" style="margin:4px 0 8px">{{ (templateKinds as Record<string,string>)[entry.kind] }}<span v-if="entry.note"> · {{ entry.note }}</span></div>
        <div class="tk-detail-grid"><div><small class="tk-note">项目当前值</small><pre class="tk-note">{{ templateValue(entry.current) }}</pre></div><div><small class="tk-note">模板值</small><pre class="tk-note">{{ templateValue(entry.incoming) }}</pre></div><div v-if="entry.kind === 'conflict' && entry.previous !== undefined" class="wide"><small class="tk-note">上次模板值</small><pre class="tk-note">{{ templateValue(entry.previous) }}</pre></div></div>
      </div>
      <p class="tk-note" v-if="!filteredEntries.length">当前草稿与模板一致，或此分类没有差异。</p>
    </div>
    <template #footer><el-button @click="store.templateRecord(templateSource); checkTemplate()">记录同步基线</el-button><el-button @click="applyTemplate(true)" :disabled="!(templatePreview?.entries ?? []).some((e: any) => e.kind === 'added' && e.selectable)">补齐全部缺失项</el-button><el-button type="primary" @click="applyTemplate(false)">{{ templateSelection.size ? '应用所选到草稿' : '记录检查结果到草稿' }}</el-button></template>
  </el-dialog>
  <el-dialog v-model="showUpgrade" title="项目升级提示词" width="860px">
    <p class="tk-note">更新技能后，将这段提示词交给使用端 Agent，可重复使用。</p>
    <el-input type="textarea" :rows="14" :model-value="store.state?.upgradePrompt ?? ''" readonly />
    <template #footer><el-button @click="downloadUpgrade">下载提示词</el-button><el-button type="primary" @click="copyUpgrade">复制提示词</el-button></template>
  </el-dialog>
</template>