# axns-devflow 与 Orca / DSH 互通使用说明

> 历史验证记录（2026-12-15）。保留当时的实验路径与结论，本机路径和会话标识已脱敏；不是当前 DSH 工作流的操作指南。未验证的模型业务结果不记为通过。

**待续测：**本轮原生探针没有读取项目模型路由，也没有传入模型或推理强度，使用了 Orca/DSH 默认路由。它只验证平台连接与错误回读，不代表 axns-devflow 已按项目模型配置成功派发。用户将先更新配置，之后须重新预览生效路由并进行流程测试。

## 本次验证结论

| 能力 | 结果 | 证据 |
| --- | --- | --- |
| Orca CLI 解析与版本指南 | 通过 | `orca.exe` 位于 `〈本机 Orca 可执行文件〉`；`skills get orca-cli`、`skills get orchestration` 和 `agent launch --help` 可用 |
| Orca runtime 握手 | 通过 | Orca 1.4.306，`status --json` 返回 `state=ready`、`reachable=true`、`connectionState=connected` |
| DSH agent 发现 | 通过 | `agent installed --json` 返回 `dsh` |
| Orca 创建 DSH chat session | 通过 | `agent launch --agent dsh --surface chat` 返回 structured session，prompt outcome 为 `journaled` |
| 工作区与 cwd 身份 | 通过 | session 的 worktree 为 `〈当次仓库主检出目录〉`，与当前主工作区一致 |
| DSH 会话回读 | 通过 | `agent read` 和 `agent show` 成功，session 最终状态为 `done` |
| DSH 模型业务回显 | 未验证 | DSH 返回 `MISSING_CREDENTIAL`：`deepseek-official` 没有 API key，未返回 `PROBE_OK` |
| 探针对仓库的写入 | 未发生 | 探针明确要求只读；本次未发现由探针创建的业务文件 |

结论是：**Orca 到 DSH 的运行时、启动、工作区绑定和结果回读链路已经打通；DSH 模型业务执行还没有闭合。** 当前阻塞是 provider 凭据缺失，不能用 session 创建成功或进程结束代替业务完成。

本次探针 session 为 `<session-B>`，运行时版本为 Orca `1.4.306`、DSH `0.3.0-rc.2`、Node `v26.15.0`。完整机器可读证据见 [orca-runtime-probe.json](../../.planning/2026-12-15-dsh-communication-test/orca-runtime-probe.json)。

## 当次验证时的项目配置

当次验证使用的项目 [AGENTS.md](../../AGENTS.md) 声明 `extensions: [autopilot, worktree]`、`task_workspace: single`、`integration_branch: main`，并把 `_plan/autopilot.json` 指定为自动化配置入口。当时生效的配置是：

```json
{
  "version": 1,
  "execution": {
    "enabled": true,
    "adapter": "session",
    "timeout_seconds": 30,
    "require_units": false
  }
}
```

这些字段在实际工作中的含义如下：

| 配置 | 工作时的行为 |
| --- | --- |
| `execution.enabled` | 允许 runner 使用执行适配器；它不会自行启动 Orca、DSH 或模型会话 |
| `adapter=session` | 由外部已经启动的 DSH/Orca 会话进入 runner，执行 `claim`、阶段回调和交接；它不负责创建新进程 |
| `adapter=command` | 由控制器根据配置桥启动并查询执行进程；需要显式配置 `command.file` 与桥脚本参数 |
| `require_units=false` | 允许同一执行者在有限目标内连续工作；需要严格短工单轮换时改为 `true` |
| `timeout_seconds` | 控制器等待执行适配器响应的时间边界，不代表模型推理一定在此时间内完成 |
| `task_workspace=single` | 沿用当前主目录和分支；同一时间只保留一个活动写入者 |
| `task_workspace=worktree` | 只有独立目标确实需要隔离时才启用，并为任务登记独立 worktree；不要在 Orca 已有 worktree 中再套一层 |

因此当前项目适合串行任务的 `single + session`。使用 Orca 原生创建 DSH 会话时，配置选择与项目工作区选择是两件事；不需要因为启动了 DSH 就把 `single` 改成 `worktree`。

## 四种组合怎么选

