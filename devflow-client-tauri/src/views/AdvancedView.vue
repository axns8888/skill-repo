<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import { configApi } from '@/api/client';
import AdvancedPanel from '@/components/AdvancedPanel.vue';
const store = useConfigStore();
</script>
<template><AdvancedPanel v-if="store.doc" :doc="store.doc" :state="store.state" :api="configApi" :notify="store.toast" :refresh="store.load" @replace="store.replaceDraft" @live="store.applyLive" /></template>
