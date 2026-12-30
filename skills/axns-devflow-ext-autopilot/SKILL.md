---
name: axns-devflow-ext-autopilot
description: axns-devflow 的可选自驱调度扩展。在项目 AGENTS.md 的 extensions 包含 autopilot 时，读取已登记任务、阶段完成证据和窗口占用，生成阶段推进、模型路由及已验收任务结案建议；显式开启执行后支持阶段领取、互斥派发、证据回调与中断恢复。核心仅走 DSH / session 路线，Orca 已拆为独立可选附加项。
metadata:
  version: "1.0.0-rc.29"
---

# 自驱调度扩展

宿主为 `axns-devflow`，可叠加 `axns-devflow-ext-worktree`。先读宿主与项目约定；宿主缺失时报告依赖。本扩展沿用主协调者指定的一份权威计划、任务证据与验收流程，新增的仅是临时调度元数据。协调者持有全局目标/依赖/整合责任；执行者只在已登记 task-id、授权和当前 scope 内工作，不重复登记、重选模型或调查无关全项目背景。集成分支必须来自已核实配置，并在派发基线中固定。

## 路线门禁

- 核心技能只提供 DSH / `session` 路线（以及通用命令桥 `dsh-bridge.cjs`）。
- Orca 相关代码与文档已独立拆至可选附加项 `axns-devflow-ext-orca-bridge`。核心门禁默认拒绝任何指向 Orca 桥的 `execution.command`，且 `runner automation --adapter orca` 需附加项与显式开关；不启用、不混用、不自动探测 Orca。

## 入口

先区分手动计划、调度登记与真实执行。`.planning/.active_plan` 是项目手动计划入口，不用于领取；单工作区登记看 `_plan/.active_plan`，隔离登记看 `_plan/active/*.pointer`。无登记不等于无工作，派发开关或过期心跳也不能证明新会话已启动或原执行者已停止。继续已登记工作时只核实受影响的版本、执行权、清单、证据和阻断；新场景与预设仅用于后续选择，不改在途快照。不要把简单场景当成绕过强制清单或阻塞式人工验收的许可。

1. 从主检出目录 `AGENTS.md` 读取 `extensions: [autopilot]` 和 `autopilot_config`。没有开关时保持手动模式；安装或自然语言提及均不启用。
2. 读 [决策协议](references/protocol.md)，按 [配置字段](references/config.md) 核实配置、运行态和平台能力。首次接入按 [README](README.md) 操作。
3. 运行只读脚本，始终同时检查退出码和 JSON：

   ```powershell
   node "<扩展目录>/scripts/autopilot.cjs" status --project "<项目或任务 worktree>" --summary
   node "<扩展目录>/scripts/autopilot.cjs" decide --project "<项目或任务 worktree>" --summary
   ```

   只看某个任务加 `--id TASK`；省略 `--summary` 保持完整 JSON。查询状态不触发调度、重新选模或构建；接续优先用 runner `brief --id TASK`。
4. 需要实际执行时读 [执行与恢复](references/execution.md)。只有 `execution.enabled` 为 true 才接受新派发；DSH 会话使用 `runner.cjs claim`，外部 DSH 命令桥使用 `tick`。claim/tick 优先完成可收尾任务；返回 finished 时该轮已结案，返回 request 时只执行该工单阶段并回调交接。
5. 只读判定退出码 0 时，仅执行当前授权和平台能力允许的建议；1 表示读取或配置失败，不动作；2 表示没有可执行动作且有任务需要处理。任务自身异常只 hold 当前任务（`blocks_batch: false`），独立任务仍可执行并退出 0；配置、共享登记或协调锁损坏直接退出 1，不派发。显式人工验收等待维持非错误等待。`hold` 是等待原因，不代表测试失败。

## 必须保持

