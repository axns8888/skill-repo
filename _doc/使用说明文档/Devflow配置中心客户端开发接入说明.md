# Devflow 配置中心客户端开发接入说明

本文供重新实现桌面客户端使用。**现行契约**以当前仓库的技能源码和测试为准；**建议架构**是面向 Python + FastAPI + Vue 3 + Element Plus + Tauri 的实现方案，不是已交付的客户端。用户操作见[完整使用手册](Devflow配置中心完整使用手册.md)。

> **版本前提：**以仓库技能源码和测试为现行契约。旧 GPUI 桌面源码不随本次项目源码提交；下文 `devflow-config-client/` 路径仅在保有该本地开发目录时用作参考，不是已发布的入口。

## 1. 范围与职责

```text
配置客户端（当前网页 / 未来桌面端）
  → 本机 Devflow 配置服务（发现、读取、校验、模板比较、按修订保存）
      → 项目和模型文件（已保存配置的事实源）

DeepSeek Harness（DSH）→ 管理根会话、子会话和 Team，使用本机渠道与凭据
  已接入的 Devflow 启动路径可以从已保存配置解析路由，再为一次新会话应用路由。
  配置客户端及配置服务不启动会话，不执行模型调用，也不负责调度。
```

| 概念 | 含义与实现边界 |
| --- | --- |
| 运行宿主 | 本工作流只由 DSH 管理会话。配置中心的 HTTP 服务不是 DSH 主会话，也不是执行任务的进程。 |
| 模型执行器 `executor` | `dsh`（DSH 原生执行器）、`codex`（Codex）、`claude`（Claude Code）。通过 DSH 模型菜单直接选用的渠道通常填 `dsh`；即便显示名或渠道名含 Codex/Claude，也不能据此改执行器。经 DSH 调用外部 CLI/代理是另一条执行路径，需要实际支持它的入口，配置中心不替它启动进程。 |
| 供应商 ID `provider` / 模型 ID `model` | 所选执行器实际接受的渠道标识与该渠道下的模型标识。不填显示名称、命令、API Key；不从名字推断渠道、执行器、能力或可用性。 |
| 配置 ID / `tier` | `models` 的键；方案和场景用 `tier` 引它。`label` 只是面向人的名称，`model` 才是模型 ID。三个标识不互换。 |
| 普通子智能体 / Team | 普通子智能体由 DSH 主会话按需显式调用；如果要指定子模型，通过该子任务实际支持的选模参数或预设显式选择。Team 是 DSH **根会话**能力，不是场景属性、工作区模式或“允许自动派发”的别名。 |

模型、供应商渠道和凭据按电脑独立配置，不把另一台电脑的模型表或凭据同步进来。[宿主默认值](../../skills/axns-devflow/assets/host-defaults.json)的 `dsh.teamDefaultEnabled: true` 是通用工作流规则；[初始化脚本](../../skills/axns-devflow/scripts/init-workflow.cjs)与[增量升级流程](../../skills/axns-devflow/prompts/project-upgrade.md)按实际 DSH 环境本机应用，由[默认值辅助模块](../../skills/axns-devflow/scripts/lib/dsh-team-default.cjs)检查支持、按需备份并只更新 Team 默认配置。预览不写；缺少已知、安全的本机入口时跳过或报告失败。升级提示词可以指示调用这个模块，但提示词本身和共享模型表都不是默认设置的持久化载体。确认写入/无需改动不代表已生效：如有写入，重新启动 DSH 后在**新根会话**核验「使用智能体团队」状态。客户端不调用该修改流程来保存项目，不读本机凭据，也不把 Team 状态显示为项目状态。

## 2. 服务进程、项目绑定与握手（现行）

| 入口 | 启动和用途 |
| --- | --- |
| [网页入口 `model-page.cjs`](../../skills/axns-devflow-ext-autopilot/scripts/model-page.cjs) | 终端在目标项目根运行 `node <入口>`，使用输出的 `page` 地址打开网页。默认端口 `19321`；`--port 0` 可选独立端口。非客户端握手：CLI 输出是格式化 JSON，常规启动不输出令牌。 |
| [技能侧 REST 入口 `config-rest.cjs`](../../skills/axns-devflow-ext-autopilot/scripts/config-rest.cjs) | 推荐作为开发期契约基准。用能力受限的子进程启动：可执行为 Node，参数数组为 `[入口绝对路径, "--port", "0"]`，`cwd` 为目标项目根；不再传 `--headless`。包装器默认沿用 `19321`，故客户端应显式传 `0`，不连接已有网页端口。 |
| `devflow-config-client/config-service.cjs`（新版工作树） | 旧桌面开发及发布包使用；默认追加 `--port 0`，从同级 `devflow-config-client/runtime-contract/README.md`（新版工作树） 加载依赖与模板，不依赖机器上安装的技能。它与技能侧入口采用相同握手形状，但以包内实际快照行为为准。 |

对两个 REST 入口，成功时 **stdout 只提供一行 UTF-8 JSON，换行终止，服务继续运行**；下一步才发 `GET /api/config`。下面只展示结构，地址和令牌均为示例；不要把启动命令直接运行到会收集 stdout 的终端或日志。

```json
{"version":1,"origin":"http://127.0.0.1:51473","token":"<仅在内存中接收的脱敏占位>","file":"C:/Temp/devflow-example/_plan/model-routing.json"}
```

1. 先校验用户选的目录、可信入口和运行时，再启动子进程。设启动超时和握手行长度上限；按行解帧，不假设一次输出块就是一行。验证 `version === 1`、`origin` 为明确端口的 `http://127.0.0.1`（无额外认证、路径、查询或片段）、令牌非空、`file` 与所选项目/已明确的共享目标相符。**握手版本**与**模型或设置文件的结构版本**是两件事。异常行、超时、端口冲突或子进程退出均停止连接，不猜测端口，不接管别的服务。
2. API 请求使用握手 `origin`，发送 `x-devflow-token`；写请求用 UTF-8 JSON 与 `Content-Type: application/json`。服务只绑定 IPv4 回环，要求 `Host` 等于握手地址的 host（含端口）；若请求带 `Origin`，必须等于握手 `origin`。本机服务端 HTTP 客户端可不发 `Origin`；当前没有跨域前端接入或 CORS 放行契约。`GET /` 是网页外壳入口，不是健康探针或客户端握手，不能靠解析页面拿令牌。
3. 令牌是进程随机生成的本机请求令牌，不是 DSH 或供应商凭据；进程重启后重新握手。仅适配层内存保存，不能发送到 WebView、外部地址、日志、报错附件、草稿或遥测。限制请求目标为握手地址与固定路径，不自动跟随重定向。
4. 启动时就绑定 `cwd` 和模型文件，没有 HTTP 切项目或退出接口。用户换项目时先处理未保存草稿及在途写入，停止并回收**自己启动**的旧进程，重新启动、握手、核对 `GET` 的 `project` 和 `file` 并读修订。普通网页服务由启动者在其终端按 `Ctrl+C`；关网页、断开客户端、管道 EOF 都不是可靠的退出机制。