| 工作区 | 执行适配器 | 适用场景 |
| --- | --- | --- |
| `single` | `session` | 外部 Orca/DSH 已能启动会话，项目只需让会话领取阶段；当前项目默认路径 |
| `single` | `command` | 需要 devflow 控制器主动启动 DSH 或 Orca bridge；必须先做真实启动与查询验收 |
| `worktree` | `session` | 外部会话在已登记任务 worktree 中执行，任务之间需要文件隔离 |
| `worktree` | `command` | 隔离任务加主动启动执行器；配置、cwd、dispatch 和 worktree 必须全部匹配 |

示例文件 [execution-session.json](../../_plan/templates/execution-session.json) 和 [execution-orca.json](../../_plan/templates/execution-orca.json) 默认关闭执行，复制后必须替换实际路径并由项目配置显式启用。不要把两套示例同时作为同一个 task-id 的启动入口。

## Orca 原生启动 DSH 的可复现流程

以下是当次验证采用的 PowerShell 命令。`$orcaExe` 取本机已核验的 Orca 路径，`$dshBin` 由操作者填本机 DSH CLI 入口。历史测试在当次仓库主检出目录运行；不要直接在现有项目重放。

### 1. 预检

```powershell
$orcaExe = (Get-Command orca -ErrorAction Stop).Source
& $orcaExe skills get orca-cli
& $orcaExe skills get orchestration
& $orcaExe status --json
& $orcaExe agent installed --json
node $dshBin --version
```

预期结果：Orca `status` 的 runtime 为 `ready/reachable/connected`，`agent installed` 中有 `dsh`，DSH CLI 能输出当前版本。只有 CLI 帮助可读而 runtime 不可达时，不能算互通通过。

### 2. 启动只读 DSH 探针

```powershell
& $orcaExe agent launch --agent dsh --surface chat --prompt '这是只读互通探针。请不要修改任何文件、不要提交或删除内容、不要启动其他代理。只回复三行纯文本：PROBE_OK；CWD=<你观察到的工作目录>；DSH_READY=<yes 或 no>。如果无法完成，请回复 PROBE_ERROR 并说明原因。' --json
```

记录返回 JSON 中的 `result.outcome.sessionId`、`result.worktreeId`、`result.prompt.outcome` 和 `result.operationId`。本次返回的是 structured session、当前主工作区 ID，prompt outcome 为 `journaled`。

### 3. 读取结果并验收

将 `<session-id>` 替换为启动回执中的真实 ID：

```powershell
& $orcaExe agent read '<session-id>' --json
& $orcaExe agent show '<session-id>' --json
```

至少核对四项：

1. `agent read` 能读到 DSH session 的消息或明确错误；
2. `agent show` 的 `worktreeId` 与预期任务 cwd 一致；
3. session 最终状态可观测为 `done` 或仍在 `working`，不能把缺失状态猜成成功；
4. 只有收到业务探针的 `PROBE_OK` 或真实任务回执，才能把模型业务执行标为通过。`MISSING_CREDENTIAL`、进程退出、空 final、Orca 卡片存在都只能说明业务未验证。

## 需要主动派发时的配置

### Orca bridge

需要由 autopilot 控制器主动创建 Orca 执行会话时，使用 [execution-orca.json](../../_plan/templates/execution-orca.json) 的结构，将 `enabled`、`command.file` 和 bridge 路径替换为本机实际值，并先核对目标 agent、worktree 与 Orca CLI 版本。Orca bridge 只负责通过 Orca 创建/查询会话；不能因为配置写了 `orca-bridge.cjs` 就宣称模型可用。

### 直接 DSH bridge

需要控制器直接启动 DSH 时，配置形状如下。路径必须使用实际安装位置；不要把占位符直接保存到生效配置：

```json
{
  "execution": {
    "enabled": true,
    "adapter": "command",
    "require_units": true,
    "timeout_seconds": 45,
    "command": {
      "file": "C:/Program Files/nodejs/node.exe",
      "args": [
        "<autopilot技能目录>/scripts/adapters/dsh-bridge.cjs",
        "--dsh-bin",
        "D:/App/FlyEnv-Data/env/node/node_modules/@deepseek-ai/dsh/lib/bin.js",
        "--dsh-profile",
        "headless"
      ]
    }
  }
}
```