- **建议与执行分离。** `autopilot.cjs` 始终只读；`runner.cjs` 在显式开启后维护占位、阶段、心跳、回执和证据事件。平台负责会话和定时唤醒。command 适配器只使用随附直接 DSH 桥或接入方提供的非 Orca 桥；真实联调范围之外不宣称已无人值守运行。
- **不扩张授权。** 只调度已登记、已授权的任务；scope、依赖、交付范围及授权变化交由宿主处理。已授权 worktree 任务默认包含范围内提交、技术验收后的本地合入、归档和本任务资源删除；沿用明确的用户限制。启用配置不授予派生代理或外部发布的权限。平台创建子代理仍须符合会话授权。
- **先完成再推进。** 文件存在不代表阶段完成。只有显式 `completed`、有效证据和当前受测提交身份才可进入下一阶段。默认最高 P4；P0 可沿用已有执行授权，不要求再次开窗确认；用户明确要求回报后等待时保留该边界。
- **窗口属于任务。** 一个任务同一时刻只允许一个活动写入窗口。默认不按步骤或模型强制换窗；同一执行者可在已授权的有限目标内连续推进，阶段证据与检查点仍按门禁记录。仅当项目明确启用 `execution.require_units=true` 时，才采用逐短工单新会话的额外隔离约束；模型切换先交接并关闭旧窗口。已结案窗口不得复用其旧回调或持权执行新任务。
- **占用不能靠猜。** 丢失或过期心跳不会自动释放窗口。开窗去重由 runner 在共享锁内原子预留；外部启动桥须能按 dispatch_id 查询，重复读取建议不等于执行幂等。
- **验收必须有事实。** 默认开启 `finish_task` 能力，实际执行仍要求 `execution.enabled=true`；已有显式 false 保持关闭。仅 worktree 模式支持机械结案，要求技术验收通过、完整候选 HEAD、已提交验收材料、干净工作区，且已合入或可快进合入。人工验收独立读取主检出目录 `_plan/prompts/acceptance.json`，默认关闭；开启且非阻塞时保留待确认状态，不阻止结案；显式阻塞时要求该候选的独立 `human_acceptance` 真实回执。脚本不能判断验收真伪，由执行窗口用真实检查及 `--accepted-head` 声明技术通过，不推测或伪造人工确认。
- **复用平台清单。** DSH 原生自动化负责唤醒，原生清单组织本阶段步骤并关联 task-id；按宿主 [工具协作](../axns-devflow/references/tool-integration.md) 衔接 PyCharm，不复制第二份计划、不同时开启两个平台执行同一任务。
- **失败可追溯。** fail/interrupt 累计当前阶段失败次数；控制者核实原因与原回执后用 retry 恢复相同阶段，保留历史且不清零预算，不自动重试未知会话。非 Git 完成同样绑定内容快照。
- **复用既有仲裁。** 任务状态、依赖、scope、持权与结案仍归 worktree 扩展；runner 在共享锁内委托 worktree helper 收尾，不另造登记协议。单任务模式槽位固定为 1。

## 能力

| 能力 | 默认 | 作用 |
| --- | --- | --- |
| `advance` | 开，最高 P4 | 建议执行当前待办阶段或进入已完成阶段的下一阶段 |
| `switch_model` | 开 | 建议模型路由；没有模型表时沿用平台当前模型 |
| `open_window` | 开，仅已登记任务 | 在可用槽位内建议调度；实际操作由平台完成 |
| `finish_task` | 开 | 对已验收 worktree 任务执行本地合入、归档及工作区/分支删除，支持中断重试 |

调度运行态写在主工作区 `_plan/autopilot/<task-id>/`，计划和证据仍在任务工作区 `_plan/process/<task-id>/`。格式、写入责任、去重及恢复顺序见 [决策协议](references/protocol.md)。

## 有界会话执行

持续执行时按短工单拆分大阶段，使用 `execution.require_units=true` 要求每次派发带有界输入、目标、范围和步骤/时间预算。`init --unit`/`prepare --unit` 登记工单，`takeover` 确认新会话身份后开始；`heartbeat --steps` 报告预算，`yield --next-unit` 让同一阶段在下一新会话继续，只有完整阶段通过才 `complete`。正常换窗不累计失败次数，也不暂停整体目标。协调窗口同时按宿主交接规则保持有界。命令、兼容和合作式预算限制见 [执行与恢复](references/execution.md)。

上下文已阻断时，新协调者先 `brief --id` 读取有界运行态摘要；核实旧执行者停止后，通过 `resume-yield --confirmed-stopped` 恢复同阶段或半写交接。预算从派发窗口建立起算；到达边界时 precheck 会提示恢复，但仍保留原窗口持权。未启用本扩展的项目使用宿主独立接续摘要脚本和原手动接管规则。

需要把阶段拆成可见的执行清单时，在任务记录目录创建 `execution-plan.json`，用短工单文件列出顺序和依赖。使用 `runner plan --project <项目> --id <task-id>` 查看详细清单，使用 `runner progress` 查看有界进度；每个新窗口会记录当前清单项和窗口序号，回执绑定清单项 ID。清单进度由真实回执、证据和依赖派生，不能用窗口启动或模型文本代替完成。清单存在时，`init`、`prepare`、`claim` 和 `yield` 会校验清单项摘要及 `depends_on`，未完成依赖会拒绝推进。未声明清单的旧任务保持原有兼容行为。按宿主 [执行能力分工与配置](../axns-devflow/references/execution-setup.md) 选择工具组合；DSH 为可选执行者，不能以其缺失阻塞非 DSH 路径。仅当选择 DSH 的原生子任务能力时，按 [DSH 原生调度与上下文交接](references/dsh-native.md) 使用该能力；这不证明新根会话与持续调度可用。依据各会话当前上下文总量、下一动作成本、检查点及执行子树状态判断继续、派发 fresh 子会话或交接主会话；可用 `scripts/context-decision.cjs` 只读辅助判断，不按单条消息大小或累计 token 决定。根会话交接仍须真实新会话入口与旧执行者停稳证据。

