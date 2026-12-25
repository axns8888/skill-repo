# 按能力选择执行工具与配置

开发流程使用同一目标、权威计划、证据与验收，不绑定某个聊天工具。DSH 是可选执行工具，Orca 可提供所选路径的会话管理；当前协调者、工单执行者、会话创建者与结果收取者分别记录在 [项目工具协作约定](../assets/workflow/_plan/project/coordination.md)。

CLI 指 Bash、PowerShell 等终端执行方式；DSH、Multica、Orca 属于可选工具，具体执行者与模型/渠道分别选择。Multica 当前没有随附自动派发桥，按宿主手动使用与自动接入验收分别核实。

## 选择路径

| 本次需要 | 配置与前提 |
| --- | --- |
| 当前会话内完成有限目标或手动交接 | 沿用宿主规范及原记录，不为此启用扩展或安装工具 |
| 平台已提供独立新会话、持续唤醒及结果回收 | 参考 [session 示例](../assets/workflow/_plan/templates/execution-session.json)；平台按 runner claim/回调协议接入，不能仅依赖当前会话常驻 |
| 通过 Orca 主动创建并轮换执行会话 | 参考 [Orca 示例](../assets/workflow/_plan/templates/execution-orca.json)，单独启用 `axns-devflow-ext-orca-bridge` 附加项 bridge/controller；可直接接入已选择的 Codex/Claude 等执行者，无需 DSH |
| 明确选择 DSH 或其他执行方案 | 按该工具实际能力及扩展接入说明核实；原生子任务能力不代替新根会话、持续调度或结果收取 |

示例均默认 `execution.enabled=false`、`require_units=true`。它们只含现有 Schema 的字段，不携带账号、固定模型或机器路径。初始化仅分发示例，不改变 AGENTS.md、生效配置、已有路由或扩展开关。

## 配置与预检

1. 核实主检出、任务 cwd、record_dir、原 task-id、唯一计划与现有 owner/dispatch；检查活动写入者、HEAD/快照及配置所有者，避免另建同目标任务。
2. 按所需能力选择已授权的工具组合，在协作文档记录实际路径/版本及核验依据。无需使用的 DSH 等工具注明不适用，不将其安装、登录或接通设为前置条件。
3. 需要自动领取/回调时，在 AGENTS.md 明确启用 autopilot 及 `autopilot_config`。将示例中相关 execution 字段合并到该引用文件，保留现有模型表引用、用户预设、团队策略、能力开关和阶段门禁；未选择的示例保持不生效。不要将两套示例同时设为一个任务的启动入口。
4. Orca 路径替换 command.file 和桥脚本占位路径，核对实际加载位置、目标代理和 CLI 版本匹配指南。按原模型/渠道选择配置所需绑定；使用字面参数，不拼 shell。仅在选择 DSH 执行者时配置该执行者的入口，不能默认附加 `--dsh-bin`。
5. 核实当前工具能创建真实独立执行会话、按 dispatch 查询且有结果收取通道。已有 runner precheck 只证明任务判定条件，不证明 CLI 连通、控制器运行或模型真实可用；分别记录配置、进程和接管事实。
6. 明确控制器运行位置、有限 max-cycles/max-launches 或已有唤醒方、指定结果收取者和查询方式。条件核实后按已有授权显式保存执行配置并启动；普通初始化和阶段切换不重复索取原授权。未授权安装、账号和路由变更单独处理。

## 连续工单通用控制器入口

先通过正式入口登记原任务和短工单，再在主检出运行随附控制器。以下均为待替换的命令示例：

```text
node "<autopilot 技能目录>/scripts/runner.cjs" brief --project "<主检出>" --id "<原task-id>"
node "<autopilot 技能目录>/scripts/controller.cjs" --project "<主检出>" --id "<原task-id>" --watch --interval-ms 2000 --max-cycles 120 --max-launches 4
```

`controller.cjs` 按生效的 `execution.command` 驱动随附直接 DSH 桥，不自动挑选或切换工具；核心门禁默认拒绝 Orca 路线，`orca-controller.cjs` 已移至可选附加项 `axns-devflow-ext-orca-bridge`；`dsh-controller.cjs` 保留旧的直接 DSH 校验约束，新调用统一使用 `controller.cjs`。

`brief` 用于已有任务的有界诊断，不代替初始化或持权校验。控制器是有限进程，不自动生成下一工单；持权工作者保存证据和下一工单后 yield，由控制器驱动新会话 takeover。完整阶段达标才 complete。正常轮换不创建新业务任务或 worktree。

## 结果收取与替代

- 启动前确定谁收取事件或托管作业结果；未收到通知时按原 dispatch 查询权威状态，遵守平台事件/邮箱协议，不以可能吞信的邮箱轮询替代事件接收。
- 区分平台会话、控制器、工单回调和业务验收。控制器 exit 0、cycle_limit/launch_limit、回合 done 或消息已投递都不表示业务完成。控制器结束时核对剩余工单和持权，并由既定协调者/唤醒方续接；不得承诺未建立的监听。
- 可选工具不可用时，使用已授权且相容的替代组合；继续不受影响的工作。已有活动派发先查询并完成合法交权，unknown 不重复 start，不清持权/attempts，不静默改变模型/渠道。
- 首次接入至少保留双工单真实不同 session/owner/dispatch、第一 yield、第二 takeover、证据承接、complete 及结果已收取的记录。所选非 DSH 路径应在不配置 DSH 时独立通过；未执行项标为待验收。

已有项目升级时按 [增量升级提示词](../prompts/project-upgrade.md) 合并规范，初始化只补缺失文件，不覆盖已填写的协作表或生效配置。常驻守护、定时任务、安装副本同步和远程发布分别按授权处理。
