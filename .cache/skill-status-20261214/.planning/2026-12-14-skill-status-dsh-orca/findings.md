# 发现

## 项目要求与方案覆盖
- 项目 AGENTS.md 启用了 autopilot、worktree，并指定 `_plan/autopilot.json` 与 `main` 集成分支；与 devflow 两项可独立、按任务需要使用的设计一致。
- 当前 `_plan/autopilot.json` 实际为 `enabled=true, adapter=session, require_units=false`。它是宿主 claim/callback 接入，不等于已配置 Orca bridge 自动启动；`autopilot status` 为零任务、无已登记持权。不要因本次状态查询新登记任务。
- `_plan/guides/execution-setup.md` 和评审方案已经满足工具解耦、Orca 新会话与有限 controller、DSH 可选、不可重复 start/unknown 保持持权、收件与真实双工单验收分层等近期方案要求。方案明确自动化/doctor 与首次真实验收未完成。
- `_plan/autopilot.json` 的功能门能力显示启用，但本次检查显示 `worktree status --summary` 有 0 个登记任务，四个 Git worktree 均未注册为运行中任务；status 不表示扩展坏了。`worktree doctor` 正常报告无未注册 worktree 和无锁，但 `consistent_snapshot=false`，与主检出的大量既有用户修改一致。

## 新鲜度
- 本机 main 为 `25af869`，落后 `origin/main` 一个提交；最新远端 `bac61dc`（2026-11-27）只更新 `axns-config-dsh-multica-runtime` 的 `0.2.1` 规则/README/operations 与技能锁。
- 本工作树已有大量用户修改、未跟踪资料，且包含同一 Multica runtime 技能文件和 skills.lock 变更；因此不拉取、重置、重建锁或同步安装。审计文档本地 commit `1698891` 后，对 `HEAD:main` 的 push 因本地分支落后 origin/main 被远端以 non-fast-forward 拒绝；未执行 pull/rebase/autostash，以免在已修改文件上造成冲突。远端变化需先审查后合并，不能安全地自动“拉最新”。
- Node `v24.21.0` 与 `.nvmrc` 匹配。`node scripts/skills-local.cjs verify` 通过。
- `npm run skills:check` 失败：Codex/DSH 多项生效副本与本地 skills.lock 不一致；源码中 devflow `rc.8`、autopilot `rc.12`、worktree `rc.4`，已安装副本显示 devflow `rc.3`、autopilot/worktree `rc.2`。DSH 安装目录缺少 `axns-config-dsh-multica-runtime` 技能副本。应安排一次受控、先预览/备份的本地技能同步（至少 devflow profile，并决定是否安装 DSH runtime skill）；这与重配 AGENTS/模型/credentials 是不同操作。当前源本身与 origin/main 都有相互独立修改，先解决主检出同步，再同步，避免安装尚未复核的混合版本。
- Orca `1.4.304` CLI 的 `skills get orca-cli` 可提供本机版本匹配的操作手册；Codex/DSH 本机共享 Orca CLI 技能入口存在。Orca 执行器的激活不能由此推出。

## 运行态与通讯
- Orca runtime：`running=true`、`state=ready`、`reachable=true`；`orca worktree current --json` 与本地 `git worktree` 一致，指向 `D:/Coding/Axns8888/skill-repo` / `main` / `25af869`。它证明 Orca CLI↔Orca daemon 连通及目录解析，不证明 Orca agent 会话成功启动/接管/收件。
- Orca 当前主工作区的 agent census 有 done 与 working Codex 行，但 CLI 不提供 `agent status`；对该执行器提供者/本任务会话的权威归因尚未通过此命令证明。可明确证明本次 API 调用中的 Codex 确实读取并执行了 `axns-devflow`/`autopilot` 诊断，但不能声称 DSH 已加载最新技能。
- DSH `0.2.2-rc.5` CLI 可调用，路径是包装 shim，真实 `lib/bin.js` 路径可解析；Multica CLI 存在但 daemon 状态为 stopped。没有向 Multica 或 DSH 创建/发送任务，也没有可回收响应；因此 DSH↔Orca live messaging 未验收，且当前无已确认的现存 DSH 代理目标。未启动新代理，不触碰账号、配置或 daemon。
- 通过 `dsh --version/--help` 只证实 shim/CLI 能执行，不证实 profile 插件能力、模型推理或跨平台通讯。
- Orca CLI `agent status` 命令在当前版本不存在；命令返回 `Unknown command: agent status`，因此 provider/session 专项核对受版本命令边界限制。不要将该失败隐去。

## 验证情况
- `worktree status --summary`：有效、0 tasks；`doctor`：无协调锁、无未注册 worktree，但 snapshot 不一致（主检出有用户差异）。
- `autopilot status`：扩展 enabled、`execution.adapter=session`，配置未接 Orca command bridge，零任务。`runner precheck`：`actionable=false`，无任务可派发。
- `npm run skills:check`：失败，详见上文。`node scripts/skills-local.cjs verify`：通过源码与 lock 一致。
- 普通配置和补充 `AXNS_TEST_DSH_BIN` 的完整 `npm test` 两次尝试均在本次诊断时限内未返回摘要并被停止；不能标记为通过，也未单独复跑焦点测试。原始已有证据只说明 2026-11-26 的代码级/单测回归通过，并注明真实平台验收未做。
- DSH Multica runtime `Check` 需要 PowerShell 7.4+，系统 PowerShell 5.1 明确拒绝执行。源码要求 pwsh 7.4+；当前无法据旧错误声称 runtime Check 的本次结果。
