# 执行配置示例

这些文件是待选择、待核实的配置示例，不是项目生效配置，也不表示工具已接入。使用前阅读 [执行接入](../../../../references/execution-setup.md)，将所需字段有界合并到主检出 `AGENTS.md` 的 `autopilot_config` 引用文件。

| 示例 | 使用条件 |
| --- | --- |
| [execution-session.json](execution-session.json) | 已核实的平台可独立创建新执行会话，并有后续唤醒和结果收取机制；不指定 DSH |
| [execution-orca.json](execution-orca.json) | 使用单独启用的 `axns-devflow-ext-orca-bridge` 附加项 bridge/controller 管理会话；DSH 不必安装或登录 |

CLI 表示 Bash/PowerShell 等终端执行方式；DSH、Multica、Orca 是可选工具。命令桥控制器入口统一为 `controller.cjs`；此处没有 Multica 自动桥示例，不凭工具名称推断接入已完成。

两者均默认关闭执行，启用短工单；不会创建 AGENTS.md、任务、平台会话或定时任务。既有项目保留现有模型路由、能力开关、并发策略和阶段门禁；不要整文件覆盖。未知说明保留在项目协作文档，不添加到拒绝未知字段的执行 JSON。