### 2.1 项目与模型表发现

- 服务以进程启动时的项目目录为根，不从客户端安装目录推断，不接受网页/REST CLI 的 `--project-root`。`--file <已有表>` 优先明确编辑目标；否则按 [项目发现实现](../../skills/axns-devflow/scripts/lib/model-project.cjs)读取 `AGENTS.md` 所登记的 autopilot 配置，其中有 `model_config_file` 就用它。相对引用必须留在项目内，绝对引用可能是项目外的共享表。调用方不得把 `--file` 当成变更运行路由的开关。
- 无明确引用时，在 `_plan/model-routing.json` 和根目录 `model-routing.json` 中找唯一候选。并存则报歧义；都没有则准备新表草稿（目标 `_plan/model-routing.json`），读和预览不落盘。`--from <模板>` 或 `--personal` 只用于准备新表，不能与 `--file` 同用，彼此也不能同用。不把已有内联模型/档位静默转换为独立表。
- 按返回的 `source`（`explicit`、`autopilot_config.model_config_file`、`project`、`new`）、`file` 和 `shared` 展示实际目标。共享表保存会影响**同机引用同一文件**的项目，必须在提交前明确提示；跨机器不共享渠道和凭据。项目路径和文件绑定在每次启动时确定，引用或技能源码/HTML 更新后在保全草稿的前提下重启相应服务；GET 能重读磁盘配置内容，不会重新绑定文件。
- 实例：本仓库当前 [AGENTS.md](../../AGENTS.md) 声明 autopilot、`task_workspace: single` 和 `integration_branch: main`；所登记的 [autopilot 配置](../../_plan/autopilot.json) 没有 `model_config_file`，也没有 `_plan/model-routing.json` 候选，因此指向唯一的[根模型表](../../model-routing.json)。[项目设置](../../.devflow/settings.json)关联 `mixed`；其中历史 `workspace_mode: worktree` 并**不**使实际工作区变成 worktree。当前执行配置允许 `session` 派发只是保存状态，与实时运行无关；[模板同步记录](../../.devflow/model-template.json)绑定此根模型表，不是模型表本身。

### 2.2 随包运行时与版本边界

新版工作树的旧桌面 `devflow-config-client/README.md` 与 `devflow-config-client/tests/start-bundled-service.cjs` 说明旧包自带封装及快照的方式。`runtime-contract` 要保留相对布局，包括服务依赖的 JS 模块、网页资源、基础技能模板、版本信息和升级提示词等。源码与当前快照**不是完全相同的文件集合或字节**：例如[技能侧服务](../../skills/axns-devflow-ext-autopilot/scripts/model-page.cjs)从扩展的并列目录判断 worktree 可用性，而随包快照（新版工作树 `devflow-config-client/runtime-contract/axns-devflow-ext-autopilot/scripts/model-page.cjs`，第 85–105 行）另查环境指定位置、项目和用户技能目录。握手同为 `1` 不保证所有校验和发现行为一致。新版从当前技能源码选定版本、锁定 Node 与相对资源，打包后在没有已安装技能的临时环境复跑契约；不要把旧 EXE、旧 UI、SQLite 表或预览脚本视为新版规范。

## 3. 数据结构与路由语义（现行）

### 3.1 模型表的编辑契约

以[模型表校验与编译](../../skills/axns-devflow-ext-autopilot/scripts/lib/model-config.cjs)和[启动策略](../../skills/axns-devflow-ext-autopilot/scripts/lib/launch-policy.cjs)为准。当前 `version` 为 `1`；使用完整文档而非显示字段拼出来的覆盖对象。

| 位置 | 字段和约束 |
| --- | --- |
| 顶层 | `version`、`models`、`scenarios`、`stage_scenarios`、`presets`、`active_preset`；可含 `description`、`notes`（最多 16 条）、兼容用 `dsh`。模型、场景、方案为对象字典，各 1–64 项，键匹配 `^[a-z][a-z0-9_-]{0,63}$`。`active_preset` 是方案 ID，必须存在。 |
| `models[id]` | `label`（最多 128 字符）、布尔 `enabled`、`executor` 必填。启用后 `provider`、`model` 必须是执行器接受的非空单行标识（结构最多 256 字符，禁止尖括号占位）；可选 `reasoning` 是单值，留空应省略而不是写空字符串。禁用项允许 `provider` / `model` 留空，但被当前路由编译使用时不能禁用；保存不会验证渠道、网络或权限。 |
| 模型能力与说明 | 可选 `description`、`supported_reasoning`（最多 32 个不重复的单行强度名）、`supports_vision`（布尔）、`strengths`（`coding/reasoning/search/writing/review` 的不重复数组）、`strengths_description`。可选强度不等于每次同时发送多个值；能力不匹配仅作提示，服务不按能力自动分配模型。 |
| `scenarios[id]` | `label`、非空单行 `description`（使用边界），可选 `required_capabilities`，取值同 `strengths` 加 `vision`。保存必须保留 `planning`、`implementation`、`simple_execution`；GET 可在草稿补齐它们并返回 `added`，不代表已写。 |
| `stage_scenarios` | 对象，允许 `P0`–`P5`、`conductor`，值是存在的场景 ID。不要求映射所有阶段或所有场景；移除某阶段映射可删除该键。 |
| `presets[id]` | `label`、非空单行 `description`、可选 `use_case`；`default.tier` 必填；`scenarios` 是按场景 ID 的例外对象，可省略/为空，`scenarios[id].tier` 引用模型配置 ID。可带历史 `team` 选择字段，见迁移附录。除字段有单独限制外，说明类文本为最多 2000 字符的非空单行文本。 |

`validate` 检查字段、类型与引用，`compile` 在此基础上检查活动方案的默认与所有场景实际指向已启用模型、执行器匹配和历史子级引用。`codex_only` / `claude_only` 还有各自的执行器限制，不能仅看方案名或通用模型路由就显示可用。`inspection.presets[].ready` 是编译结果，非活动方案不就绪时可附 `reason`；不等于供应商可调用。保留合法但未展示的属性（如 `notes`、历史 `dsh`、显式保存的能力）；v1 对模型表未知字段有严格限制。对超出服务版本的字段应提示版本/迁移问题，不静默删除，也不假设可随意写入。

### 3.2 从工作区设置到实际执行

