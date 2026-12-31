<script setup lang="ts">
import { useDisplayOrder, vSortView } from '@/lib/use-display-order.js';
import OrderGrip from '@/components/OrderGrip.vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useFullscreen, useMediaQuery } from '@vueuse/core';
import { ElMessage, ElMessageBox } from 'element-plus';
import { useConfigStore } from '@/stores/config';
import useGlobalStore from '@tk/stores/modules/global';
import { useJsonEditor } from '@/stores/editor';
import ScopePicker from '@/components/ScopePicker.vue';
import SaveProfileDialog from '@/components/SaveProfileDialog.vue';
import { localEditor } from '@/lib/local-draft';
import { menuItems } from '@/router';
import { version } from '../../package.json';

const editor = useJsonEditor();
const store = useConfigStore(), prefs = useGlobalStore();
const saver = ref<InstanceType<typeof SaveProfileDialog>>();
const router = useRouter(), route = useRoute();
const { isFullscreen, toggle } = useFullscreen();
const compact = useMediaQuery('(max-width: 1040px)');
const drawer = ref(false), collapsed = computed(() => compact.value ? !drawer.value : prefs.isCollapse);
function toggleRail() { if (compact.value) drawer.value = !drawer.value; else prefs.setCollapse(!prefs.isCollapse); }
const groupPaths = [{ title: '工作空间', paths: ['/diagnostics', '/execution-center', '/project', '/deploy', '/delivery'] },
  { title: '模型编排', paths: ['/models', '/resources', '/scenes', '/stages', '/profiles'] },
  { title: '资源与工具', paths: ['/catalog', '/dsh', '/skills', '/prompts', '/advanced'] }];
const groups = groupPaths.map(group => ({ title: group.title, pages: group.paths.map(path => menuItems.findIndex(item => item.path === path)).filter(index => index >= 0) }));
const sectionOrder = groups.map(group => ({ title:group.title,
  order:useDisplayOrder('menu:'+group.pages.map(i=>menuItems[i].path).sort().join(','),()=>group.pages.map(i=>menuItems[i]), page=>page.path)
 }));
