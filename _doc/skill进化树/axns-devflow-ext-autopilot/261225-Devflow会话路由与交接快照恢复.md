# Devflow 会话路由与交接快照恢复优化需求

> 状态：已批准并彻底修复（2026-12-25，本机验收通过）。以下三个问题均已按建议落地到 `axns-devflow-ext-autopilot` 源码并同步本机安装副本。

## 关联信息

- 主要技能：`axns-devflow-ext-autopilot`。
- 关联技能：`axns-devflow`。
- 安装副本：`C:/Users/ZHC/.agents/skills/axns-devflow-ext-autopilot`。
- 触发任务：SmartKB 原工单 `261224-A01-kb-access`，P4 多个短工单串行接续。
- 证据：[_plan/process/261224-A01-kb-access/evidence-kb-managed-provision-upstream.md](../../../../_plan/process/261224-A01-kb-access/evidence-kb-managed-provision-upstream.md)、[_plan/process/261224-A01-kb-access/evidence-kb-managed-ingest-live-or-contract.md](../../../../_plan/process/261224-A01-kb-access/evidence-kb-managed-ingest-live-or-contract.md)、[_plan/process/261224-A01-kb-access/evidence-dev-mode-followup.md](../../../../_plan/process/261224-A01-kb-access/evidence-dev-mode-followup.md)。

## 问题一：项目路由已配置但 runner 不持久化实际路由

### 事实

- 项目模型表已有 `dsh / super-gpt / gpt-6.2-sol / high`；DSH 会话请求头事件明确记录 `explicitEffort=true`。
- `_plan/autopilot.json` 仅有 `execution.enabled=true`、`adapter=session` 和 `require_units=true`，没有 `model_config_file`、`tiers` 或 `models`。
- 执行者按 CLI 显式传入 provider/model/reasoning 后可以 claim，但 runner 返回的 request route 仍为 `null`，无法在 brief/receipt 中证明 effective route。
- 这导致用户无法判断 Devflow 配置是否真的控制了子智能体；实际模型证据和任务回执之间断链。

### 建议

1. 支持 `model_config_file` 或内联 `tiers/models` 的单一权威配置，并在 `claim`、`takeover`、`brief`、receipt 中保存解析后的 `effective_route`。
2. 当短工单要求的 route 与实际平台请求头不匹配，或 route 无法确认时，claim 应明确返回 `route_unverified`，而不是只显示 `route=null`。
3. 回执同时记录 `executor`、`provider`、`model`、`reasoning`、平台 session-id 和验证来源，区分“配置声明”“启动选择”“实际请求头”。
4. 提供命令/检查输出，显示项目配置来源、阶段 tier、短工单覆盖和实际请求头；不要求用户读取内部日志。

### 验收场景

- 项目配置 `model_config_file` 指向 SmartKB 模型表；新短工单 brief 显示 `effective_route`，claim 后 receipt 同样包含它。
- 用错误模型或错误强度 claim 应拒绝；用真实匹配请求头 claim 应通过。
- 不改变既有任务的已保存 route 快照；改配置只影响后续派发。

## 问题二：yield 后工作区变化没有受支持的重基线恢复

### 事实

- 一个短工单成功 `yield` 后，下一短工单因工作区在交接后新增了已授权开发成果而被 runner 判定 `handoff_worktree_changed`。
- `resume-yield` 只能返回旧回执 duplicate；`prepare` 和新 claim 均被阻断。
- 当前没有官方的“保留旧回执、接纳当前工作区为新观察快照、继续同一 task-id/阶段”的命令。
- 协调者为保留用户成果，只能在协调锁内手工保存证据并重写 stage 元数据进行受控 rebaseline；这属于高风险人工操作，容易破坏审计链。

### 建议

