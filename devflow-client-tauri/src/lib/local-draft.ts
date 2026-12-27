import { type Ref, shallowRef, watch, onBeforeUnmount } from 'vue';
import { onBeforeRouteLeave } from 'vue-router';
import { ElMessageBox } from 'element-plus';

type Editor = { name: string; save?: () => unknown };
// Local forms are not the model store draft. Never route Ctrl+S to the wrong document.
export const localEditor = shallowRef<Editor | null>(null);
export function useLocalDraft(dirty: Readonly<Ref<boolean>>, editor: Editor, ownGuard = false) {
  function clear() { if (localEditor.value === editor) localEditor.value = null; }
  watch(dirty, value => { if (value) localEditor.value = editor; else clear(); }, { immediate: true, flush: 'sync' });
  onBeforeUnmount(clear);
  if (!ownGuard) onBeforeRouteLeave(async () => {
    if (!dirty.value) return true;
    try {
      await ElMessageBox.confirm(`离开后，${editor.name}中的未保存修改将丢失。`, '放弃本页修改？', {
        type: 'warning', confirmButtonText: '放弃并离开', cancelButtonText: '继续编辑', closeOnClickModal: false
      }); return true;
    } catch { return false; }
  });
}
