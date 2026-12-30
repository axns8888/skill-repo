import { computed, reactive } from 'vue';
import Sortable from 'sortablejs';
import { ElMessage } from 'element-plus';
import { useConfigStore } from '@/stores/config';
import { arrange, moveVisible, orderKey, sceneRows, sceneReferences } from './display-order.js';

const cache = reactive(new Map());
function load(key) {
  if (!cache.has(key)) {
    let list = [];
    try { const raw = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(raw)) list = raw.filter(id=>typeof id==='string'); } catch {}
    cache.set(key,list);
  }
  return cache.get(key);
}
function save(key, ids) {
  cache.set(key,ids);
  try { if(ids.length) localStorage.setItem(key,JSON.stringify(ids)); else localStorage.removeItem(key); }
  catch { ElMessage.warning('无法保存排序，当前窗口内有效'); }
}
export function useDisplayOrder(kind, getRows, getId = item => item.id, getStages) {
  const store = useConfigStore();
  const key = computed(()=>orderKey(kind,store.scope));
  const rows = computed(() => kind === 'scenes'
    ? sceneRows(getRows(), load(key.value), getId, getStages ? getStages() : store.doc?.stage_scenarios)
    : arrange(getRows(), load(key.value), getId));
  function move(visible,from,to) {
    const all = rows.value.map(getId);
    const result = moveVisible(all,visible,from,to);
    if (result!==all) save(key.value,result);
  }
  return { rows, move, reset:()=>save(key.value,[]), changed:computed(()=>load(key.value).length>0) };
}

// All scene pickers share the same scoped preference, but use their own document.
export function useSceneEntries(getDoc) {
  return useDisplayOrder('scenes', () => Object.entries(getDoc()?.scenarios ?? {}),
    ([id]) => id, () => getDoc()?.stage_scenarios).rows;
}

export function useSceneReferences(getDoc, getRows) {
  const scenes = useSceneEntries(getDoc);
  return computed(() => sceneReferences(getRows(), scenes.value.map(([id]) => id)));
}

const bindings = new WeakMap();
const visibleIds = el => Array.from(el.children).filter(e=>e.hasAttribute('data-order-id')).map(e=>e.dataset.orderId);
export const vSortView = {
  mounted(el, binding) {
    let before, anchor;
    const sortable = Sortable.create(el,{
      draggable:'>[data-order-id]', handle:'.order-grip', forceFallback:true, fallbackTolerance:4, fallbackOnBody:true,
      animation:140, ghostClass:'order-ghost', fallbackClass:'order-moving',
      onChoose({item}) { before=visibleIds(el); anchor=item.nextSibling; },
      onEnd({item,oldDraggableIndex:from,newDraggableIndex:to}) {
        if (!before || from===to || item.parentNode!==el) return;
        // Restore Vue’s DOM before committing the keyed reorder.
        el.insertBefore(item,anchor?.parentNode===el ? anchor : null);
        bindings.get(el)?.move(before,from,to);
      }
    });
    function keyboard(event) {
      if (!event.target.closest('.order-grip') || !['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)) return;
      const row = event.target.closest('[data-order-id]'); if (row?.parentNode!==el) return;
      event.preventDefault(); event.stopPropagation();
      const ids = visibleIds(el), from = ids.indexOf(row.dataset.orderId);
      bindings.get(el)?.move(ids,from,from+(['ArrowUp','ArrowLeft'].includes(event.key)?-1:1));
      requestAnimationFrame(()=>{ if(row.isConnected) {row.querySelector('.order-grip')?.focus({preventScroll:true});row.scrollIntoView({block:'nearest'});} });
    }
    el.addEventListener('keydown',keyboard);
    bindings.set(el,{sortable,keyboard,move:binding.value});
  },
  updated(el,binding) {bindings.get(el).move=binding.value;},
  beforeUnmount(el) {
    const b=bindings.get(el);
    el.removeEventListener('keydown',b.keyboard);b.sortable.destroy();bindings.delete(el);
  }
};