1. 增加明确的 `runner rebaseline` 或 `handoff-reconcile` 命令，仅允许当前阶段 `ready`、无活动窗口、旧回执为 `yield`、HEAD 未变且用户/协调者提供非空证据时使用。
2. 命令必须保留旧 receipt 和旧 snapshot，新增 `rebase_from_snapshot`、`rebase_to_snapshot`、`rebase_evidence`、`rebase_by`、时间和原因，写入独立事件。
3. 默认只接纳当前工作区，不删除、重置、clean、stash 或覆盖业务文件；新快照必须由 runner 重新计算。
4. rebaseline 后下一短工单的 request 应保留 `previous_dispatch_id`、`previous_owner`、`previous_session_id` 与新 snapshot，供审计和恢复。
5. 如果存在无法归属的并发写入，命令应拒绝并输出路径摘要，而不是让协调者手动编辑 stage。

### 验收场景

- A 短工单 yield 后只新增授权证据文件：rebaseline 生成可追溯新 receipt/事件，旧 receipt 不变，下一短工单可 claim。
- HEAD 变化、活动窗口存在、旧回执不是 yield、证据为空或快照无法读取：拒绝 rebaseline。
- 重启 runner 后仍能从旧回执和新快照恢复，不重复派发或清零 attempts。

## 问题三：执行入口与 runner 版本/命令契约可能不一致

### 事实

- 执行者报告在其会话中调用 `runner yield` 返回“未知命令”，但同一安装副本的 `runner.cjs --help` 显示存在 `yield`。
- 这导致执行者无法正式交回窗口，父协调者只能核实停止后调用 `interrupt`，增加失败次数并留下 active window 风险。
- 当前 request/callback 没有在每次派发中明确回显 runner 可执行文件、版本/文件摘要和命令契约。

### 建议

1. 派发 request 固定 `runner_path`、runner 文件摘要、支持命令列表和 callback 参数。
2. takeover 前执行只读兼容检查；若 runner 版本不兼容，拒绝占用业务窗口并返回明确 `runner_incompatible`。
3. `yield/handoff/interrupt` 失败时保存真实 stderr、命令摘要和窗口状态，提供父协调者可执行的恢复建议。
4. 同一任务在不同会话中不得静默使用另一个 runner 安装副本。

### 验收场景

- 执行者在与父会话不同的安装环境中，takeover 前能发现命令契约不一致，不产生 active window。
- 命令失败后窗口状态、stderr 摘要和恢复命令可从 brief 读取。
- 同一 dispatch 的回调只能由匹配 runner 版本执行。

## 建议优先级与停止条件

1. P0：补齐 effective route 和 runner 版本契约，避免继续产生无法审计的执行窗口。
2. P0：提供受控 rebaseline，解决当前最常见的交接阻断。
3. P1：完善 session adapter 的自动收取、停止和交接；不要把 active window 长时间留给父会话人工轮询。
4. 本需求只要求技能/扩展优化研究和交接记录，不要求本轮直接修改技能安装副本。

## 当前状态

**已修复并完成本机验证**（2026-12-25）：

- 问题一：新增 `scripts/lib/contract.cjs` 与 `runner route`；`request`/`brief`/`yield`/`complete`/`fail` 回执记录 `effective_route`、`route_status`、`route_source`、`route_evidence`、`executor/provider/model/reasoning` 与会话来源；`claim` 对未确认路由返回 `route_unverified` 与 `required_evidence`。
- 问题二：新增 `runner rebaseline`，严格校验阶段 `ready`、无活动窗口、旧回执为 `yield`、HEAD 未变、证据与原因非空、无未归属并发写入；保留旧回执与旧快照，新增 `rebase_*` 字段和 `handoff_rebaseline` 事件，下一短工单保留 `previous_dispatch_id/previous_owner/previous_session_id`。
- 问题三：派发与 callbacks 固定携带 runner 路径、文件摘要与命令列表；`takeover` 及全部回调执行前核对 `runner_incompatible`；适配器失败保留 stderr、命令身份与恢复建议。
- 本机验证：新增 2 项定向回归测试；`tests/autopilot-runner.test.cjs` + `tests/autopilot.test.cjs` 共 72/72 通过；全仓 `npm test` 312 项（311 通过、1 跳过、0 失败）；`npm run skills:lock/check/sync` 已同步本机 `C:/Users/nikos/.agents/skills/axns-devflow-ext-autopilot`；两会话真实 runner 接续复验通过（会话 A yield → 新增授权成果 → brief → rebaseline → 会话 B claim/takeover/route，旧回执保持不变且 `route_status=route_verified`）。
