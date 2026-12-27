<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import ScenePanel from '@/components/ScenePanel.vue';
const store = useConfigStore();
</script>
<template><ScenePanel v-if="store.doc" :doc="store.doc" :project-state="store.portableDraft ? {projectSettings:{model_association:{preset:store.activePreset}}} : store.state" :mutate="store.mutate" :notify="store.toast" /></template>
