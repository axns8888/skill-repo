<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import ProjectPanel from '@/components/ProjectPanel.vue';
const store = useConfigStore();
</script>
<template><ProjectPanel v-if="store.doc" :doc="store.doc" :project-state="store.state" :mutate="store.mutate" :notify="store.toast" :save-project="store.saveProject" :project-dirty="store.dirty" :busy="store.busy" /></template>
