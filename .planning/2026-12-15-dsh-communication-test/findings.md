# Findings & Decisions

## Requirements

- Test the current updated `axns-devflow` calling DSH.
- Judge whether the communication path is usable for actual business work.
- Identify practical optimization opportunities based on observed evidence.
- Do not conflate local bridge/process success with successful model inference.

## Research Findings

- The repository declares `extensions: [autopilot, worktree]` and uses `_plan/autopilot.json` as its active configuration.
- `_plan/autopilot.json` currently declares `execution.enabled=true`, `adapter=session`, `timeout_seconds=30`, and `require_units=false`.
- The unified controller requires `adapter=command`, `require_units=true`, and a command whose first argument is the shipped `adapters/dsh-bridge.cjs` or `orca-bridge.cjs`.
- The local DSH CLI is installed and reports `0.2.2-rc.5`; the resolved entry is `D:/App/FlyEnv-Data/env/node/node_modules/@deepseek-ai/dsh/lib/bin.js`.
- Current model preview for `dsh_native` routes `implementation` and `simple_execution` to `deepseek_main`, executor `dsh`, provider `deepseek-official`, model `deepseek-v4.1-flash`, reasoning `high`, with native subagent mode enabled.
- Existing repository evidence previously proved DSH session creation and takeover but recorded credential failures before model inference. This is historical context and must be rechecked after the current skill update.

## Technical Decisions

| Decision | Rationale |
|----------|-----------|
| First run deterministic DSH controller tests | They isolate bridge and runner protocol behavior from credentials and model variability. |
| Then run a live one-unit DSH probe | It verifies actual process launch, DSH event communication, cwd identity, takeover, final event, and callback behavior. |
| Keep the current project config unchanged | The active project config uses session mode and should not be silently rewritten during an evaluation. |

## Issues Encountered

| Issue | Resolution |
|-------|------------|
| The active project config is session mode, so it cannot directly exercise the command bridge | Use a disposable fixture with command mode and explicit `dsh-bridge.cjs`; report this configuration gap as a finding. |

## Resources

- `skills/axns-devflow-ext-autopilot/scripts/adapters/dsh-bridge.cjs`
- `skills/axns-devflow-ext-autopilot/scripts/lib/dsh-bridge.cjs`
- `skills/axns-devflow-ext-autopilot/scripts/dsh-worker.cjs`
- `skills/axns-devflow-ext-autopilot/scripts/controller.cjs`
- `tests/dsh-direct.test.cjs`
- `tests/dsh-controller.test.cjs`
- `skills/axns-devflow-ext-autopilot/references/execution.md`
- `skills/axns-devflow-ext-autopilot/references/dsh-native.md`

## 2026-12-15 实测结果

### 确定性验证

- `node --test --test-concurrency=1 tests/dsh-direct.test.cjs tests/dsh-controller.test.cjs`：19/19 通过。
- `AXNS_TEST_DSH_BIN=... node --test tests/dsh-context.test.cjs`：5/5 通过，说明当前 DSH 安装的实际工具 schema 与上下文插件兼容。
- `node --test tests/dsh-context.test.cjs tests/dsh-scenes.test.cjs tests/execution-guide.test.cjs tests/context-decision.test.cjs`：21/22 通过，1 项因未设置真实 DSH 入口而跳过；随后设置入口后该上下文插件用例 5/5 通过。
- `npm test` 已启动并输出大量通过用例，但在 `tests/worktree.test.cjs` 的 Node 隔离子进程长时间无新输出；为避免留下测试专属进程已停止。该命令不计入通过，也没有发现与 DSH 专项相关的失败。

### 真实 DSH 直连结果

临时任务 `20261215-dsh-communication` 使用 `adapter=command`、`require_units=true` 和 `adapters/dsh-bridge.cjs`，调用本机 DSH `0.2.2-rc.5`。实际证据见 `live-direct-evidence.json` 和临时目录中的 `_plan/autopilot/<task-id>/dsh/`。

- runner 产生 dispatch：`<dispatch-A>`。
- DSH 发出真实 session：`<session-A>`，cwd 与请求一致。
- worker 完成 takeover，`takeover_confirmed=true`、`work_permitted=true`。
- DSH 发出 `session`、状态事件、`turn_end` 和 `final`；进程以退出码 1 静止退出。
- final 和 stderr 都是 `MISSING_CREDENTIAL`：`deepseek-official` 没有 API key。没有业务文件、证据文件或 complete callback，runner 返回 `worker_stopped_without_result` 并保留任务所有权。
- 对同一 dispatch 做 query 和重复 start 都返回 `state=stopped`、`reason=dsh_process_closed_without_business_receipt`、同一个 session_id，没有再次启动 DSH。
- DSH 上下文快照成功落盘，记录约 9,902 current tokens / 1,000,000 limit，来源为本地估算；该值只证明观测链可用，不证明模型推理成功。

### 结论

当前实现的通讯链路可行：真实 DSH 进程、session 身份、cwd 校验、takeover、final 事件、退出状态和重复查询均已连通。当前业务链路尚未闭合，唯一实测阻塞是 DSH provider 凭据缺失，因此不能宣称已经完成真实业务任务或验证两轮短工单接续。

当前仓库根配置 `_plan/autopilot.json` 是 `adapter=session` 且 `require_units=false`。它适合由外部 DSH/平台主动唤醒后执行 `runner claim`，不会主动启动 DSH；直接 DSH 自动派发必须在目标项目配置 `adapter=command`、`require_units=true` 以及显式 `dsh-bridge.cjs` 和 DSH 入口。

### 优化建议

1. 增加 DSH 凭据预检：在 reserve/launch 前以不读取密钥的方式检查 provider route 是否已配置凭据，把 `MISSING_CREDENTIAL` 变成可操作的 preflight 结果，避免先占用一个业务窗口再失败。
2. 明确 `session` 与 `command` 两条路径的配置模板和诊断输出。当前默认根配置不能直接测试 command 桥，容易让“autopilot 已启用”被误解为“已主动调用 DSH”。
3. 丰富 bridge query 的结果字段，返回 `process_state`、`exit_code`、`final_error_code`、`final_quiescent` 和 `business_completion`；目前持久 journal 仍保持 `state=starting`，操作员需要再读 process.json 才能看到最终状态。
4. 对 `MISSING_CREDENTIAL`、配置不匹配等确定性错误做不可重试分类，保留 runner 所有权和证据，但不要让控制器或人工重试反复启动同一类必失败进程。
5. 为生产验收补一条有凭据的双短工单测试：第一轮执行 `yield`，第二轮用新 dispatch/session takeover 后执行 `complete`，同时保留真实输出文件和 callback receipt。当前确定性 fixture 已覆盖这个协议，但真实 DSH 仍未完成。
6. 保持当前“通讯成功、业务未验证”的证据分层；不要用 session 数量、进程退出或上下文 token 快照推算业务完成率或 token 节省。

## 2026-12-15 Orca runtime 联调补充

- `Get-Command orca` 解析到 `〈本机 Orca 可执行文件〉`；`orca skills get orchestration`、`orca skills get orca-cli` 和 `orca agent launch --help` 可读取。
- `orca status --json`、`orca agent list` 和原生 DSH 探针均返回 `runtime_access_denied` / `EPERM`。Orca GUI 进程曾被观察到，但没有可用 runtime handshake；进程存在不等于通信通过。
- 因此本轮只把 Orca CLI 发现和本地帮助标为通过，把 Orca→DSH 真实业务启动标为未证明；没有创建新的 Orca dispatch，也没有声称双工单完成。
- 具体记录见 `orca-runtime-probe.json` 和使用说明文档。
