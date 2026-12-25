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
.header-right { display: flex; align-items: center; gap: 8px; }
</style>
