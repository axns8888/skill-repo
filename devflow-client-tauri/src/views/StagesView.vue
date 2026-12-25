<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import StagePanel from '@/components/StagePanel.vue';
const store = useConfigStore();
</script>
<template><StagePanel v-if="store.doc" :doc="store.doc" :mutate="store.mutate" :notify="store.toast" /></template>
