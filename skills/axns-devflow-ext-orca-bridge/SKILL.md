---
name: axns-devflow-ext-orca-bridge
description: axns-devflow-ext-autopilot 的可选 Orca 桥接附加项。默认完全不启用；仅在用户明确要求使用 Orca 承载连续自动换窗时单独开启，并需显式设置 AXNS_ORCA_BRIDGE_OPT_IN=1。核心自驱调度技能已硬门禁拒绝 Orca 路线。
metadata:
  version: "1.0.0"
---

# Orca 桥接附加项（默认关闭）

本附加项从 `axns-devflow-ext-autopilot` 拆出，包含 Orca 桥、Orca 控制器别名、禁用状态安装计划及平台文档。核心技能不包含也不调用这些文件。

## 显式启用条件

1. 用户明确要求使用 Orca 承载执行会话。
2. 单独加载本附加项（不随核心自动加载）。
3. 设置环境变量 `AXNS_ORCA_BRIDGE_OPT_IN=1`；核心 `config()` 与 `runner automation --adapter orca --allow-orca` 均检查该开关。
4. 项目 `execution.command.args` 指向本附加项 `scripts/adapters/orca-bridge.cjs`。

未满足以上条件时，核心技能一律拒绝 Orca 路线，不会自动探测、启动或拉起 Orca。

## 内容

- `scripts/adapters/orca-bridge.cjs`：Orca 命令桥（start/query）。
- `scripts/adapters/orca.cjs`：禁用状态自动化安装计划生成器。
- `scripts/orca-controller.cjs`：旧控制器兼容别名，委托核心 `controller.cjs`。
- `references/`：平台接入、执行方式选型、模型与交接文档。
