<script setup lang="ts">
import { computed, onMounted, watchEffect } from 'vue';
import { ElConfigProvider } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { initApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import useGlobalStore from '@tk/stores/modules/global.ts';
const store = useConfigStore();
const globalStore = useGlobalStore();
const epSize = computed(() => globalStore.dimension === 'large' ? 'large' as const : 'default' as const);
const metrics = computed(() => globalStore.dimension === 'large' ? [40, 18] : [36, 16]);
watchEffect(() => {
  document.documentElement.style.setProperty('--tk-control-size', metrics.value[0] + 'px');
  document.documentElement.style.setProperty('--tk-icon-size', metrics.value[1] + 'px');
});
onMounted(async () => { try { await initApi(); await store.load(); await store.loadCatalog(); await store.restoreScope(); } catch (error) { store.toast('无法连接配置服务：' + (error as Error).message, 'error'); } });
</script>
<template><el-config-provider :locale="zhCn" :size="epSize"><router-view /></el-config-provider></template>