1. 开发配置的显式「使用会话当前模型」保存 `.devflow/settings.json` 的 `model_association: null`；运行时不把独立项目模型表编译进路由。它不清空模型表或方案，也不改旧内联 `models/tiers`、已有任务的派发快照或 DSH 的模型设置。**兼容细节**：未建立设置文件的旧项目，GET 的缺省投影是 `null`，而 [运行路由入口](../../skills/axns-devflow-ext-autopilot/scripts/lib/core.cjs#L225-L266)只有遇到显式 `null` 才退出独立表发现；不能把页面缺省当成已明确关闭的磁盘事实。
2. 「按项目方案选择模型」保存关联对象；`workspace_mode` 是保留的 v1 字段，不按 `single/worktree` 切两套路由；真正的工作区策略来自 `AGENTS.md`。编译使用模型表的 `active_preset`。`mixed`（「按场景使用模型」）和 `project_balanced`（「按任务使用模型」）是不同分配表，不是不同执行机制。场景没有 `tier` 覆盖就继承当前方案默认，**不是**自动寻找合适的供应商；禁用或失效的引用不靠静默换模型修复。
3. [优先级实现](../../skills/axns-devflow-ext-autopilot/scripts/lib/launch-policy.cjs#L47-L74)：有模型选择的**短工单 `launch` → 任务 `launch.tasks[id]` → 阶段映射/档位 → `launch.default` → 活动方案默认**。`launch.scenario` 展开场景分配，`launch.tier` 直接引用模型配置，单个选择不能同时指定二者。阶段映射只提供阶段默认场景；细分场景可由任务/短工单显式使用，不必再逐项绑定阶段。`capabilities.switch_model.enabled=false` 或没有解析出的模型时路由标作 `inherited`；交给宿主上下文，不自动替换为任意备用模型。
4. **解析、带入新会话、实际调用分开验证。** 已接入的新会话入口才可能应用路由，例如 [DSH 独立入口](../../skills/axns-devflow-ext-autopilot/scripts/dsh-session.cjs#L188-L228)校验执行器、生成该次启动用的配置覆盖，默认只生成与校验清单，显式启动条件满足才运行；通用 `session` 领取路径[比对实际会话的路由](../../skills/axns-devflow-ext-autopilot/scripts/lib/runtime.cjs#L202-L218)，并不替手开会话改模型。绑定场景不会启动任务、改旧会话或给普通 DSH 子代理自动选模型。配置合成验证和真实模型调用证据也不能混用。

## 4. HTTP 契约与脱敏示例（现行）

路由、大小限制、错误转译和写入顺序见[技能侧服务实现](../../skills/axns-devflow-ext-autopilot/scripts/model-page.cjs)。路径按表中写法请求，不添加查询串；接口没有分页、`PATCH`、ETag、通用文件读写或启动任务能力。示例的目录、端口、渠道和模型均为测试数据；**所有修订和指纹均应从该服务刚读到的响应取值**。

| 方法 / 路径 | 请求体 | `200` 成功结果及副作用 |
| --- | --- | --- |
| `GET /api/config` | 无 | 配置、路径、修订与检查结果（见下文）；不保存、不启动任务。 |
| `PUT /api/config` | `{doc, revision, settings?, templateUpdate?}`，请求体上限 136 KiB | `{revision, applies_to: "new_sessions_only"}`；提交模型表及可选项目设置、模板基线。响应没有返回完整配置或最新的各个设置修订，之后 GET 确认。 |
| `PUT /api/project-settings` | 直接提交 `settings` 形状，不再包一层；请求体上限 16 KiB | `{autopilot}`；只保存项目设置相关文件，不写模型表、不写模板记录。单文件替换，但不是有回滚的联合保存路径。 |
| `POST /api/template-update` | `{action, doc, source?, ...}`，请求体上限 160 KiB | `preview` 返回差异；`apply` 返回 `{doc, templateUpdate}`。两者都不写项目文件。 |

以上限制按 UTF-8 字节计，模型文件另有 **128 KiB** 的读取和写入上限；序列化缩进后也要满足。模型模板/同步记录及要写入的 autopilot 配置另有各自的 128 KiB 边界，不能因为整个请求小于上限就断言每个文件可写。

### 4.1 读基线：`GET /api/config`

```http
GET /api/config HTTP/1.1
Host: 127.0.0.1:51473
x-devflow-token: <本次进程握手令牌，不记录>
```

| 响应字段 | 用途 |
| --- | --- |
| `project`, `file`, `source`, `shared` | 绑定的项目、模型表目标、发现来源和是否共享。 |
| `doc`, `revision`, `added`, `required` | 模型表（可能补齐必备场景或来自新表模板）及**磁盘模型文件**的修订；`added` 是本次仅在读结果补入的场景，`required` 是必备场景列表。|
| `inspection` | 包含 `active_preset`、`ready`、`models`、`presets`、`scenarios`、`availability`；只有活动方案可编译时才附解析的场景 `selection`。这是配置检查，不是健康探测或模型权限检测。|
| `autopilot` | 已保存配置投影：`declared`、`configPath`、`configValid`、`executionEnabled`、`error`、`worktreeEnabled`、`worktreeDeclared`、`taskWorkspace`、`worktreeAvailable`、`integrationBranch`、`branchExists`、`branches`（`name/current/selectable`）、`branchListAvailable`，以及 `agentsFile/agentsRevision`、`configFile/configRevision`。`adapter/commandFile/commandArgs` 用于兼容保存；`platformVerified` 是固定 `false`，不读取运行平台。 |
| `projectSettings`, `projectSettingsRevision` | `.devflow/settings.json` 的内容投影与磁盘修订。若有 `model_association`，GET 将展示的 `preset` 对齐 `doc.active_preset`，不改变磁盘文件。 |

`projectSettings` 可含 `browser_execution: {"mode":"inherit"|"direct"|"subagent"|"workflow"}`。它是独立项目偏好，与 `model_association`、autopilot 和工作区策略互不代替；缺失表示尚无已保存浏览器选择，页面按 `inherit` 展示。不要因 `model_association: null` 而隐藏或禁用 `browser_operation` 场景：`subagent` 可在此场景显式选模型。`subagent` 的保存校验要求当前模型表活动方案的 `scenarios.browser_operation.tier` 明确指向 enabled 且 `executor: "dsh"`、Provider/Model 均非空的模型；不能依赖默认模型继承、宿主子智能体默认或本机技能偏好替代。该字段只引用模型表配置，不在设置中复制 Provider/Model/强度。`workflow` 保存执行方式而非流程定义，具体 Wincu 固定流程名称由任务提供并在本机核对。
| `templateSync`, `upgradePrompt` | 模板来源、标签/版本、当前指纹 `revision`、`state_revision`、`adopted_revision`、`updated_at`、`update_available`（未建立基线时为 `null`）；以及升级提示词正文。读取不执行提示词或更新。 |

修订是基于磁盘内容计算的 SHA-256 或缺失占位，不是递增数字，也不是草稿哈希。客户端应原样回传。

| 写入时携带 | 来源 | 文件缺失时 |
| --- | --- | --- |
| `revision` | GET 顶层 `revision`，模型表源文本散列 | `missing` |
| `settings.agentsRevision` | `autopilot.agentsRevision`，`AGENTS.md` 文本散列 | 空文本散列（不是 `missing`） |
| `settings.configRevision` | `autopilot.configRevision`，实际 autopilot 配置字节散列 | `missing` |
| `settings.projectSettingsRevision` | GET 顶层 `projectSettingsRevision`，`.devflow/settings.json` 字节散列 | `missing` |
| 模板票据 `revision` / `state_revision` | 模板预览响应 `template.revision`（当前模板 JSON 内容指纹）与 `state_revision`（`.devflow/model-template.json` 文本散列） | 没有同步记录时 `state_revision` 为 `missing`；不能以模型 `revision` 代替任何一个 |

例如未初始化的隔离目录，读响应的路径和修订字段可能如下（仅节选，完整响应同时带 `doc` 等字段）：

```json
{
  "project": "C:\\Temp\\devflow-example",
  "file": "C:\\Temp\\devflow-example\\_plan\\model-routing.json",
  "source": "new",
  "shared": false,
  "revision": "missing",
  "required": ["planning", "implementation", "simple_execution"],
  "autopilot": {
    "agentsRevision": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "configRevision": "missing"
  },
  "projectSettings": {"version": 1, "model_association": null},
  "projectSettingsRevision": "missing"
}
```

### 4.2 设置负载与单独保存：`PUT /api/project-settings`

| 字段 | 规则 |
| --- | --- |
| `agentsRevision`, `configRevision`, `projectSettingsRevision` | 三项均来自刚读取的同一项目基线，即便没有提交 `modelAssociation` 也必须提供三项。 |
| `worktreeEnabled` | 必须布尔。开启要求 worktree 扩展可用且 `integrationBranch` 合法。关闭只改新任务的 `task_workspace`，提交时**省略** `integrationBranch` 以保留旧值；如果 API 显式传不同的非空分支，即使关闭也会校验并改它。已有 worktree 任务的登记与目录不迁移，有活动指针时可保留扩展声明。 |
| `integrationBranch` | 开启隔离时必填，从 `autopilot.branches` 中选择 `selectable: true` 的现有本地分支，匹配 `^[\w./-]+$` 且 `refs/heads/<名称>` 存在。禁止把远端名或无效原值作为默认写回。 |
| `autopilotEnabled`, `executionEnabled` | 均必填布尔。前者声明扩展，后者允许平台接入后自动派发，后者为 `true` 必须同时声明前者。保存不安排定时、调用调度器、创建任务或启动会话。 |
| `adapter`, `commandFile`, `commandArgs` | 协议仍要求 `adapter` 为 `session` 或 `command`。常规 UI 不提供入口选择；新配置用 `session`，已有合法 `command` 及其路径/字面参数数组原样透传（不要自行执行或改成 `session`；服务在 `session` 模式会移除 `execution.command`）。当前非法或未登记的已有 autopilot 配置不应被编辑器覆盖。 |
| `modelAssociation` | 省略表示不写关联文件；`null` 表示保存为使用会话当前模型；对象为 `{workspace_mode, preset}`，前者取 `single` 或 `worktree`，后者填已有方案 ID。保留旧 `workspace_mode`；新对象可按当前工作区填写 v1 兼容值，但不能用它驱动路由。 |
| `modelAssociationFile` | 独立设置接口选方案时，用已绑定模型表的 `file` 提供校验来源。否则服务默认以 `_plan/model-routing.json` 校验，并不会重复模型发现规则；不要在常规 UI 接受任意文件路径。组合接口使用已绑定的表和本次 `doc`，覆盖这个辅助字段。 |
| `browserExecution` | 可选 `{mode}`，mode 取 `inherit`、`direct`、`subagent`、`workflow`。`PUT /api/project-settings` 的顶层 body 使用 `browserExecution`；`PUT /api/config` 的 body 使用 `settings.browserExecution`。省略表示保留原值，不清除它。保存到 `.devflow/settings.json.browser_execution`。`subagent` 校验活动方案的 `browser_operation` 显式 DSH 路由；不要求 `modelAssociation` 非空。 |

单独保存示例：在另一个未建设置的临时项目登记 autopilot，保持自动派发关闭，不建立模型关联，也不改集成分支。响应为 `{autopilot: ...}` 的完整状态，可以看到 `declared: true`、`executionEnabled: false`；随后 GET 获取全量基线（包括可能变化的其他修订）。

```json
{
  "agentsRevision": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "configRevision": "missing",
  "projectSettingsRevision": "missing",
  "worktreeEnabled": false,
  "autopilotEnabled": true,
  "executionEnabled": false,
  "adapter": "session"
}
```

只单独保存浏览器方式时，可在 `PUT /api/project-settings` 的请求体顶层增加 `"browserExecution":{"mode":"subagent"}`（实际值须按需要选择），并继续携带刚读基线的三个修订字段；服务响应后再 `GET /api/config`，以 `projectSettings.browser_execution.mode` 及新的 `projectSettingsRevision` 确认。组合保存时放在 `settings` 对象内：`{"settings":{"...":"...","browserExecution":{"mode":"workflow"}}}`。客户端必须保留未编辑设置字段；旧调用不发送 `browserExecution` 时不应清空该设置。示例只说明请求形状，不表示执行过或验证了实际浏览器、模型或工作流。

### 4.3 组合保存：`PUT /api/config`

网页的「保存开发配置」和「保存模型配置」实际都调用这个接口，带完整 `doc`、模型修订及开发设置，若有模板应用结果再带 `templateUpdate`。纯模型写回可省 `settings`；要一起提交工作区、方案或模板基线时不要拆成多个 PUT。服务检查 `modelAssociation.preset` 引用，组合保存写回的关联 `preset` 以提交的 `doc.active_preset` 为准；客户端将它们保持一致，不把历史字段作为第二套选择源。

下面是独立的**完整请求示例**：在与 4.1 相同的空目录条件下，用一份合法的最小草稿替换新表草稿，并关联它；不启用自动派发。示例渠道和模型只供结构验证，不可用于真实模型调用。实际编辑应从 GET 的完整 `doc` 开始，不用示例覆盖已有表。

```json
{
  "revision": "missing",
  "doc": {
    "version": 1,
    "active_preset": "starter",
    "models": {
      "demo_main": {"label": "示例模型", "enabled": true, "executor": "dsh", "provider": "example-provider", "model": "example/model-a", "supports_vision": false}
    },
    "scenarios": {
      "planning": {"label": "计划", "description": "设计实施步骤。"},
      "implementation": {"label": "一般执行", "description": "实现并验证该任务。"},
      "simple_execution": {"label": "简单执行", "description": "完成已明确的低风险小改动。"}
    },
    "stage_scenarios": {"P1": "planning", "P2": "implementation"},
    "presets": {
      "starter": {"label": "临时项目方案", "description": "所有场景使用同一个默认模型。", "default": {"tier": "demo_main"}, "scenarios": {}}
    }
  },
  "settings": {
    "agentsRevision": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "configRevision": "missing",
    "projectSettingsRevision": "missing",
    "worktreeEnabled": false,
    "autopilotEnabled": true,
    "executionEnabled": false,
    "adapter": "session",
    "modelAssociation": {"workspace_mode": "single", "preset": "starter"}
  }
}
```

成功响应为 `{"revision":"<已写入模型内容的 SHA-256>","applies_to":"new_sessions_only"}`。`new_sessions_only` 只描述配置应用范围，不保证任何新会话已经创建或读到了此路由。若客户端正在编辑但请求没有响应，先 GET 比对模型、设置和模板基线，不把超时等同于失败，也不要自动重放。

**锁、校验与回滚边界：**

- 组合保存持有项目编辑锁和模型锁，先规划并校验设置、模板记录及修订，读取待写文件原字节。保存模型时再比对 `revision`，验证结构、必备场景以及路由就绪；如果 `settings.modelAssociation` **明确**是 `null`，跳过路由编译，但仍校验结构和引用。仅省略 `settings` 或 `modelAssociation` 不跳过编译。
- 模型保存使用临时文件，已有文件走替换，新表按缺失修订创建并防止覆盖；设置和模板记录用临时文件逐个替换。`PUT /api/config` 会序列化整张模型表，不是字段级 `PATCH`。有设置计划时，`AGENTS.md` 仅在内容变化时写；已声明 autopilot 或现存配置通过校验时会写该配置；传 `modelAssociation`（包括 `null`）才写 `.devflow/settings.json`，带有效 `templateUpdate` 才写 `.devflow/model-template.json`。即使语义不变，写入的 JSON 也可能重新格式化。锁、路径类型与符号链接限制由服务执行；不从前端绕过。
- 组合过程中普通可捕获的后续写入失败时，服务逆序恢复已替换的文件原字节，原先缺失的文件按相应逻辑移除。**这是受控写入与补偿，不是崩溃安全的多文件事务**；进程中断、外部程序不遵守锁、恢复本身失败等仍需按实际文件回读检查。单独项目设置接口没有这个组合回滚，不将两次独立请求包装成“原子提交”。

### 4.4 模板：`POST /api/template-update`

| 阶段 | 请求与结果 | 必须保留的边界 |
| --- | --- | --- |
| `action: "preview"` | 发当前完整 `doc` 和 `source`（`personal` 常用 / `generic` 通用，缺省 `personal`）。响应 `template: {source,label,version,revision}`、`state_revision`、`last_sync`、`counts`、`entries[]`。每个差异有 `path` 数组、`key`（`JSON.stringify(path)`）、`kind`、`selectable`，按实际存在性附 `current/incoming/previous/note`。 | 只做结构校验和差异比较；没有同步基线、基线绑定另一模型文件或来源不同，不等于可靠三方比较。首次存在不同值通常算冲突。 |
| `action: "apply"` | 发同一份草稿 `doc`、`source`、预览的 `template.revision`（请求中叫 `revision`）、`state_revision`、选中的去重 `keys` 数组，及可选 `associated`。返回新 `doc` 和 `templateUpdate: {source,revision,state_revision}`。 | 服务重算差异，再检查两类指纹与可选项；`associated: false` 才跳过路由编译，结构和必备场景仍会校验。此步骤**不写模型表或同步记录**。`keys: []` 可只准备记录检查结果的票据。 |
| 显式保存 | 将返回的 `doc` / `templateUpdate` 与原模型 `revision` 和必要的 `settings` 放入 `PUT /api/config`，仍要验证模板与同步记录的指纹。| 成功才把 `.devflow/model-template.json` 写为版本、绑定模型文件、模板来源、版本/指纹、时间和当时**整份模板**的同步基线；不是用户已接受模板全部值的证明。 |

差异 `kind` 取 `added`（新增）、`updated`（可更新）、`conflict`（冲突）、`customized`（项目自定义）、`removed`（模板移除）。UI 可推荐 `added/updated`，不默认采用冲突或项目改动；`removed`、当前 `active_preset` 和 `version` 不允许通过模板覆盖。同步记录属于项目和指定模型文件，不是 DSH 配置。详见[模板比较与写入计划](../../skills/axns-devflow/scripts/lib/model-template.cjs)。

示例（Python 字典用于说明怎样组成 JSON，不包含 HTTP 客户端实现）：`base` 为当前项目的 GET 基线，`settings_draft` 用该次读取返回的三个设置修订，`draft` 可用 4.3 的 `doc` 在临时目录演练。`preview_res` 和 `apply_res` 是各自服务响应。以通用模板新增 `research` 为例，若预览未返回该可选差异，则不发送这个选择。

```python
preview_body = {"action": "preview", "source": "generic", "doc": draft}
# POST preview_body → preview_res；用户确认后，取服务给出的原始 key：
entry = next(item for item in preview_res["entries"]
             if item["path"] == ["scenarios", "research"] and item["selectable"])
apply_body = {
    "action": "apply",
    "source": preview_res["template"]["source"],
    "revision": preview_res["template"]["revision"],
    "state_revision": preview_res["state_revision"],
    "keys": [entry["key"]],  # JSON 中该 key 的值为 "[\"scenarios\",\"research\"]"
    "associated": True,  # 若明确使用会话当前模型则传 False
    "doc": draft,
}
# POST apply_body → apply_res；界面只更新草稿。显式保存时才组成下一请求：
save_body = {
    "doc": apply_res["doc"],
    "revision": base["revision"],  # 模型文件修订，不是模板 revision
    "settings": settings_draft,  # 同时提交设置时使用，含三个设置修订
    "templateUpdate": apply_res["templateUpdate"],
}
```

预览请求在途时冻结草稿或给它分代；应用前和回包时都检查草稿与预览/发起时相同。草稿已变、模板变化、同步记录或所选差异失效时保留现有草稿，重新检查并重新确认选择；不要把旧票据的修订硬换成新值。

### 4.5 错误处理与重读策略

服务错误的 JSON 形状是 `{ "error": "说明文本" }`，并用 HTTP 状态码区分。不要靠中文原文分流所有错误，也不要把非 JSON 响应当成配置成功。服务设置请求超时 15 秒、请求头超时 10 秒；客户端仍须为启动、读取、写入与关闭各设有界超时。

| 现象 | 客户端处理 |
| --- | --- |
| `400` | 保留草稿并展示安全的服务错误。可能是 JSON/schema、禁用引用、分支或路径不合法、当前项目配置不可覆盖、模板差异失效、其他进程持编辑锁或本地写入错误。能定位字段则标注；不能确认时回读，不自行删锁、改写配置或把所有错误当表单校验。 |
| `403` | 核对回环地址、进程生命周期、握手版本、当前连接的请求令牌以及 `Host`/`Origin`。可回收自己的失效连接并重建读基线；不能更换端口碰运气，也不复用旧令牌提交。 |
| `404` | 核对进程、版本、HTTP 方法和精确路径。不回退到直接写文件或旧 EXE。 |
| `409` | 项目、模型或模板修订失效。保全草稿，回读，显示基线／本地／磁盘三方差异，让用户确认合并；对于模板重做预览和选择。不得带新 revision 原样覆盖。 |
| `413` | 说明 UTF-8 请求体/文件限制，保留草稿，建议删减不必要内容或缩小导入；不要通过分包写入绕过组合提交。 |
| 服务退出、网络中断、响应无法解析 | 进入“写入结果待确认”；保留提交时内容，先 GET 对照已提交变化、路径和全部相关修订。即使拿到了 `200` 但 GET 失败，也只标“写入成功回执已收到、显示待回读”，不要误报全部界面已同步。不无条件重试写请求。 |

## 5. 客户端页面与状态规则（新版验收基线）

### 5.1 需要保留的用户语义

以下顺序和控件条件来自[现行网页](../../skills/axns-devflow-ext-autopilot/references/model-page.html)，不用复制 HTML、CSS 或旧桌面布局。

| 页签 / 区域 | 新版必备信息与约束 | 建议的 Element Plus 组件 |
| --- | --- | --- |
| 首屏「项目状态」 | 独立、默认打开，按已读的**已保存状态**呈现 autopilot 声明、工作区、worktree 能力、适用时的集成分支、配置有效性与允许派发状态。不给项目编辑控件，不显示当前运行会话、不检查 DSH Team；编辑草稿时这个表不随之假变。 | `ElTabs`、只读 `ElTable`、`ElAlert`，加载和读取失败分开。 |
| 「模型配置」 | 搜索和编辑模型、启用、区分显示名/配置 ID/执行器/真实路由，提供能力声明和引用提醒。新模型未核实前保持禁用。改 ID 时更新可追踪的 `tier`/历史引用；删除有引用项应阻止，不静默替换。 | `ElTable` + 独立明细 `ElForm`，执行器枚举与文本 ID 不混用。 |
| 「开发配置」 | worktree 可用性、声明 autopilot、允许派发、项目模型选择两种模式。「集成分支」只在隔离开启时出现；关闭保持磁盘原值。仅在采用项目方案时显示方案选择，默认数据与阶段页共用。不要把显示出来的原分支当成可用分支，也不恢复旧执行入口表单。 | `ElSwitch`、`ElRadioGroup`、`ElSelect`、确认 `ElDialog`。 |
| 「场景&模型」 | 以默认模型＋例外编辑；标注继承、未启用及能力未声明；使用会话模型时只读保留。允许细分场景，但不把要求或场景模板解释成自动派发。 | `ElTable`、`ElSelect`、`ElTag`，选项的值保存配置 ID。 |
| 「阶段与模型方案」 | 映射阶段默认场景，编辑方案名称、说明、适用条件，复制分配或对比方案，切换项目方案受开发配置选择限制。历史协作预设可读却不进入常规选择，不能自动移除对应值。 | `ElForm`、`ElSelect`、对比 `ElDialog`。 |
| 「导入 / JSON」 | 文件导入、纯 JSON 文字、应用到同一份模型草稿和导出。原始文本未应用（包括暂时非法 JSON）可独立保全，不默默被表格覆盖。导入是改草稿，不是保存。 | `ElInput` 多行文本，原生打开/另存或本地文件选择。 |
| 公共工具栏 / 模板窗 | 「检查模板更新」「升级提示词」「重新加载」「导出草稿」及保存入口；模板按来源、差异分类和选中项明确展示，弹窗应用不落盘；升级提示词只提供读取、复制或下载。网页首屏隐藏导出/保存，开发页显示「保存开发配置」，编辑页使用「保存模型配置」，底层均走组合路径。 | `ElDialog`、`ElCheckbox`、`ElButton`；高风险更改前显示影响文件和目标范围。 |

### 5.2 状态必须分开管理

| 状态 | 内容与更新条件 |
| --- | --- |
| 连接与项目身份 | 当前目录、实测模型表路径、服务代次、握手验证结果。客户端存项目/会话 ID，不让 WebView 访问子进程令牌。 |
| 已读基线 `base` | 本次编辑开始的完整 `doc`、原开发设置、模板同步信息及四类写入修订；保留不可变副本，用于差异与冲突，不被表格 v-model 引用改写。 |
| 当前草稿 `draft` | 深拷贝的模型文档、开发设置、原始 JSON 文本和是否已应用、待保存模板票据。按字段分别记录 dirty；冻结在途提交的快照。只修改用户操作的面，不用子表单重建文档，保留未展示的合法键、历史选择和其他项目设置。 |
| 项目已保存 `persisted` | 由成功读取和校验路径的 GET 更新，供首页只读表使用；与已读基线通常初始相同，在冲突回读后可以不同。标识读入时的模板补齐内容或 `missing` 新表草稿，不能说这些已落盘。 |

**典型转移：**

1. **打开 / 切换**：启动或重连 → 握手 → GET → 验证项目及模型表身份 → 初始化 `base`、`persisted` 和可编辑副本。切换或退出前，对草稿提供保留、另存或显式丢弃；停止旧进程后增加连接代次，丢弃旧回包，**不带旧 revision、模板票据或分支列表到新项目**。
2. **编辑 / 本地保存**：表格和已应用 JSON 共用 `draft.doc`，原文未应用时独立保存。网页「导出草稿」只导出模型 JSON 或原始文本，不包含开发选项、修订或模板票据；网页失败时这些需另作记录。新版可增加本地草稿封装，按项目与模型文件身份索引，并明确标「仅草稿」，严禁持久化进程令牌或供应商凭据。
3. **显式提交**：发现共享表或开启派发等高影响变化先确认；原始 JSON 未应用、路径不符或已知冲突时禁用提交。生成 `doc/revision/settings/templateUpdate` 固定负载，只允许当前项目一条写请求在途。成功后 GET，根据回读重新建立 `persisted` 和 `base`、清对应 dirty；不覆盖提交期间用户更新的草稿。
4. **冲突或丢失确认**：保全模型草稿、原始文本、开发选择和模板意图，单独 GET 得到 `remote`。按 `base → draft` 与 `base → remote` 比较，先应用可确定不冲突的编辑，再让用户处理相同字段、对象删除、引用改名和模板冲突。核对新基线、项目路径与文件路径，重校验后由用户发起新提交；重读不意味着批准覆盖。
5. **运行验证**：显示“项目已保存”与“适用于后续新会话”的差别，真实 DSH 会话生效在外部另验；本工具不展示伪运行监控或未经观测的模型可用状态。

## 6. Python / FastAPI / Vue 3 / Element Plus / Tauri 实现建议（未实现）

### 6.1 先复用 Node 契约，不重写落盘逻辑

推荐首版：**Vue / Element Plus → Tauri 受限 IPC → Python / FastAPI 本机适配进程 → Devflow Node 配置服务**。Tauri 启动并管理随包 Python 进程，Python 按所选项目启动/回收 Node 子进程。Rust 侧仅代理已声明的业务调用，不让 WebView 直接连 Node，避免将 Node 令牌暴露给浏览器脚本或为它开启跨域。FastAPI 负责把流程、验证和错误交给 UI，不重新定义项目文件格式；并非当前仓库已有 Python 服务。

| 层 | 首版职责 | 不做什么 |
| --- | --- | --- |
| Tauri（Rust） | 目录/JSON 文件选择、IPC 参数白名单、sidecar 构建与生命周期、用户切换、优雅退出。仅暴露选择项目、读配置、编辑提交、模板预览/应用、草稿读写等具名操作；窗口能力最小化。本地路径用规范化结果和显式确认绑定。 | 不提供通用 shell、任意 URL/路径代理和宽泛文件权限；不以杀掉已有 Node/DSH 进程处理端口占用。 |
| Python / FastAPI | `ProjectSessionManager` 管理项目及代次，`NodeTransport` 用参数数组、明确 `cwd`、有界行解析和本机 HTTP 调用装配请求，串行化同项目的写入。对近期 GET 建立路径/修订上下文，翻译服务错误但保留 `status`，复用真实组合保存。对外可以暴露类型化的业务操作，例如读项目、提交草稿、模板预览与应用；这些不是上游 URL 的新增支持。 | 不直接读写 DSH profile；不把项目文件放数据库作为第二写源；不把 FastAPI 自有的错误对象、网络超时或 `422` 误称为 Node 契约。 |
| Vue 3 / TypeScript | `useProjectSession` 保存连接代次及已读/磁盘快照，`useConfigDraft` 管理表格、JSON 原文、差异与 dirty，`useTemplateReview` 管理预览快照与票据；视图只通过类型化的 `configClient` 发命令。TypeScript 区分上游 DTO、草稿和显示名，失败回包不得覆盖相同组件的新项目状态。 | 不通过深度 watch 自动提交，不把只读状态绑到表单 `v-model`，不处理 Node 子进程令牌。 |
| Element Plus | 以组件库实现第 5 节的输入与反馈。区分加载中、项目空白、校验错误、冲突、写结果待确认；禁用条件和错误信息可访问，结合回读证据给出准确提示。 | 不由前端视觉状态判断任务运行中、模型已可用或 Team 已开启。 |

**进程与权限建议：**先让 Tauri 只通过白名单 IPC 桥调用 sidecar。若 FastAPI 使用本机 HTTP，单独绑定回环临时端口和独立进程认证，仅由可信 Rust 层调用，保护本地接口的调用方与端口；不将两个令牌统一、持久化或置于查询串，不打开跨域通配。开发期若另有浏览器调试入口，把它视作独立威胁面，不作为发布默认。项目选择验证实际目录，Node 参数不拼 shell 字符串，外部共享表需显式确认。打包验证 Windows Unicode/含空格路径、启动和退出、进程树清理、缺少 Node/Git、包内资源以及关闭窗口时有在途请求的行为；不能从源码可运行推定每个平台的安装包可用。

**建议的模块落位（拟建，不是仓库现状）：**

```text
backend/     api/ · project_sessions/ · devflow_transport/ · contracts/
frontend/    api/configClient · stores/ · views/ · components/ · domain/
src-tauri/   sidecar/ · commands/ · capabilities/ · resources/
contract-tests/  临时项目夹具、协议行为、保存/回滚和打包验证
```

- FastAPI/Pydantic 可为握手、请求外层、修订和错误建立类型模型；类型层保留上游完整 `doc` 原貌、不对未展示字段做破坏性的自动裁剪或填默认值。省略与 `null`（尤其是 `modelAssociation`）语义不同，序列化时须保留差异。上游仍负责最终校验。
- 发布把经测试的 Node 运行时、匹配的配置服务源码/资源和 Python sidecar 作为独立部件锁定版本与哈希；测试发布目录里的实际服务，不只测开发源码。可先不引入 SQLite；若选 JSON 或 SQLite 持久化离线草稿，只存本机草稿及其基线标识，与项目文件、进程令牌及 DSH 凭据分离。收藏、个人目录同步、跨机共享、原生自动更新均不属于当前契约。
- 建议实施顺序：① 启动/握手/关闭与只读页 → ② 模型表无损往返和导入/导出 → ③ 开发设置、方案及附条件动显隐 → ④ 联合保存、冲突合并与响应未知恢复 → ⑤ 模板更新与升级提示词 → ⑥ 隔离打包与真实平台验收。若以后把 Node 服务重写为纯 Python，先建立当前服务的金样夹具和黑盒对照，逐项重现路径发现、SHA-256、语义校验、锁与失败补偿；不能让两个实现同时各自直接写项目。

## 7. 首版验收矩阵（待在新版客户端执行）

测试使用临时项目、独立回环端口、虚拟渠道和明确的 Git 分支；不打开真实项目来注入故障。故障前后比较配置文件字节或修订，截图只能证明界面，不代替落盘证据。

| 编号 | 前置 / 操作 | 可观察的预期 |
| --- | --- | --- |
| A01 | 启动全新临时项目，尚无模型表；打开配置中心。 | 默认首屏为独立只读「项目状态」，只显示已保存配置和实际文件目标；磁盘没有新增模型文件、不启动任务、没有 Team 运行状态。 |
| A02 | 在有本地 `main` 和 worktree 能力的夹具开启隔离，选择分支并保存；再关闭。另试不存在的分支。 | 开启时才显示选择；无效分支不能提交；关闭后分支值仍保留且已有 worktree 登记未变。 |
| A03 | 读取带三个执行器、不同 Provider/模型 ID、能力声明及合法未展示字段的表；改一处显示名后保存并回读。 | `executor/provider/model`、配置 ID、未编辑字段和旧引用往返一致。模型能力只是声明；不把显示名当 ID。 |
| A04 | 先选择会话模型，再选项目方案，设置默认模型、一个场景例外与一个阶段映射。 | 会话模式保留并锁定场景编辑；项目模式共用同一活动方案；合成阶段输入时按第 3 节解析，不创建新会话，不改变旧会话。 |
| A05 | 编辑表格、开发开关和不完整 JSON，导出草稿、取消关闭或换项目。 | 原始文本和开发选择可保全，草稿不会覆盖项目；不把仅导出或草稿持久化当项目保存。切项目不沿用旧修订。 |
| A06 | 两个窗口同读，A 提交后 B 再提交旧模型/设置修订。 | B 收到 `409`，项目保留 A 的版本，B 保全草稿；仅在回读、三方比较、确认后再提交。 |
| A07 | 让写响应在服务处理后无法交付；另试无效握手、未认证、服务关闭或重启。 | 写入状态待确认，先 GET 核对，不盲重试；无权限时不写、不泄露令牌，重连重新读基线。 |
| A08 | 预览模板，检查冲突和移除项，选一项应用；再显式保存。 | 预览/应用不动磁盘；保存才更新模型及同步基线，保留未选的本地值。旧票据或变更后的草稿被拒绝，先重新预览。 |
| A09 | 提交组合改动，分别制造过期设置修订或受控的后续文件写入失败。 | 校验失败没有半套新配置；受控写入失败后回读/哈希确认原模型、设置和模板记录未被部分替换。进程强杀与恢复失败另测，不填假成功。 |
| A10 | 加载仍引用历史协作方案的夹具，编辑不相干的合法字段；另把子级目标配置设为禁用，仅在夹具操作。 | 合法历史引用留存，可读取但不出现在常规选择；不自动迁移。已关联方案提交遇到无效子级引用会报错，草稿与原文件保留。 |
| A11 | 用两个独立临时用户/机器夹具配置不同供应商；只在其中一个保存；验证发布包不依赖另一份已安装技能。 | 另一环境的模型、渠道、凭据完全不变；服务和草稿不读写账户，自己的子进程退出，外部服务保持可用。 |
| A12 | 在授权的测试 DSH 环境应用初始化或升级默认项，再重启 DSH 并创建新根会话；单独通过已接入路径验证路由。 | 模拟或默认值文件写入与真实新会话证据分开；新根会话检查 Team 选项，已接入路径验证实际模型/渠道，旧会话及普通未分派子任务不被配置编辑改变。 |

### 当前文档核对范围

- 按当前工作树（基于 `3806806`，含原有未提交修改）核对网页、路由、项目发现和服务。隔离用例：[配置页测试](../../tests/model-page.test.cjs) 44 项、[工作流初始化测试](../../tests/workflow-init.test.cjs) 9 项（在带两个技能源码的临时副本运行，Team 使用模拟宿主和临时配置）、旧桌面契约相关测试 8 项（如握手（新版工作树 `devflow-config-client/tests/center-handshake.test.cjs`）、两端交替保存（新版工作树 `devflow-config-client/tests/cross-center.test.cjs`）、设置/冲突（新版工作树 `devflow-config-client/tests/settings-web-e2e.test.cjs`）、模板预览/应用（新版工作树 `devflow-config-client/tests/template-web-e2e.test.cjs`）），均通过。本轮运行 Node `v26.15.0`；未以仓库所固定的 [`v24.21.0`](../../.nvmrc) 重跑。
- 已检查相对链接、命令路径及 JSON 解析；将设置与组合保存示例交给当前服务的校验和写入函数在临时目录验证，另核对模板预览、应用、保存和过期票据。Python 示例用模拟响应验证 JSON 负载组装，不是已运行的 FastAPI / Tauri 客户端。
- 本轮没有做浏览器实测或新版/旧 EXE 桌面验收；名称含 `web-e2e` 的选中用例为 Node HTTP 调临时回环服务。没有启动真实 DSH 会话或调用模型，没有验证账户、Team 运行态、实际调度、跨机一致性或 Tauri 安装包。

## 附录：兼容读取与显式迁移

- `dsh_native`、`dsh_team`、`default.team`、`scenarios.*.team` 和 `dsh.{child_preset,scenarios,native_reasoning_models}` 为兼容数据。`dsh.child_preset` 必须引用已有方案；`dsh.scenarios` 必须是非空、不重复的已登记场景数组；`native_reasoning_models` 只可引用 Codex/Claude Code 执行器的配置 ID，表示接受其原生强度。旧 `team` 要求布尔 `enabled`；`worktree` 如有则为布尔；开启时才允许显式 `mode: "subagent"` / `"team"` 或 `max_members`（1–32，包含 leader，`subagent` 模式不支持人数上限）。不把这些字段映射成现代页面的 Team 开关。普通方案缺省走默认分配；有旧 `team` 的例外按源码继承相应规则，例如显式覆盖为非 DSH 执行器且未给 `team` 时不沿用默认的 `team`。仅已接线的历史子级路径才消费 `dsh_children`，普通 DSH 子智能体不据此自动调用。
- **本项目排障案例**：[根模型表](../../model-routing.json)中 `deepseek_main` 临时保留启用；历史 `dsh.child_preset` 指向 `dsh_native`，后者没有单独场景覆盖，子级场景会回退到 `deepseek_main`。即使当前可见的活动方案没有采用 DeepSeek，组合保存编译阶段仍可能因历史子级目标未启用而拒绝保存。用例应先保留草稿，只读追踪引用链；本次不禁用、不删除、不改绑、不重存本项目配置。
- 新版常规界面不提供「自动执行入口 / 命令桥」表单、「DSH 协作」页签或旧协作预设入口。旧命令参数、Orca 互调残留仅识别为迁移资料，不是当前或推荐执行路径。当前名称「按场景使用模型」「按任务使用模型」为显示层名称，保留 `mixed`/`project_balanced` 引用，不因换名改路由；保留用户自定义显示名。不要仅为“干净”删除仍被引用的历史方案，或用模板同步完成整套迁移。
- 完整迁移由 [axns-devflow-migrate](../../skills/axns-devflow-migrate/SKILL.md) 按[迁移手册](../../skills/axns-devflow-migrate/references/migration-playbook.md)处理：只读盘点、三方差异、保留工作区/会话与任务快照、明确文件清单和备份、用户确认后的最小差异及分层验收。不让客户端在加载、选择或保存时静默迁移。
