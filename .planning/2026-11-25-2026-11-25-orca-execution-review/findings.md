# Findings & Decisions

## Requirements
- 主要来源：_doc/skill进化树/axns-devflow-ext-autopilot/261125-Orca主动自动换窗实测与必要条件.md。
- 提供如何优化执行的评审和具体落点，保持一个业务任务和唯一计划。

## Research Findings
- 新需求记录了外机 Orca 1.4.266 / Codex 两会话主动轮换；本机未取得原始回执，按来源转述。
- 已有 orca-controller.cjs、orca-bridge.cjs 及 takeover/yield/恢复协议。
- _plan/autopilot.json 配置 session / require_units=false，不满足随附 Orca 控制器的 command / require_units=true 条件；不据此否定 session 平台能力。
- AGENTS.md 已启用 autopilot/worktree；_plan/project/coordination.md 的未启用说明过时。
- 用户已暂存新需求及一份 worktree 记录的移动，保持原样。

## Technical Decisions
| Decision | Rationale |
|----------|-----------|
| 优先预检与结果回收 | 实测失败点多属于入口、身份、路径和回执职责。 |

## Issues Encountered
| Issue | Resolution |
|-------|------------|
| 外机证据路径不在本机 | 不声称已复现或已完成真实平台复验。 |

## Resources
- skills/axns-devflow-ext-autopilot/scripts/orca-controller.cjs
- skills/axns-devflow-ext-autopilot/references/platforms.md
- skills/axns-devflow/references/tool-integration.md

## Review Results
- 复用现有实现，按入口规则、预检/结束摘要、验证工具、真实验收四批实施。
- tests/orca-controller.test.cjs 共 18 项全部通过；采用 mock CLI，不代表真实平台复验。
- 现有测试已覆盖启动未知不重派、controller 上限和短时锁，不重复描述为完全未实现。
- 交付文档：_doc/评审/261125-Orca自动执行闭环优化方案.md。

## User Clarification: 2026-11-25
- 用户明确：DSH 在当前实际启动中不能独立承担全部开发流程，换窗和新会话需要 Orca；DSH 不具有唯一或必选地位，工具限制不能使整个流程停滞。
- 修订原则：以能力选择工具组合，当前 Orca 承担会话生命周期；无 DSH 路径应可独立交付。
- 静态发现：autopilot SKILL/platforms 中“DSH 已具原生子智能体时优先”需限定到具体能力，不能当整条路径优先规则。
- 加入替代路径、局部阻塞、执行权核实及模型授权边界，不把更换工具等同自由更换路由。

## Template implementation authorized: 2026-11-25
- 用户要求配置模板匹配最新流程与工具解耦变化。
- worktree status --summary：启用，tasks=[]，无活动任务持权冲突。本轮为配置模板与项目约定维护，在当前源码工作区沿用唯一 .planning 记录，不创建竞争业务任务。
- init-workflow 从 assets/workflow 复制资源并保留所有现有文件；新增模板可通过此路径分发，无需更改已有配置或启用扩展。
- 计划增加能力分工/结果收取/替代路径字段（Markdown）、默认禁用的 session/Orca 示例和接入说明，保持现有严格 JSON Schema。

## Final implementation and evidence
- 通用 model-routing 模板保留 project_balanced 标识，默认各场景沿用 codex_main；mixed/dsh 预设和个人常用模板路由保留。现有模型配置不自动迁移。
- model-page 新建 execution 配置 require_units=true；新增回归验证旧 explicit false/capabilities 保留，保存不创建运行态。
- npm run validate：274 tests，273 pass，1 skipped，0 fail，约393.3秒。
- 最终默认值变更后定向 node --test tests/model-page.test.cjs tests/model-template.test.cjs tests/workflow-init.test.cjs：50 pass，0 fail。
- 本批只实施模板及其生成/使用规则；不包含自动平台 doctor/controller 持久摘要/真实 smoke 部署，不宣称真实平台已复验。

## 用户追加口径（2026-11-25）
- cli 表示 Bash、PowerShell 等终端执行；不是 orca-cli 技能别名，也不是模型执行器枚举。
- Multica 与 DSH 一样属于可选工具；仓库尚未随附 Multica 自动派发桥。
- 通用 controller.cjs 接替文档中的平台冠名入口；旧 Orca 通用入口和 DSH 专用入口保留兼容，白名单与持权机制不变。
- 新需求记录原有“保留命名”建议被本次用户明确命名要求取代。shim 前置校验等其他候选功能未纳入这三项实现。
