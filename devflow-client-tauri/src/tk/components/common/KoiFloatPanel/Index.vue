<template>
    <Teleport to="body">
        <div v-show="panelVisible" ref="panelRef" class="koi-float-panel" :class="{ 'is-fullscreen': isFullscreen, 'is-pinned': pinned }" :style="panelStyle">
            <header ref="handleRef" class="koi-float-panel__header" :class="{ 'is-drag-disabled': dragDisabled }">
                <div class="koi-float-panel__title-wrap">
                    <strong class="koi-float-panel__title">{{ title }}</strong>
                    <span v-if="subtitle" class="koi-float-panel__subtitle">{{ subtitle }}</span>
                    <slot name="subtitle" />
                </div>
                <div class="koi-float-panel__actions" @pointerdown.stop @mousedown.stop>
                    <slot name="actions-before" />
                    <el-tooltip v-if="showPin" :content="pinned ? '取消固定' : '固定位置'" placement="bottom" :disabled="!panelVisible">
                        <button type="button" class="koi-toolbar-btn" :class="{ 'is-active': pinned }" :aria-label="pinned ? '取消固定' : '固定位置'" @click="togglePinned">
                            <KoiGlobalIcon name="koi-affixed" size="16" />
                        </button>
                    </el-tooltip>
                    <KoiShellHeaderActions :enabled="panelVisible" :is-fullscreen="isFullscreen" @minimize="onMinimize" @toggle-fullscreen="onToggleFullscreen" @close="onClose" />
                </div>
            </header>
            <div class="koi-float-panel__body">
                <slot />
            </div>
        </div>
    </Teleport>
    <KoiShellMinimizedDock :stack-index="dockStackIndex" :title="title" :visible="minimized" :tooltip="minimizeTooltip" @restore="restoreFromDock" />
</template>

<script lang="ts" setup>
/**
 * 可复用浮动面板：固定定位、标题栏拖动、固定、最小化、应用内全屏；无遮罩，不挡背后页面。
 */
import { computed, ref, watch, type CSSProperties } from "vue";
import { useDraggable, useWindowSize } from "@vueuse/core";
import KoiShellHeaderActions from "@tk/components/common/KoiWindowShell/KoiShellHeaderActions.vue";
import KoiShellMinimizedDock from "@tk/components/common/KoiWindowShell/KoiShellMinimizedDock.vue";
import { useKoiWindowShell } from "@tk/composables/useKoiWindowShell.ts";

const props = withDefaults(
    defineProps<{
        /** 会话是否打开（最小化时仍为 true，完全关闭为 false） */
        modelValue: boolean;
        /** 标题 */
        title: string;
        /** 副标题（如当前任务 id） */
        subtitle?: string;
        /** 面板宽度（px），全屏时忽略 */
        width?: number;
        /** 面板高度（px），全屏时忽略 */
        height?: number;
        /** 视口 left */
        left: number;
        /** 视口 top */
        top: number;
        /** 固定后禁止拖动 */
        pinned?: boolean;
        /** 应用内全屏偏好（打开时作为初始全屏） */
        fullscreen?: boolean;
        /** 是否显示固定按钮 */
        showPin?: boolean;
        /** 最小化浮标提示 */
        minimizeTooltip?: string;
        /** 层叠顺序 */
        zIndex?: number;
    }>(),
    {
        subtitle: "",
        width: 400,
        height: 200,
        pinned: false,
        fullscreen: false,
        showPin: true,
        minimizeTooltip: "恢复窗口",
        zIndex: 3100
    }
);

const emit = defineEmits<{
    "update:modelValue": [value: boolean];
    "update:left": [value: number];
    "update:top": [value: number];
    "update:pinned": [value: boolean];
    "update:fullscreen": [value: boolean];
    close: [];
}>();

const panelRef = ref<HTMLElement | null>(null);
const handleRef = ref<HTMLElement | null>(null);
/** 实际显示态；最小化时为 false，且不改 modelValue，以便内容会话保持。 */
const panelVisible = ref(false);

const { minimized, fullscreen, minimize, restoreFromDock, toggleFullscreen, clearMinimized, dockStackIndex } = useKoiWindowShell(panelVisible, () => props.fullscreen);

const isFullscreen = computed(() => fullscreen.value);
const dragDisabled = computed(() => props.pinned || isFullscreen.value);
const { width: viewportWidth, height: viewportHeight } = useWindowSize();
/** 小视口仍须能操作标题栏，实际尺寸同时用于位置边界计算。 */
const panelWidth = computed(() => Math.min(props.width, viewportWidth.value));
const panelHeight = computed(() => Math.min(props.height, viewportHeight.value));

watch(fullscreen, value => {
    if (props.fullscreen !== value) emit("update:fullscreen", value);
});

/**
 * 将坐标钳制在视口内。
 */
