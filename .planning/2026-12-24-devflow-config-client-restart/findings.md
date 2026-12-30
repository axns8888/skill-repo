# Findings & Decisions

## Requirements
- 用户请求：“能否参照 `D:\Coding\Demo\TK-Worker`，重启客户端计划？”
- **关键纠正（2026-12-24）**：“当前的 `devflow-config-client`，已经是废弃状态，不要在这个基础上进行，你应该在根目录创建 `devflow-client-tauri`。”
- 交付目标：以 TK-Worker 的 Tauri 2 + Vue 3 架构与规划/证据闭环为参照，为根目录 `devflow-client-tauri` 建立可跨会话恢复的唯一权威多级 WBS 与从零启动路径。
- 用户全局规则：重大/跨会话项目须有完整多级 WBS、唯一权威文档（含已做/未做/要做/禁区、Git/标签状态、权威 Timeline ID），新会话先读；禁用插件不得改用等价桌面/系统输入路径。

## Research Findings
- 当前仓库 `AGENTS.md`：`extensions: [autopilot]`、`task_workspace: single`、`integration_branch: main`、`autopilot_config: _plan/autopilot.json`；**未启用 worktree**。
- `_plan/autopilot.json`：`execution.enabled=true`、`adapter=session`、`timeout_seconds=30`、`require_units=false`。
- Git：`main@52da7d9`，无标签；`model-routing.json` 已修改；`devflow-config-client/`（已废弃）、3 个 `.bak-20261221-*` 与 `%SystemDrive%/` 未跟踪。根目录 `devflow-client-tauri` 此前不存在。
- 功能契约基准：`skills/axns-devflow-ext-autopilot/scripts/model-page.cjs`（loopback 编辑器，绑定当前项目目录，无模型调用或任务启动）；默认端口 `19321`，支持 `--headless`、`--personal`、`--file`、`--from`、`--port`；`save()` 使用 `process-lock.cjs`、SHA256 revision 乐观锁（409）、`catalog.validate`、`projects.REQUIRED` 必备场景与原子临时文件写入；`load(file)` 限制 128 KiB。
- 现行网页契约模块：`scripts/lib/model-config.cjs`、`model-project.cjs`、`model-template.cjs`、同目录 `lib/core.cjs`，以及 `axns-devflow/scripts/lib/model-project.cjs`；网页实现保持只读，作为新客户端的功能对照与后端契约。
- TK-Worker 桌面参照：`apps/desktop/src-tauri/Cargo.toml` 使用 `tauri ~2.12.1`、`tauri-build ~2.7.1`、`tauri-plugin-dialog ~2.8.1`、`serde`、`uuid` 与 Windows `windows-sys` Job Objects；`[lib] name = "tk_worker_lib"`。
- TK-Worker `apps/desktop/src-tauri/tauri.conf.json`：Tauri 2 schema、identifier `com.nikos.tk-worker`、初始窗口 800×600 `visible:false`、bundle 图标集合；运行配置由 `config/generated/{development,package}/tauri.generated.conf.json` 派生（`devUrl`、`frontendDist`、`beforeDevCommand`、`beforeBuildCommand`）。
- TK-Worker `apps/desktop/src-tauri/src/lib.rs`：`BackendState` 持有子进程、Windows Job 句柄与 `BackendRuntime`；停止时先发 `POST /api/v1/task/runtime/shutdown`，等待进程退出（12 秒）后再 `TerminateJobObject` 回收 Nuitka onefile 子树，避免遗留后台进程。
- TK-Worker 前端：`apps/ui/package.json` 使用 Vue 3.5、Vite 8、TypeScript ~6.0.3、Element Plus、`@tauri-apps/api ~2.12.1`、`pinia`、`vue-router`，并区分 `dev:tauri` 与 `build:tauri`。
- TK-Worker 规划参照：`.planning/2026-11-05-python-vue3-tauri-guide` 采用 `task_plan.md` / `findings.md` / `progress.md` 三件套；`.planning/.active_plan` 指向活动任务；`_plan/process/README.md` 强调唯一活动任务索引、状态如实分开与不把历史确认当本轮就绪。
- `planning-with-files` 提供 `init-session.ps1`、`check-complete.ps1`、`set-active-plan.ps1`，规定每 Phase 仅一个 `**Status:**` 标记。

## Technical Decisions
| Decision | Rationale |
|----------|-----------|
| 完全放弃 `devflow-config-client`，根目录新建 `devflow-client-tauri` | 用户明确声明旧客户端已废弃；不复制其源码、SQLite、EXE 或快照。 |
| 以 TK-Worker `apps/desktop` 为架构参照、以现行 `model-page.cjs` 为功能契约 | 借鉴已验证的 Tauri2+Vue3 服务生命周期与权限边界，避免旧快照漂移。 |
| 本轮只交付权威计划、Timeline 与新目录章程 | 先固定范围与禁区，避免影响未提交工作区与真实项目配置。 |
| 唯一权威 Timeline 改为 `tree-eba9574575a967a8` | 旧树 `tree-dfdb11ee5fd6aeef` 含废弃客户端范围，仅作历史保留。 |

