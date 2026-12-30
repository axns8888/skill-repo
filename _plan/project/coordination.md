# skill-repo 工具协作约定

状态：按本仓库现有文件核实，2026-11-25；平台账号/运行态未经本文件验证。

## 事实源与职责

| 事项 | 本仓库事实源 | 约定 |
| --- | --- | --- |
| 技能源码和版本 | `skills/` 下技能文件 | 对应 `SKILL.md` 是版本元数据来源；README 展示记录需同步 |
| 技能内容完整性 | `skills.lock.json`、`scripts/skills-local.cjs` | 改动后更新锁并校验；锁通过不等于测试或平台验收通过 |
| 命令及运行环境 | `package.json`、`.nvmrc`、`engines.node` | 使用仓库声明的 Node 环境；具体命令须实际执行后才记为验证证据 |
| 跨会话任务计划 | `.planning/.active_plan` 指向的计划目录 | 按当前任务选择器接续；不要将同一任务另复制到 `_plan/process/` |
| 通用流程骨架 | `_plan/` | 提供本仓库可维护的 devflow 约定入口；与现有 `.planning` 活动计划用途区分，不追溯复制旧任务 |
| 本机安装副本 | `docs/local-development.md` 所述目标及本地收据 | 仅在明确授权同步后操作；不作为仓库源码事实源 |

## 工具与执行边界

| 工具 | 本仓库职责 | 使用边界 |
| --- | --- | --- |
| Git | 记录源码、模板、测试和需求文档变更 | 开始前检查状态/diff；保留其他未提交改动，不擅自重置、覆盖或清理 |
| Node.js / npm | 脚本、定向测试和仓库验证 | Node 版本依据 `.nvmrc` 与 `package.json`；报告实际执行命令和结果 |
| skills-local 脚本 | 更新锁、校验及按授权同步技能 | `verify` 不代替测试；`sync` 会影响安装目标，须按任务授权执行 |
| Agent 会话/子代理 | 按不重叠文件范围并行审查或实现 | 主会话核实目标和工作区，负责跨模块整合、复核及最终验证 |

扩展状态：仓库根 `AGENTS.md` 已声明 autopilot，task_workspace=single，未声明 worktree；integration_branch=main，并引用 `_plan/autopilot.json`。该配置当前为 execution.enabled=true、adapter=session、require_units=false；声明和配置不证明平台唤醒、控制器或新会话已运行。项目维护按实际所有者及冲突检查执行，仅在明确启用隔离扩展后按其规则登记；不因本轮模板更新自动派发或修改生效配置。

任务计划以当前被选中的 `.planning/.active_plan` 为准。新项目级执行约定只记录稳定事实，不复制具体任务计划；如未来迁移计划载体，应一次性明确旧记录归档与新权威入口，不能同时维护两份活动计划。单工作区调度器另读 `_plan/.active_plan`，仅反映已登记任务。不得将手动计划指针复制为调度指针，调度任务为零也不表示项目没有工作。

CLI 表示 Bash、PowerShell 等终端执行方式；DSH、Multica、Orca 是可选工具。分别记录工具、终端入口、执行者和模型/渠道。核心自驱扩展采用会话与直接 DSH 路线；Orca 连续换窗桥已拆分为默认关闭的附加项，不以安装或自动执行开关代替用户授权。

## 执行能力与可选工具

- DSH 为可选工具，当前协调入口不决定整个项目的执行依赖；按任务需要核实新根会话、持续调度、查询和结果收取提供者。
- 所选 Orca 路径可由 bridge/controller 接入已选代理，不以配置/登录 DSH 为前置。平台版本、代理可用性和真实接入结果仍需在执行环境核实。
- 本仓库本轮未部署后台 controller 或通知监听；结果收取责任在真实启动前明确，控制器有限上限不代表任务完成。
- 配置模板源码位于 skills/axns-devflow/assets/workflow/_plan/templates；本仓库现有 execution 配置与 model-routing.json 保持原值，不自动套用示例。
- 工具缺口只影响相关工单；替代前核实原派发与执行权，沿用唯一 .planning 计划，不静默更改模型/渠道。
