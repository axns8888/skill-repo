<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import ProjectPresetCards from '@/components/ProjectPresetCards.vue';
import { setActivePreset } from '@/lib/config-engine.js';
import ProjectPanel from '@/components/ProjectPanel.vue';
const store = useConfigStore();
</script>
<template>
  <section v-if="store.portableDraft && store.doc" class="df-page">
    <el-alert type="info" :closable="false" title="在此选择模型方案，工作区和自动派发请在项目接入中配置。"/>
    <ProjectPresetCards :doc="store.doc" :busy="store.busy" @choose="id=>store.mutate(d=>setActivePreset(d,id))"/>
  </section>
  <ProjectPanel v-else-if="store.doc" :doc="store.doc" :project-state="store.state"
    :mutate="store.mutate" :notify="store.toast" :save-project="store.saveProject"
    :project-dirty="store.dirty" :busy="store.busy" />
  <section v-else class="df-panel project-empty" role="status">
    <el-skeleton v-if="store.busy" animated :rows="5" />
    <el-result v-else icon="warning" title="无法读取开发配置" :sub-title="store.status.text">
      <template #extra><el-button icon="Refresh" @click="store.load()">重新加载</el-button></template>
    </el-result>
  </section>
</template>
<style scoped>
.project-empty { padding: 24px; }
</style>
