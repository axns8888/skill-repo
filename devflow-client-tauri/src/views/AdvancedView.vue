<script setup lang="ts">
import { useConfigStore } from '@/stores/config';
import { configApi } from '@/api/client';
import AdvancedPanel from '@/components/AdvancedPanel.vue';

const store = useConfigStore();
</script>

<template>
  <AdvancedPanel
    v-if="store.doc"
    :doc="store.doc"
    :state="store.state"
    :dirty="store.dirty"
    :loading="store.busy"
    :api="configApi"
    :notify="store.toast"
    @replace="store.replaceDraft"
    @loaded="store.applyLive"
  />
  <section v-else class="df-panel">
    <el-result v-if="!store.busy" icon="warning" title="无法读取当前配置" :sub-title="store.status.text">
      <template #extra><el-button type="primary" icon="Refresh" @click="store.load()">重新加载</el-button></template>
    </el-result>
    <el-skeleton v-else :rows="8" animated style="padding: 24px" />
  </section>
</template>
