<template>
    <div class="header-right" :class="{ 'is-header-inverted': isHeaderInverted }" ref="toolbarRef">
        <el-button size="small" type="primary" :disabled="!store.dirty || store.busy" @click="store.save()">保存模型配置</el-button>
        <el-button size="small" text @click="reload">重新加载</el-button>
        <el-button size="small" text @click="exportDraft">导出草稿</el-button>
        <Refresh v-show="isCollapsed"></Refresh>
        <Dark></Dark>
        <FullScreen></FullScreen>
        <div class="toolbar-toggle-wrap">
            <span class="toolbar-toggle-divider" aria-hidden="true"></span>
            <button type="button" class="toolbar-toggle" :class="{ 'is-expanded': isCollapsed }" :aria-label="isCollapsed ? '收起工具栏' : '展开工具栏'" @click="toggleToolbar">
                <el-icon :size="14"><DArrowRight v-if="isCollapsed" /><DArrowLeft v-else /></el-icon>
            </button>
        </div>
    </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue';
import { storeToRefs } from 'pinia';
import { DArrowLeft, DArrowRight } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';
import useGlobalStore from "@tk/stores/modules/global.ts";
import FullScreen from "@tk/layouts/components/Header/components/FullScreen.vue";
import Dark from "@tk/layouts/components/Header/components/Dark.vue";
import Refresh from "@tk/layouts/components/Header/components/Refresh.vue";
import { useConfigStore } from '@/stores/config';

const emit = defineEmits(['widthChange']);
const globalStore = useGlobalStore();
const store = useConfigStore();
const { headerInverted, asideInverted, layout, isDark } = storeToRefs(globalStore);
const isHeaderInverted = computed(() => isDark.value ? false : (headerInverted.value || (layout.value === 'horizontal' && asideInverted.value)));
const isCollapsed = ref(true);
const toolbarRef = ref<HTMLElement | null>(null);
function toggleToolbar() { isCollapsed.value = !isCollapsed.value; emit('widthChange', isCollapsed.value ? 0 : (toolbarRef.value?.offsetWidth ?? 0)); }
async function reload() {
  if (store.dirty) { try { await ElMessageBox.confirm('重新加载会丢弃未保存草稿。继续？', '提示', { type: 'warning' }); } catch { return; } }
  await store.load();
}
async function exportDraft() {
  const text = store.dirty ? JSON.stringify(store.doc, null, 2) + '\n' : JSON.stringify(store.doc, null, 2) + '\n';
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json;charset=utf-8' })); a.download = 'model-routing.json'; a.click();
}

</script>

<style lang="scss" scoped>
.header-right {
    display: flex; align-items: center; gap: 8px; height: 100%; padding: 2px 6px;
    background: rgba(255, 255, 255, 0.55); backdrop-filter: blur(16px) saturate(180%);
    -webkit-backdrop-filter: blur(16px) saturate(180%);
    border: 1px solid rgba(255, 255, 255, 0.45); border-radius: 20px;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1); transition: all 0.3s ease;
    &.is-header-inverted { background-color: var(--el-header-bg-color); backdrop-filter: none; border: 1px solid var(--el-header-toolbar-border-color); box-shadow: 0 4px 12px rgb(0 0 0 / 15%); }
    html.dark & { background: rgba(30, 30, 30, 0.65); border-color: rgba(255, 255, 255, 0.12); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3); }
    .toolbar-toggle-wrap { display: flex; flex-shrink: 0; align-items: center; margin-left: 2px; }
    .toolbar-toggle-divider { width: 1px; height: 18px; margin-right: 5px; background: var(--el-header-toolbar-border-color); opacity: 0.75; }
    .toolbar-toggle {
        display: flex; align-items: center; justify-content: center; width: 30px; height: 30px; padding: 0;
        color: var(--el-color-primary); cursor: pointer; background: var(--el-header-toolbar-collapse-bg-color);
        border: 1px solid var(--el-color-primary-light-7); border-radius: 8px; outline: none;
        transition: background 0.25s ease, border-color 0.25s ease, box-shadow 0.25s ease, transform 0.2s ease;
        .el-icon { transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1); }
        &.is-expanded .el-icon { transform: translateX(-1px); }
        &:not(.is-expanded) .el-icon { transform: translateX(1px); }
        &:hover { background: var(--el-header-toolbar-collapse-hover-bg-color); border-color: var(--el-color-primary-light-5); box-shadow: 0 2px 10px rgba(var(--el-color-primary-rgb), 0.22); }
        &:active { transform: scale(0.94); }
        &:focus-visible { border-color: var(--el-color-primary); box-shadow: 0 0 0 2px var(--el-color-primary-light-8); }
    }
}
</style>
