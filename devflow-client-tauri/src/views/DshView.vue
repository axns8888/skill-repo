<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useConfigStore } from '@/stores/config';
import type { DshSettings } from '@/types/config';
const store = useConfigStore();
const expected = reactive<Record<string, number | boolean | undefined>>({});
const dirty = ref(false);
const settings = computed<DshSettings | null>(() => store.dshSettings);
const statusLabels: Record<string, string> = { matched: '已生效', different: '有差异', unset_expected: '未设置期望值' };
function sync() {
  const current = settings.value;
  if (!current) return;
  for (const key of Object.keys(expected)) delete expected[key];
  for (const row of current.rows) if (row.expected !== null) expected[row.key] = row.expected;
  dirty.value = false;
}
watch(settings, sync, { immediate: true, deep: true });
onMounted(async () => { if (!store.dshSettings) await store.reloadDshSettings(); sync(); });
function update() { dirty.value = true; }
async function save() {
  const payload: Record<string, number | boolean> = {};
  for (const [key, value] of Object.entries(expected)) {
    if (value === undefined || value === null) continue;
    payload[key] = value;
  }
  await store.saveDshSettings(payload);
  sync();
}
async function check() { await store.checkDshEnv(); sync(); }
async function apply() { await store.applyDshEnv(); sync(); }
</script>

<template>
  <div class="dsh-settings" style="padding:20px">
    <el-alert type="info" :closable="false" show-icon style="margin-bottom:18px"
      title="DSH 本机全局参数表"
      description="这里保存期望值，不直接改动本机 DSH 配置。设置后运行「axns-config-dsh-env-init」技能：先检测预览，确认后按差异备份修改并复检；一致项跳过。已有目标仍需通过目标编辑修改上限。" />
    <el-card v-if="settings" shadow="never">
      <template #header><span>DSH 专属参数</span></template>
      <el-table :data="settings.rows" border size="small" style="width:100%">
        <el-table-column label="参数名称" min-width="160">
          <template #default="{ row }"><strong>{{ row.label }}</strong><div class="hint">{{ row.category }}</div></template>
        </el-table-column>
        <el-table-column prop="component" label="组件" min-width="210" show-overflow-tooltip />
        <el-table-column prop="configKey" label="配置键" min-width="190" show-overflow-tooltip />
        <el-table-column label="当前值" min-width="100">
          <template #default="{ row }">{{ row.configured === null ? "默认 " + row.current : row.current }}</template>
        </el-table-column>
        <el-table-column label="期望值" min-width="130">
          <template #default="{ row }">
            <el-select v-if="row.type === 'boolean'" v-model="expected[row.key]" clearable placeholder="未设置" @change="update">
              <el-option label="开启" :value="true" /><el-option label="关闭" :value="false" />
            </el-select>
            <el-input-number v-else v-model="expected[row.key]" :min="row.min ?? 1" :max="row.max ?? 10000" :step="1" controls-position="right" placeholder="未设置" @change="update" />
          </template>
        </el-table-column>
        <el-table-column label="状态" min-width="120">
          <template #default="{ row }"><el-tag size="small" :type="row.status === 'matched' ? 'success' : row.status === 'different' ? 'warning' : 'info'">{{ statusLabels[row.status] ?? row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column prop="hint" label="说明" min-width="260" show-overflow-tooltip />
      </el-table>
      <div v-if="settings.warnings.length" class="warning">{{ settings.warnings.join('；') }}</div>
      <div class="path">当前配置：{{ settings.patchFile }}；期望值：{{ settings.desiredFile }}</div>
      <div class="actions">
        <el-button type="primary" :loading="store.busy" @click="save">保存期望值</el-button>
        <el-button :loading="store.busy" @click="check">检测差异</el-button>
        <el-button :loading="store.busy" @click="apply">按差异应用</el-button>
        <span v-if="dirty" class="dirty">有未保存修改</span>
      </div>
    </el-card>
    <div v-else class="path">正在读取 DSH 参数表…</div>
  </div>
</template>

<style scoped>
.hint { color: var(--el-text-color-secondary); font-size: 12px; }
.path { color: var(--el-text-color-secondary); font-size: 12px; overflow-wrap: anywhere; margin-top: 12px; }
.warning { color: var(--el-color-warning); font-size: 12px; margin-top: 8px; }
.actions { display: flex; align-items: center; gap: 10px; margin-top: 18px; }
.dirty { color: var(--el-color-warning); font-size: 12px; }
</style>
