<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import DiagnosticsPanel from '@/components/DiagnosticsPanel.vue';
const store = useConfigStore();
</script>
<template><DiagnosticsPanel v-if="store.doc" :doc="store.doc" :project-state="store.state" :state="store.state" /></template>
