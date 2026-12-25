<script setup lang="ts">
import { onMounted } from 'vue';
import { ElConfigProvider } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import { initApi } from '@/api/client';
import { useConfigStore } from '@/stores/config';
const store = useConfigStore();
onMounted(async () => { await initApi(); await store.load(); await store.loadCatalog(); });
</script>
<template><el-config-provider :locale="zhCn"><router-view /></el-config-provider></template>
