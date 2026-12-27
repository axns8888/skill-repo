import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { configApi, type RoutingResources, type ProviderRecord } from '@/api/client';
import { providerRows, resourceGuard } from '@/lib/routing-resources.js';
import { useConfigStore } from './config';

export const useResources = defineStore('routing-resources', () => {
  const store = useConfigStore();
  const state = ref<RoutingResources>();
  const error = ref('');
  const busy = ref(false);
  const host = computed(() => store.scope?.host || '@local');
  const hosts = computed(() => {
    const options = new Map<string,string>([['@local','本机 · '+(state.value?.hostname || '当前电脑')]]);
    for (const item of store.catalog.hosts) options.set(item.id, `${item.name} · ${item.id}`);
    for (const p of state.value?.providers ?? []) if (!options.has(p.host)) options.set(p.host, p.host + '（未关联档案）');
    return [...options].map(([id,label])=>({id,label}));
  });
  const rows = computed(() => providerRows(state.value?.providers ?? [], store.doc?.models ?? {},host.value));
  async function refresh() {
    if (busy.value) return;
    busy.value = true; error.value = '';
    try { state.value = await configApi.routingResources(); }
    catch (e) { error.value = (e as Error).message; }
    finally { busy.value = false; }
  }
  async function save(id:string, next:ProviderRecord | null, creating = false, copying = false) {
    if (busy.value || !state.value || error.value) throw Error('请先重新检测并读取供应商档案');
    const destination = copying ? next?.host : host.value;
    if (copying && (!creating || !destination || destination === host.value || !hosts.value.some(h => h.id === destination))) throw Error('请选择另一台主机');
    const before = state.value.providers.find(p => p.host === destination && p.id === id);
    if (creating && before) throw Error('供应商ID已存在，请更换ID或编辑已有档案');
    if (!creating && !before) throw Error('档案已变化，请重新读取');
    if (next && (next.host !== destination || next.id !== id)) throw Error('主机已切换，请重新编辑');
    const blocked = resourceGuard(before, next, store.doc?.models ?? {});
    if (blocked.length) throw Error('以下模型仍在引用，请先改派并保存模型草稿：' + blocked.join('、'));
    const updated = state.value.providers.filter(p => p.host !== destination || p.id !== id);
    if (next) updated.push(next);
    busy.value = true;
    try { state.value = await configApi.saveResources(state.value.revision,updated); }
    finally { busy.value = false; }
  }
  return {state,error,busy,rows,refresh,save,host,hosts};
});