const sections = computed(()=>sectionOrder.map(({title,order})=>({title,pages:order.rows.value,move:order.move})));
const menuSorted = computed(()=>sectionOrder.some(g=>g.order.changed.value));
function resetMenu(){sectionOrder.forEach(g=>g.order.reset());}
const selected = computed(() => menuItems.find(item => item.path === route.path));
const category = computed(() => sections.value.find(g => g.pages.includes(selected.value!))?.title);
const content = ref<HTMLElement>();
const recent = ref<string[]>([]);
const palette = ref(false), query = ref(''), cursor = ref(0), search = ref<HTMLInputElement>();
const choices = computed(() => {
  const q = query.value.trim().toLowerCase();
  const options = menuItems.filter(i => `${i.title} ${i.path}`.toLowerCase().includes(q));
  return q ? options : options.sort((a,b) => recent.value.indexOf(b.path) - recent.value.indexOf(a.path));
});
watch(query, () => { cursor.value = 0; });
watch(() => route.path, async path => {
  drawer.value = false; recent.value = [...recent.value.filter(p => p !== path), path];
  document.title = `${selected.value?.title || '配置中心'} · DevFlow`;
  await nextTick(); content.value?.scrollTo(0, 0);
}, { immediate:true });
watch(() => prefs.isDark, dark => document.documentElement.classList.toggle('dark', dark), { immediate:true });
watch(() => store.status, ({ text, kind }) => {
  if (text && !text.startsWith('已加载配置：')) ElMessage({ message: text, type: kind, duration: kind === 'error' ? 5500 : 2400, showClose: true });
});
function openSearch() { query.value = ''; cursor.value = 0; palette.value = true; }
function move(delta: number) {
  const len = choices.value.length; if (!len) return;
  cursor.value = (cursor.value + delta + len) % len;
  nextTick(() => document.getElementById('go-' + cursor.value)?.scrollIntoView({block:'nearest'}));
}
function jump(index: number) { const target = choices.value[index]; if (target) { palette.value = false; router.push(target.path); } }
async function overwriteCurrent() {
  const id=store.versionId;
  if (!id || !store.scope || store.busy || localEditor.value || editor.unsaved) return;
  try { await ElMessageBox.confirm(`将更新 ${id}.json，包含模型与方案环境，文件名和流水号保持不变。如需保留原内容，请另存为新版本。`, '覆盖当前版本？', {type:'warning',confirmButtonText:'覆盖保存',cancelButtonText:'取消'}); } catch {return;}
  if (store.versionId===id) await store.save(true,true);
}
function save() {
  if (store.busy || !store.dirty || store.conflict) return;
  if(store.projectOrigin && !store.scope) return router.push('/deploy');
  if(store.scope && store.versionId) return overwriteCurrent();
  return store.updateCurrentProfile();
}
function shortcuts(e: KeyboardEvent) {
  if (e.key === 'Escape') drawer.value = false;
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.isComposing) return;
  const key = e.key.toLowerCase(); if (!['k','s'].includes(key)) return;
  e.preventDefault();
  if (document.querySelector('.el-overlay:not([style*="display: none"])') || palette.value) return;
  if (key === 'k') openSearch();
  else if (localEditor.value?.save) localEditor.value.save();
  else if (localEditor.value) ElMessage.info('请先将本页修改应用到草稿，再保存。');
  else save();
}
function leave(e: BeforeUnloadEvent) { if (store.dirty || localEditor.value || editor.unsaved) { e.preventDefault(); e.returnValue = ''; } }
onMounted(() => { window.addEventListener('keydown', shortcuts); window.addEventListener('beforeunload', leave); if (!store.profiles.length) void store.loadProfiles(); });
onBeforeUnmount(() => { window.removeEventListener('keydown', shortcuts); window.removeEventListener('beforeunload', leave); });
async function reload() {
  if (localEditor.value && !store.conflict) { ElMessage.warning('请先保存或撤销本页修改，再重新加载。'); return; }
  if (store.dirty || localEditor.value) { try { await ElMessageBox.confirm('重新加载会丢弃本页修改与未保存的模型草稿。建议先导出草稿。','重新加载配置？',{type:'warning',confirmButtonText:'丢弃并重载',cancelButtonText:'保留草稿'}); } catch { return; } }
  await store.load();
}
function download() {
  if (!store.doc) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(store.doc,null,2)+'\n'],{type:'application/json'}));
  const link = document.createElement('a'); link.href = url; link.download = 'model-routing.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
}
</script>
<template>
  <div class="studio" :class="{folded:collapsed, compact}">
    <button v-if="compact && drawer" class="rail-mask" aria-label="关闭导航" @click="drawer=false" />
    <aside class="rail">
      <div class="brand"><svg viewBox="0 0 36 36" width="34" height="34" aria-hidden="true"><path fill="#56dfbf" d="M3 4h15a14 14 0 0 1 0 28H3l7-7h8a7 7 0 0 0 0-14H3z"/><path fill="#e7fffa" d="M3 15h17l-6 6H9l-6 6z"/></svg><strong v-if="!collapsed">DevFlow</strong></div>
      <button class="rail-search" aria-label="查找页面 Ctrl K" @click="openSearch"><el-icon><Search/></el-icon><template v-if="!collapsed">查找页面<kbd>Ctrl K</kbd></template></button>
      <nav aria-label="工作台导航">
        <section v-for="group in sections" :key="group.title"><p v-if="!collapsed">{{ group.title }}</p>
          <div v-sort-view="group.move">
            <div class="rail-row" v-for="page in group.pages" :key="page.path" :data-order-id="page.path">
              <router-link draggable="false" :to="page.path" :title="collapsed ? page.title : ''" :aria-label="page.title" @click="drawer=false">
            <el-icon><component :is="page.icon"/></el-icon><span v-if="!collapsed">{{ page.title }}</span>
              </router-link>
              <OrderGrip v-if="!collapsed" :label="page.title"/>
            </div>
          </div>
        </section>
      </nav>
      <div class="rail-footer"><span v-if="!collapsed">配置中心 <small>v{{ version }}</small></span>
        <button :title="collapsed?'展开导航':'收起导航'" @click="toggleRail"><el-icon><Expand v-if="collapsed"/><Fold v-else/></el-icon></button>
      </div>
    </aside>
    <div class="desk">
      <header class="desk-bar">
        <div class="crumbs"><el-icon v-if="selected" class="crumb-symbol"><component :is="selected.icon"/></el-icon><span>{{ category }}</span><el-icon><ArrowRight/></el-icon><strong>{{ selected?.title }}</strong></div>
        <ScopePicker/>
        <div class="applied-profile" :class="{linked: !!store.currentProfile}" :title="store.currentProfile ? '当前配置关联方案：' + store.currentProfile.name + '（' + store.currentProfile.id + '）' : '当前配置未关联已保存的配置方案'">
          <el-icon><Document /></el-icon><span>当前方案</span><strong>{{ store.currentProfile?.name || '未关联方案' }}</strong>
          <small v-if="store.currentProfile && !store.currentProfile.exact">草稿</small>
        </div>
        <div class="sync-mark" :class="{pending:store.dirty || !!localEditor || editor.unsaved,bad:store.conflict || !store.doc}"><i/>{{ store.conflict ? '版本冲突' : store.busy ? '处理中' : !store.doc ? '未加载' : localEditor ? '本页有修改' : editor.unsaved ? 'JSON 未存为方案' : store.dirty ? '草稿待处理' : store.projectOrigin ? '项目已回读' : '已保存' }}</div>
        <el-button v-if="!store.portableDraft && store.dirty && !localEditor && route.path !== '/project'" type="primary" icon="Check" :disabled="store.busy || store.conflict" title="保存配置方案 Ctrl S" @click="save">{{store.scope ? '保存新版本' : (store.currentProfile ? '更新方案' : '另存为方案')}}</el-button>
        <div class="desk-tools">
          <button :title="prefs.isDark?'切换浅色':'切换深色'" @click="prefs.setGlobalState('isDark', !prefs.isDark)"><el-icon><Sunny v-if="prefs.isDark"/><Moon v-else/></el-icon></button>
          <button :title="isFullscreen?'退出全屏':'进入全屏'" @click="toggle()"><el-icon><FullScreen/></el-icon></button>
          <el-dropdown trigger="click" placement="bottom-end"><button title="配置操作"><el-icon><MoreFilled/></el-icon></button>
            <template #dropdown><el-dropdown-menu>
              <el-dropdown-item icon="Sort" :disabled="!menuSorted" @click="resetMenu">恢复菜单顺序</el-dropdown-item>
              <el-dropdown-item icon="Refresh" :disabled="store.busy" @click="reload">重新加载模型配置</el-dropdown-item>
              <el-dropdown-item icon="Download" :disabled="!store.doc" @click="download">导出草稿</el-dropdown-item>
              <el-dropdown-item divided icon="Document" @click="router.push('/advanced')">导入与备份</el-dropdown-item>
            </el-dropdown-menu></template></el-dropdown>
        </div>
      </header>
      <main class="desk-scroll" ref="content"><div class="desk-body">
        <section v-if="store.projectOrigin && !store.scope" class="scope-status">
          <div><strong>项目草稿</strong><small>{{store.projectOrigin.project}}</small></div>
          <div class="df-actions"><el-button @click="saver?.open('draft')">另存到方案库</el-button><el-button v-if="route.path!=='/deploy'" type="primary" :disabled="store.busy || !!localEditor || editor.unsaved" @click="router.push('/deploy')">应用并验证</el-button></div>
        </section>
        <section v-if="store.scope" class="scope-status">
          <div><strong>{{store.scope.host}} / {{store.scope.project}}</strong><small>{{ store.versionId ? `来源：${store.versionId}.json` : '尚无版本 · 来源为本机副本' }}</small></div>
          <div class="df-actions">
            <el-button v-if="route.path!=='/deploy'" :disabled="store.busy || !!localEditor || editor.unsaved" icon="Promotion" @click="router.push('/deploy')">应用并验证</el-button>
            <el-button v-if="store.versionId" icon="Check" :disabled="!store.dirty || store.busy || !!localEditor || editor.unsaved" @click="overwriteCurrent">覆盖保存</el-button>
            <el-button type="primary" icon="FolderAdd" :disabled="store.busy || !!localEditor || editor.unsaved" @click="store.save(true)">{{store.versionId ? '另存为新版本' : '保存首个版本'}}</el-button>
          </div>
        </section>
        <el-alert v-if="store.conflict" title="配置已在别处更新。请先导出草稿，再重新加载。" type="warning" :closable="false" show-icon />
        <div v-if="!store.doc && store.busy" class="df-panel boot"><el-skeleton :rows="7" animated/></div>
        <el-result v-else-if="!store.doc && store.status.kind==='error'" icon="error" title="配置未能加载" :sub-title="store.status.text"><template #extra><el-button type="primary" @click="reload">重新加载</el-button></template></el-result>
        <router-view v-else :key="store.scope ? store.scope.host+'+'+store.scope.project : '@local'"/>
      </div></main>
    </div>
    <el-dialog v-model="palette" width="530px" top="12vh" class="jump-dialog" title="快速跳转" append-to-body @opened="search?.focus()">
      <input ref="search" v-model="query" class="jump-input" placeholder="输入页面名称，例如“模型”" aria-label="查找页面" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="jump(cursor)"/>
      <div class="jump-list"><button v-for="(p,i) in choices" :id="`go-${i}`" :key="p.path" :class="{highlight:i===cursor}" @mousemove="cursor=i" @click="jump(i)"><el-icon><component :is="p.icon"/></el-icon>{{ p.title }}<small v-if="p.path===route.path">当前</small></button><p v-if="!choices.length">没有匹配的页面</p></div>
    </el-dialog>
    <SaveProfileDialog ref="saver" @saved="() => store.loadProfiles()" />
  </div>
</template>