## Issues Encountered
| Issue | Resolution |
|-------|------------|
| 初版误按旧客户端基线制定重启计划 | 用户纠正后全量重写权威文档、findings、progress 与 WBS，旧 Timeline 树退役。 |
| 全仓递归搜索与 glob 输出过大 | 改为分层目录枚举与定向 grep/read。 |
| `memory__memory_search` 工具名简写导致 ReferenceError | 使用完整键名 `mcp__magpie__magpie-memory__memory_search`。 |

## 2026-12-25 增量事实

- 用户新增需求：配置方案与主机不是一对一，一台主机可同时持有多个配置方案。已确认口径：以「配置方案」为主体，方案与主机多对多，允许不绑定主机的通用方案；存于客户端 `data/profiles/`，按主机或关键词筛选，手动套用并自动备份当前配置；导出／导入 JSON 用于跨主机快速复制启用；自动迁移旧 `data/hosts/*.json` 并归档备份。版本按 `0.1.x` 修订号递增为 `0.1.4`。
- 用户新增需求：场景配置需显式指定模型推理深度，而不是直接复用模型默认设置。已在配置中心与桌面客户端同时落地：方案默认与单场景可选 `reasoning`，按所选模型 `supported_reasoning` 校验，覆盖模型默认强度并贯通预览、子级场景与浏览器解析；客户端升版 `0.1.1`（0.1.x 阶段内递增修订号，不直接升次版本）。

- `devflow-client-tauri` 已实现为 `0.1.0` 可运行基线，用户明确「当前效果较差，需要持续演进」，目标由「从零启动」转为「按显式版本迭代改进」。
- 版本依据：`devflow-client-tauri/package.json` 与 `src-tauri/Cargo.toml` 均为 `0.1.0`；新增 `VERSION.md`，提交 `5a053bf`，附注标签 `devflow-client-tauri-v0.1.0`，已推送 Gitee `origin` 与 GitHub `github`。
- 验收依据：`ACCEPTANCE.md` 记载 1920×1080 逐页视觉复核、8 项已修复问题、逐页核对、自动化验证（`npm run type:check`、`npm test` 13/13、`cargo test` 3/3、`npm run build`、`npx tauri build --no-bundle`）；`PARITY.md` 记载与配置中心功能对照。
- 技能仓库外围修复已提交推送：`a444c36`（浏览器操作场景中文诊断、最低 Node 版本 `>=24`）、`9ce1f0e`（第三方安装锁清理与文档）；全量校验 308 项，307 通过、1 跳过、0 失败。
- 已按用户要求删除 `devflow-config-client/`（约 25.7 GB、59,992 文件）与误生成的 `%SystemDrive%/`；仅保留「已废弃」的事实记录。

## Resources
- 参照计划：`D:\Coding\Demo\TK-Worker\.planning\2026-11-05-python-vue3-tauri-guide\task_plan.md`
- 参照过程索引：`D:\Coding\Demo\TK-Worker\_plan\process\README.md`
- 参照桌面实现：`D:\Coding\Demo\TK-Worker\apps\desktop\src-tauri\Cargo.toml`、`tauri.conf.json`、`src\lib.rs`
- 现行功能契约：`D:\Coding\Axns8888\skill-repo\skills\axns-devflow-ext-autopilot\scripts\model-page.cjs`
- 新项目章程：`D:\Coding\Axns8888\skill-repo\devflow-client-tauri\README.md`

## 2026-12-27 · 项目接入判据

磁盘回读、运行时选模和模型调用是三组证据。未启用调度或未关联项目模型时，写入成功也不得展示路由已加载。短单优先级高于阶段；旧会话不因改表自动换模。实测有活动工单时切换工作区与回滚需停止，保留此门禁。

## V0.2.3 · 场景与接续

旧版让渡回执记载的下一短单与后续获准准备的可办项可能分离。复现后在无活动窗口且阶段就绪时优先当前准备项，历史回执及半写恢复按原语义保留。用户场景决定适用规范，不等于授权或验收，不能以模型选择的成本推断业务交付价值。当前仓库有手动计划而无调度登记；原项目开关保持原样。

## 0.2.3 统一版｜观测边界

原始派发、接管、让渡、完成、人工投入与验收周期不是同一个时间。只有有效原始记录可用于提示；任务未交权、旧回执失效、结果不明或来源残缺时标未知，优先核查原记录，不盲目重发。开发试点与应用评测独立分组；示例中的低耗时不能抵消越权。技能版本来自主技能清单，打包同时核对派生模板；用户已采用的历史基线保持原状。

## 最终验收补强

防重由本机标记、原生事务锁、签名历史中的同一操作编号及现状复验共同保护。短单把用户所选场景写为调度器原生格式，导出核验项目修订，实际授权与执行仍由原登记门禁决定。交接保留历史让渡摘要，合法改选用新短单的独立摘要，历史暂停不误伤无关可办项。
