# 与 devflow 派发链的边界

- 技能：orca-cli（主要观察对象）；关联 orchestration、axns-devflow、axns-devflow-ext-autopilot。
- 日期 / 来源：2026-11-25（Asia/Shanghai）；用户要求评估 dsh、multica、orca、cli 的调用关系。本记录承载"cli"一层的观察结论，实际改动落在 devflow 侧。
- 加载路径 / 版本：`C:/Users/nikos/.claude/skills/orca-cli/SKILL.md`、`.../orchestration/SKILL.md`；均为读取运行时指南的发现桩，未核实其对应的 Orca 二进制版本。
- 移交标识：orca-cli/261125-与devflow派发链的边界.md
- 关联记录：[执行平台适配器与调用边界](../axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md)、[执行平台调用关系与优先级口径](../axns-devflow/261125-执行平台调用关系与优先级口径.md)、[SmartKnora 单工作区与 worktree 按需启用](../axns-devflow/261121-SmartKnora单工作区与worktree按需启用.md)。
- 状态：待用户评审。本记录**不建议修改** `orca-cli`／`orchestration` 源码（本仓库无其可维护源码，且属平台内置技能）；建议的改进全部落在 devflow 基线技能，由关联记录承担实施。

## 事实与需求

用户所说的 "cli" 在本仓库语境下实际指两个并存的命令行层面，二者都能启动 Orca 会话，但语义不同。

| 层面 | 入口 | 是否携带 devflow 运行态 |
| --- | --- | --- |
| devflow 派发链 | `runner.cjs` → `command.cjs` → `adapters/orca-bridge.cjs` → `ORCA agent launch` | 是：写 `_plan/autopilot/<task-id>/orca/<dispatch>.json` 与 `.request.json`，按 `dispatch_id` 幂等，跨平台互斥 |
| Orca 原生技能 | `orca-cli`／`orchestration` 桩 → `ORCA skills get …` → 直接执行 `ORCA …` | 否：不写 devflow 运行态，不参与持权与回调 |

`orca-cli` 与 `orchestration` 的 SKILL.md 都要求先解析本次会话的 CLI（`ORCA_CLI_COMMAND` → `ORCA_DEV_REPO_ROOT` → Linux 用 `orca-ide` → 否则 `orca`），再取版本匹配指南。`orca-bridge.cjs:13` 的解析规则与之一致（`ORCA_CLI_COMMAND`，Linux 回退 `orca-ide`，其余 `orca`），因此"用哪个可执行文件"这一层没有冲突，冲突在**派发后的账务**。

`orchestration` 的描述明确它用于"把工作分到独立 Orca worker 并把结果取回"，包括 supervisor、任务 DAG、决策门。这与 devflow 的"任务工单 + 持权 + 证据回调"是两套并行机制。若同一 task-id 同时走两条，会出现两个活动写入者，而 devflow 侧的 `window.json` 无法感知 `orchestration` 启动的会话。

## 预期与边界

期望行为：在同一开发任务内，会话的创建与结果回收只走一条路径。devflow 已登记任务用桥；非任务类操作（浏览、查看、终端、工作区信息）用 `orca-cli`；需要 Orca 原生监督／DAG 能力时，该工作不应同时是 devflow 持权任务。

不纳入本记录的实施范围：不修改 `orca-cli`／`orchestration` 的任何文件；不向其提交需求；不改动 Orca 运行时。若未来确需修改，须先定位可维护源码并取得用户批准，按 [Orca 主动自动换窗实测与必要条件](../axns-devflow-ext-autopilot/261125-Orca主动自动换窗实测与必要条件.md) 第 6A 节的既有约定处理。

## 候选改进与验收场景

改进落点（在 devflow 侧）：在 `axns-devflow/references/tool-integration.md` 的工具协作表补一行分工，并在 `axns-devflow-ext-autopilot/references/platforms.md` 补一段边界。详见两份关联记录。

验收场景：

- 输入：任务已由 `runner.cjs claim` 取得 `window.json`。期望：文档要求先按原 `dispatch_id` 查询或 `interrupt` 交权，才能改用 `orchestration`；不得并行。
- 输入：仅用 `orca-cli` 查看工作区或读终端输出。期望：不写 `_plan/autopilot/`，不影响持权（现状已满足，需文档写明，避免误以为必须经桥）。
- 输入：`orchestration` 启动的执行者尝试 `runner.cjs claim`。期望：由既有 owner/dispatch 约束拒绝，或要求先取得合法执行权；不新增机械拦截，但文档须说明该尝试不会自动被识别为同一任务。
- 反例：同一 task-id 出现 `.worktrees/<task-id>` 与 `orchestration` 新建的 worker 工作区并存。期望：按 worktree 边界记录判定为冲突配置，先停用一种再继续。

## 用户评审决定

待评审。本记录本身无需批准改动；其验收场景作为关联记录的实施依据。

## 实施及复验（批准后填写）

本记录不产生源码改动。若后续确需改动平台内置技能，须先补源码定位与授权范围。实际改动与其复验记在关联记录中。
## 2026-11-25 用户补充与实施范围

用户明确：cli 是 Bash、PowerShell 等终端执行方式；Multica 是与 DSH 类似的可选工具；控制器名称去掉 DSH 前缀。该补充取代本记录中 CLI 指代待确认、Multica 仅作为占位，以及建议保留平台冠名入口的旧判断。工具定位与自动适配器是否已实现须分开描述。

本批源码与模板使用通用 `controller.cjs`，保留 `orca-controller.cjs` 兼容别名和 `dsh-controller.cjs` 的直接 DSH 校验；按项目配置选择随附桥，不新增 Multica 自动桥、不修改平台内置技能。宿主文档统一终端/工具/执行者和路径判定，补充单一派发链边界。Orca 原生直接派发不携带 devflow 运行账务，随附 orca-bridge 已有 dispatch 幂等及落盘机制。

实现与验证以 [本批实施评审](../../评审/261125-Orca自动执行闭环优化方案.md) 为准；原候选中的 shim 校验、跨技能依赖错误提示尚未实施，不能将本记录全部标为完成。真实平台与安装副本同步仍未执行。
