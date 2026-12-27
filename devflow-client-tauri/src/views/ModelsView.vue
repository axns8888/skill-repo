<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import ModelPanel from '@/components/ModelPanel.vue';
const store = useConfigStore();
</script>
<template>
  <div class="df-page">
    <ModelPanel v-if="store.doc" :doc="store.doc" :mutate="store.mutate" :notify="store.toast" />
    <el-skeleton v-else :rows="6" animated />
  </div>
</template>
