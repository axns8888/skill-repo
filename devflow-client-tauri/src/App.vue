<script setup lang="ts">
import { computed, onMounted, watchEffect } from 'vue';
import { ElConfigProvider } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { initApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
import useGlobalStore from '@tk/stores/modules/global.ts';
const store = useConfigStore();
const globalStore = useGlobalStore();
const epSize = computed(() => (['small', 'default', 'large'].includes(globalStore.dimension) ? globalStore.dimension : 'default') as 'small' | 'default' | 'large');
const metrics = computed(() => ({ small: [24, 12], default: [26, 13], large: [30, 15] })[globalStore.dimension] ?? [26, 13]);
watchEffect(() => {
  document.documentElement.style.setProperty('--tk-control-size', metrics.value[0] + 'px');
  document.documentElement.style.setProperty('--tk-icon-size', metrics.value[1] + 'px');
});
onMounted(async () => { await initApi(); await store.load(); await store.loadCatalog(); });
</script>
<template><el-config-provider :locale="zhCn" :size="epSize"><router-view /></el-config-provider></template>