`--dsh-bin` 与 `--dsh-profile headless` 是直接 DSH 路径的显式入口。Orca 原生 chat 路径使用 `agent launch --agent dsh --surface chat`；两条路径不要为同一个 task-id 同时启动。控制器使用有限循环，例如：

```powershell
node "<autopilot技能目录>/scripts/runner.cjs" brief --project "<项目根目录>" --id "<task-id>"
node "<autopilot技能目录>/scripts/controller.cjs" --project "<项目根目录>" --id "<task-id>" --watch --interval-ms 2000 --max-cycles 120 --max-launches 4
```

控制器退出 0、达到 `cycle_limit`、达到 `launch_limit` 或收到一条 final，都不等于业务完成。完成阶段前必须有 evidence、callback/complete 和结果收取记录。

## 工作中的交接规则

- 同一 task-id 同一时刻只保留一个活动写入者。切换 Orca、DSH 或 PyCharm 前，先查询原 session/dispatch，确认完成、yield 或 interrupt，再由新执行方接管。
- 任务记录保留 task-id、阶段、成功标准、cwd、分支、计划和证据路径；Orca 的 session ID、runner 的 owner/dispatch_id 分开记录，不能互相替代。
- 启用 worktree 时，让 Orca 打开已登记的任务 worktree，不要在其中自动创建嵌套 worktree。
- `require_units=true` 适合严格短工单：上一轮必须落 evidence 并 yield，下一轮使用新的 session/owner/dispatch takeover 后才能继续。
- 不要把 DSH/Orca 的 Todo、卡片状态或 prompt 已投递当成项目验收证据。

## 故障恢复

| 现象 | 处理 |
| --- | --- |
| `orca` 找不到 | 用 `Get-Command orca` 核实 PATH，使用同一个解析结果；不要静默切换到另一个 Orca 安装 |
| `status` 返回 `runtime_access_denied` 或 `EPERM` | 从允许访问 Orca runtime 的宿主重试同一个只读 `status`；不要用 `orca open` 绕过，也不要新建 dispatch |
| DSH 返回 `MISSING_CREDENTIAL` | 在 DSH web 的 Models/credentials 入口配置并验证 provider 凭据；凭据未改变前不要反复启动同一业务任务 |
| 启动回执丢失 | 使用原回执中的 `operationId`，对原命令加 `--retry-launch <operationId>`；不要生成新的 launch |
| agent 处于 `working` 或状态未知 | 继续用原 session 查询，等待状态变化；不要凭超时创建第二个 agent |
| cwd/worktree 不一致 | 停止接管，修正任务登记或 Orca worktree 选择；不要自动创建第二个 worktree |
| final/进程退出但没有业务回执 | 保留 runner 所有权，标记业务未验证；按原 dispatch 查询或中断，凭据/配置修正后再按协议重试 |

## 证据与当前限制

- 当前回归命令 `node --test --test-concurrency=1 tests/orca-controller.test.cjs tests/dsh-direct.test.cjs tests/dsh-controller.test.cjs`：39/39 通过。
- 当前 Orca→DSH 探针验证了 runtime handshake、agent discovery、structured launch、prompt journal、worktree 身份和 session readback。
- 当前探针没有得到 DSH 模型业务回复，原因是 `deepseek-official` 缺少 API key；需要凭据可用后再补一条真实双短工单验收：第一轮 yield，第二轮新 session takeover 后 complete。
- 之前记录的 `runtime_access_denied/EPERM` 结论已被当前 `ready/reachable/connected` 结果替代；历史文件只作为时间线，不作为当前状态。

相关入口：

- [项目配置](../../_plan/autopilot.json)
- [Orca 互通证据](../../.planning/2026-12-15-dsh-communication-test/orca-runtime-probe.json)
- [直接 DSH 证据](../../.planning/2026-12-15-dsh-communication-test/live-direct-evidence.json)
- [测试发现与决策](../../.planning/2026-12-15-dsh-communication-test/findings.md)
- [测试进度](../../.planning/2026-12-15-dsh-communication-test/progress.md)
- [执行工具配置指南](../../_plan/guides/execution-setup.md)
- [工具协作规范](../../skills/axns-devflow/references/tool-integration.md)
