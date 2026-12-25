/** 布局级任务控制台状态。页面只负责打开，面板由 Main 内浮窗统一挂载。 */

import { defineStore } from "pinia";
import { CACHE_PREFIX } from "@tk/config/index.ts";

/** 浮窗默认宽高（px） */
export const TASK_CONSOLE_PANEL_WIDTH = 800;
export const TASK_CONSOLE_PANEL_HEIGHT = 400;

/**
 * 计算默认右下角附近坐标，避免贴边。
 */
export function defaultTaskConsolePosition() {
    if (typeof window === "undefined") {
        return { left: 24, top: 24 };
    }
    const left = Math.max(16, window.innerWidth - TASK_CONSOLE_PANEL_WIDTH - 24);
    const top = Math.max(16, window.innerHeight - TASK_CONSOLE_PANEL_HEIGHT - 24);
    return { left, top };
}

const defaults = defaultTaskConsolePosition();

const useTaskConsoleStore = defineStore("taskConsole", {
    persist: {
        key: CACHE_PREFIX + "taskConsole",
        storage: localStorage,
        pick: ["posLeft", "posTop", "pinned", "fullscreen"]
    },
    state: () => ({
        /** 打开会话（含最小化）；完全关闭后为 false，用于挂载日志面板。 */
        expanded: false,
        /**
         * 可选聚焦的运行实例；不影响全局 WS 订阅。
         * 兼容旧字段名 taskId（持久化外）。
         */
        focusTaskId: "",
        /** 外部清理缓冲后递增，通知面板清空已显示行。 */
        resetKey: 0,
        /** 浮窗 left（px），相对视口。 */
        posLeft: defaults.left,
        /** 浮窗 top（px），相对视口。 */
        posTop: defaults.top,
        /** 固定后禁止拖动；关闭不清除。 */
        pinned: false,
        /** 应用内全屏偏好；关闭不清除。 */
        fullscreen: false
    }),
    getters: {
        /** 兼容旧调用：等同 focusTaskId。 */
        taskId(state): string {
            return state.focusTaskId;
        }
    },
    actions: {
        /**
         * 打开任务控制台；可选写入聚焦任务（不作为订阅前置）。
         */
        open(taskId?: string) {
            if (taskId) this.focusTaskId = taskId;
            this.expanded = true;
        },
        /**
         * 顶栏入口切换开/关。
         */
        toggle() {
            this.expanded = !this.expanded;
        },
        /**
         * 完全关闭（与最小化区分）。
         */
        close() {
            this.expanded = false;
        },
        /**
         * 设置或清除聚焦任务。
         */
        setFocusTaskId(taskId: string) {
            this.focusTaskId = taskId;
        },
        /**
         * 写入浮窗坐标（拖动结束或校正时）。
         */
        setPosition(left: number, top: number) {
            this.posLeft = left;
            this.posTop = top;
        },
        /**
         * 切换或设置固定。
         */
        setPinned(value: boolean) {
            this.pinned = value;
        },
        /**
         * 切换或设置应用内全屏。
         */
        setFullscreen(value: boolean) {
            this.fullscreen = value;
        },
        /**
         * 聚焦任务匹配时，清空面板已显示日志。
         */
        notifyCleared(taskId: string) {
            if (!taskId || this.focusTaskId === taskId) this.resetKey += 1;
        }
    }
});

export default useTaskConsoleStore;
