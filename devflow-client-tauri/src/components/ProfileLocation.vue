<script setup lang="ts">
import { ElMessage } from 'element-plus';
import { profileApi } from '@/api/client';
const props = defineProps<{ path: string; id?: string; compact?: boolean }>();
const desktop = '__TAURI_INTERNALS__' in window;
async function access(action: 'open' | 'reveal' | 'folder' | 'copy') {
  try {
    if (action === 'copy') { await navigator.clipboard.writeText(props.path); ElMessage.success('已复制完整路径'); }
    else await profileApi.location(props.id ?? null, action);
  } catch (e) { ElMessage.error('操作失败：' + (e instanceof Error ? e.message : String(e))); }
}
</script>
<template>
  <div class="location" :class="{compact}" v-if="path">
    <el-icon><Document v-if="id"/><FolderOpened v-else/></el-icon>
    <code :title="path">{{ compact && id ? id + '.json' : path }}</code>
    <button class="copy-path" type="button" title="复制完整路径" aria-label="复制完整路径" @click="access('copy')"><el-icon><CopyDocument/></el-icon></button>
    <template v-if="desktop"><button v-if="id" type="button" title="使用系统默认程序打开方案文件" @click="access('open')">打开文件</button>
      <button type="button" :title="id ? '在文件夹中选中此方案' : '打开方案文件夹'" @click="access(id ? 'reveal' : 'folder')">{{id?'定位':'打开文件夹'}}</button></template>
  </div>
</template>
<style scoped>
.location{display:flex;gap:6px;align-items:center;min-width:0;border-radius:9px;background:var(--df-soft);padding:8px 12px;color:var(--df-muted)}
.location code{flex:1;min-width:0;overflow-wrap:anywhere;user-select:text;font-size:13px;} .compact code{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
.location button{display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;min-height:30px;font-size:13px;border:0;border-radius:6px;background:none;color:var(--df-accent);padding:0 5px;} .location button:hover{background:var(--df-tint)}.copy-path{min-width:30px;} .compact{margin:0 14px 12px;padding:4px 8px;gap:2px;}
</style>