需要按项目、任务或短工单选择已知模型，以及控制 DSH 团队时，读 [DSH 原生调度与上下文交接](references/dsh-native.md) 与 [配置字段](references/config.md)。个人与项目模型表可单独维护，必备场景为 planning、implementation、simple_execution。在目标主机用 DevFlow 便携客户端「项目接入」选择项目、预览并确认写入；不主动启动旧网页。项目环境文件的 DSH 期望值不等于全局已生效，须由用户单独确认后应用。项目发现/创建规则见宿主的 [项目模型配置](../axns-devflow/references/model-routing.md)。仓库根目录 `model-routing.json` 保留个人设置；项目通过 `model_config_file` 引用，使用 `model-config.cjs` 的 show/preview/use/assign 检查和切换，不在安装目录维护个人配置。DSH 的 `dsh-session.cjs` 在独立 headless 进程中应用临时 overlay；默认只生成并验证启动清单，显式 `--run` 才启动。它不充当 runner command 桥，也不自动恢复原业务；配置合成、启动选择与实际模型调用证据分别记录。团队开关不授予未授权的委派；已授权团队仍保留一个任务主执行者，分开写范围、短工单预算与结果整合责任。浏览器子任务派发时，协调窗口只移交已授权目标、项目路径与只读或可写边界，不代替子智能体开窗；由实际执行者加载 `dsh-browser-execution` 与 `axns-devflow-ext-browser-control` 动态读取尺寸配置，通过插件原生视口能力或经授权的兼容校准流程创建并核验最终标签，回传目标尺寸、创建与导航后实测尺寸及标签 ID，不重复开窗。

配置中心工具栏提供「检查模板更新」和「升级提示词」。模板更新先比较草稿，默认保留项目自定义，显式保存后记录内容指纹与同步基线；使用端操作见 [README](README.md#使用端跟进技能与模板更新)。

## 跨会话执行清单与进度恢复

项目级进度先运行 `runner.cjs overview --project <项目>`，单工单再读 `brief` 和 `progress`。在配置中心「项目执行中心」查多级树、依赖、证据与历史。长任务登记时列出多级阶段、工作包、验收叶及依赖，使用项目树索引，不手填第二份进度。生命周期变动后自动刷新；若出现 `view_warning`，查询原回执并重建展示，不重复执行。跨机、归档、防循环、`checkpoint` 及 `progress doctor/recover` 必须按[执行中心说明](references/execution-center.md)先预览、核实授权与原持权再操作。

长任务或用户明确要求清单时，启用显式必需模式：`execution.require_progress_manifest: true`、`init --require-progress --reason <目标>` 或 `progress-policy --id <task-id> --reason <原因>`；`init` 同时提供 `--unit` 时登记即建立带稳定 ID 与依赖的 `execution-plan.json`。必需清单缺失或损坏时，`brief`、`progress`、`decide` 返回一致的健康度、只读恢复草案、阻断与下一步，并禁止开启新业务窗口；普通单步任务保持兼容。

交付层以 `_plan/process/<task-id>/delivery-items.json` 的验收项 ID 为唯一分母，证据通过 `evidence` 命令写入运行态事件并校验版本、角色、环境、结果与当前提交；过程通过不代替真实业务通过，旧证据失效转待复核并保留历史。人工决定由 `human-decision` 独立记录，与技术验收和发布状态分开。

业务通过须由已接管的对应短工单提交，绑定本次派发、版本、角色、脱敏测试对象和非空证据文件，并逐一核实必需文件。旧回执只能查阅，不能补报业务通过。开启清单必需模式并配置具体模型时，接管须传真实请求头路由；无路由配置不据此虚构验证。暂停时禁止继续业务写入，可记录失败并安全交权。

固定展示入口为 `runner.cjs view --project <主目录> --id <task-id> [--format markdown]`，从同一事实源原子生成 `_plan/autopilot/<task-id>/progress-view.json` 与 `.md`，支持 `--expected-revision` 与事实源时间防旧版本覆盖，不改变业务快照。`blocker` / `blocker --resume` 管理显式暂停，`recovery-draft` 输出只读恢复草案。交接快照门禁不放宽：反馈等非业务文档影响快照时，`snapshot_guidance` 只显示具体路径与受控 `rebaseline --allow-paths` / 回退选项。

### 项目接续与版本核对

新派发在回执中单独保留 `launch_snapshot`，用于判断当时的场景、预设与配置版本；不表示实际执行或调用成功。无有效平台证据、未提供原场景、配置版本不同或旧执行者未交权时，不可用当前表补签或直接重发。
