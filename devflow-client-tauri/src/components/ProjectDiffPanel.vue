<script setup lang="ts">
import { computed } from 'vue';
import { actions, type FieldChange, type FileChange } from '@/lib/deploy-workbench';

const props = defineProps<{ files: FileChange[]; diff?: FieldChange[]; rollback: boolean }>();
const groups = computed(() => (Object.keys(actions) as FileChange['action'][]).map(action => ({
  action, rows: props.files.filter(item => item.action === action)
})).filter(group => group.rows.length));
const changed = computed(() => props.files.filter(item => item.action !== 'unchanged').length);
</script>

<template>
  <div class="differences">
    <div class="counts" role="status">
      <strong>{{ changed ? `${changed} 个文件有变更` : '无差异，无需写入' }}</strong>
      <span v-for="group in groups" :key="group.action" :class="group.action">
        {{ actions[group.action] }} {{ group.rows.length }}
      </span>
    </div>
    <template v-if="changed && diff">
      <div v-if="diff.length" class="fields" role="region" aria-label="字段差异" tabindex="0">
        <table aria-label="项目字段差异">
          <thead><tr><th scope="col">字段</th><th scope="col">项目当前值</th><th scope="col">{{ rollback ? '回滚后' : '写入后' }}</th></tr></thead>
          <tbody>
            <tr v-for="(row, index) in diff" :key="index">
              <th scope="row">{{ row.field }}</th>
              <td>{{ row.before || '未配置' }}</td>
              <td class="next">{{ row.after || '未配置' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>{{ diff.length ? '仅列出可安全展示的字段，最多 120 项。' : '未提供可展示的字段差异。' }}请同时核对文件清单。</p>
    </template>
    <details :open="files.length <= 5 || files.some(item => item.action === 'delete')">
      <summary>文件清单（{{ files.length }}）</summary>
      <div class="files" tabindex="0" role="region" aria-label="项目文件清单">
        <template v-for="group in groups" :key="group.action">
          <div v-for="item in group.rows" :key="item.path" class="file">
            <b :class="group.action">{{ actions[group.action] }}</b><code>{{ item.path }}</code>
          </div>
        </template>
      </div>
    </details>
  </div>
</template>

<style scoped>
.differences { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; color: var(--df-muted); font-size: 13px; overflow-wrap: anywhere; }
.counts { display: flex; flex-wrap: wrap; gap: 8px 18px; align-items: center; font-variant-numeric: tabular-nums; }
strong { color: var(--df-ink); font-size: 14px; }
.files, .fields { overflow: auto; max-height: min(38vh, 340px); }
.fields { border: 1px solid var(--df-line); border-radius: 8px; }
table { width: 100%; table-layout: fixed; border-spacing: 0; }
th, td { padding: 9px 12px; text-align: left; vertical-align: top; }
thead th { position: sticky; top: 0; background: var(--df-soft); }
tbody :is(th, td) { border-top: 1px solid var(--df-line); white-space: pre-wrap; }
tbody th { color: var(--df-ink); font-weight: 500; }
.next { background: color-mix(in srgb, var(--df-tint) 40%, transparent); color: var(--df-ink); }
summary { padding: 6px 0; cursor: pointer; }
summary, .update { color: var(--df-accent); }
.create { color: var(--df-good); }
.delete { color: var(--df-danger); }
.file { display: flex; gap: 14px; padding: 7px 0; border-top: 1px solid var(--df-line); }
.file b { flex: none; }
code { min-width: 0; white-space: pre-wrap; }
:focus-visible { outline: 2px solid var(--df-accent); outline-offset: 2px; }
@media (max-width: 640px) { th, td { padding: 8px 6px; } }
</style>
