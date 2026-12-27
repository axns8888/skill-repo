import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useConfigStore } from './config';
import type { ProfileSummary } from '@/types/config';

// Keep uncommitted text only in memory. Invalid JSON must survive route changes too.
export const useJsonEditor = defineStore('json-editor', () => {
  const store = useConfigStore();
  const source = computed(() => JSON.stringify(store.doc, null, 2));
  const buffer = ref<string | null>(null);
  const base = ref('');
  const profile = ref<ProfileSummary | null>(null);
  const savedText = ref('');
  const raw = computed({
    get: () => buffer.value ?? source.value,
    set(value: string) {
      if (buffer.value === null) base.value = source.value;
      buffer.value = !profile.value && value === source.value ? null : value;
    }
  });
  const unsaved = computed(() => buffer.value !== null && raw.value !== (profile.value ? savedText.value : source.value));
  const stale = computed(() => buffer.value !== null && source.value !== base.value && raw.value !== source.value);
  function clear() {
    buffer.value = null; base.value = ''; profile.value = null; savedText.value = '';
  }
  function bind(row: ProfileSummary, text: string) {
    base.value = source.value; savedText.value = text; buffer.value = text; profile.value = row;
  }
  return { raw, unsaved, stale, profile, clear, bind, hasBuffer: computed(() => buffer.value !== null) };
});