function clampPosition(left: number, top: number) {
    const maxLeft = Math.max(0, viewportWidth.value - panelWidth.value);
    const maxTop = Math.max(0, viewportHeight.value - panelHeight.value);
    return {
        left: Math.min(Math.max(0, Number.isFinite(left) ? left : 0), maxLeft),
        top: Math.min(Math.max(0, Number.isFinite(top) ? top : 0), maxTop)
    };
}

const { x, y } = useDraggable(panelRef, {
    initialValue: { x: props.left, y: props.top },
    handle: handleRef,
    // 不可开 exact：exact 要求 event.target === 面板根节点，点标题文字无法起拖
    disabled: dragDisabled,
    preventDefault: true,
    onMove: () => {
        const clamped = clampPosition(x.value, y.value);
        if (clamped.left !== x.value) x.value = clamped.left;
        if (clamped.top !== y.value) y.value = clamped.top;
    },
    onEnd: () => {
        const clamped = clampPosition(x.value, y.value);
        x.value = clamped.left;
        y.value = clamped.top;
        emit("update:left", clamped.left);
        emit("update:top", clamped.top);
    }
});

watch(
    () => [props.left, props.top, panelWidth.value, panelHeight.value, viewportWidth.value, viewportHeight.value] as const,
    ([left, top]) => syncPosition(left, top),
    { immediate: true }
);

/** 恢复旧位置或屏幕变化时校正并回写，固定状态也不能让面板留在视口外。 */
function syncPosition(left: number, top: number) {
    const clamped = clampPosition(left, top);
    x.value = clamped.left;
    y.value = clamped.top;
    if (props.left !== clamped.left) emit("update:left", clamped.left);
    if (props.top !== clamped.top) emit("update:top", clamped.top);
}

watch(
    () => props.modelValue,
    open => {
        if (open) {
            syncPosition(props.left, props.top);
            panelVisible.value = true;
        } else {
            panelVisible.value = false;
            clearMinimized();
        }
    },
    { immediate: true }
);

/** 业务侧再次 open（如切换 taskId）时，若处于最小化则自动恢复显示。 */
watch(
    () => props.subtitle,
    () => {
        if (props.modelValue && minimized.value) {
            restoreFromDock();
        }
    }
);

const panelStyle = computed((): CSSProperties => {
    const base: CSSProperties = { zIndex: props.zIndex };
    if (isFullscreen.value) {
        return { ...base, left: "0", top: "0", width: "100vw", height: "100vh" };
    }
    return {
        ...base,
        left: `${x.value}px`,
        top: `${y.value}px`,
        width: `${panelWidth.value}px`,
        height: `${panelHeight.value}px`
    };
});

function togglePinned() {
    emit("update:pinned", !props.pinned);
}

function onMinimize() {
    minimize();
}

function onToggleFullscreen() {
    toggleFullscreen();
}

function onClose() {
    clearMinimized();
    panelVisible.value = false;
    emit("update:modelValue", false);
    emit("close");
}
</script>

<style scoped lang="scss">
.koi-float-panel {
    position: fixed;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    pointer-events: auto;
    background: var(--el-bg-color-overlay);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 10px;
    box-shadow: var(--el-box-shadow);
}

.koi-float-panel.is-fullscreen {
    border-radius: 0;
    box-shadow: none;
}

.koi-float-panel__header {
    display: flex;
    flex-shrink: 0;
    gap: 8px;
    align-items: center;
    min-height: 44px;
    padding: 6px 10px;
    cursor: move;
    user-select: none;
    touch-action: none;
    background: var(--el-fill-color-lighter);
    border-bottom: 1px solid var(--el-border-color-extra-light);

    &.is-drag-disabled {
        cursor: default;
    }
}

.koi-float-panel__title-wrap {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
}

.koi-float-panel__title {
    font-size: 13px;
    font-weight: 600;
    line-height: 1.2;
    color: var(--el-text-color-primary);
}

.koi-float-panel__subtitle {
    overflow: hidden;
    font-size: 12px;
    line-height: 1.2;
    color: var(--el-text-color-secondary);
    text-overflow: ellipsis;
    white-space: nowrap;
}

.koi-float-panel__actions {
    display: inline-flex;
    flex-shrink: 0;
    gap: 8px;
    align-items: center;
}

.koi-float-panel__actions .koi-toolbar-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    color: var(--el-text-color-regular);
    cursor: pointer;
    user-select: none;
    background: var(--el-fill-color-light);
    border: 1px solid var(--el-border-color-lighter);
    border-radius: 8px;
    transition: all 0.2s ease;

    &:hover,
    &.is-active {
        color: var(--el-color-primary);
        background: color-mix(in srgb, var(--el-color-primary-light-9) 78%, var(--el-fill-color-light));
        border-color: color-mix(in srgb, var(--el-color-primary) 38%, var(--el-border-color));
    }
}

.koi-float-panel__body {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    padding: 8px 10px 10px;
    overflow: hidden;
}
</style>
