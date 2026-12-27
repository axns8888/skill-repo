# Task Plan：Devflow 桌面配置客户端（devflow-client-tauri 0.1.0 基线与持续演进）

> **唯一权威文档**：本文件是当前桌面客户端主线的唯一权威入口，包含多级 WBS、进度、当前主线、已做/未做/要做/禁区、Git 与标签状态以及权威 Timeline ID。新会话必须先读本文件，再读 `findings.md` 与 `progress.md` 的证据；不得仅凭局部任务名或单批裁决单继续。
> **权威 Timeline ID**：`tree-fb6087a32bffd1bf`（此前 `tree-eba9574575a967a8` 为 0.1 基线历史，已完成工作不重置）。

## 当前主线：V0.2.2（以本节为准，下方为早期记录）

- 权威时间线：`tree-fb6087a32bffd1bf`。新会话先读本节和末尾验收记录。Git 基线为 `main` 的 `85ae911`；本地 V0.2.1 便携版是本次基础，未推送、未打新标签。
- 当前状态：V0.2.2 本地构建交付，以下工作包均已完成，未推送。已通过 377 项仓库、66 项客户端、24 项原生、19 步桌面、真实 P2 模型订单及独立仓库结案验收。
- 下一步：只按新需求推进；未覆盖第二台实体主机、真实业务项目写入、全局设置变更与所有供应商可用性，不能以当前证据推断通过。
- 证据：`devflow-client-tauri/portable-dist/DevFlow-0.2.2-验收记录.md`、同目录脱敏证据及本计划的 `progress.md`。
- 禁区：禁止替换现有业务项目、强行启用调度、读取或复制凭据、随包携带个人数据、伪造模型调用或回执。测试只在独立目录；未收到授权不发布或推送。

| 工作包 | 执行任务 | 通过条件 |
|---|---|---|
| 1.1 项目接入 | 1.1.1 绑定目录；1.1.2 自动读取；1.1.3 同步到草稿与另存 | 主机与项目互不串用，冲突时不丢失草稿 |
| 1.2 应用 | 1.2.1 字段预览；1.2.2 受控写入；1.2.3 回读、回滚 | 变更可回退，禁止旧预览覆盖新内容 |
| 1.3 验证 | 1.3.1 真实选模；1.3.2 宿主检查；1.3.3 付费调用确认与工单证据 | 区分已写入、已加载、调用证据和任务回执 |
| 2.1 验收 | 2.1.1 隔离仓库注册与完成；2.1.2 桌面桥测试；2.1.3 便携包验收 | 结果可复查，未通过项如实保留 |

> **参照范式**：`D:\Coding\Demo\TK-Worker\.planning\2026-11-05-python-vue3-tauri-guide`、`D:\Coding\Demo\TK-Worker\_plan\process\README.md`、`D:\Coding\Demo\TK-Worker\apps\desktop\src-tauri\`。
> **关键纠正（2026-12-24，用户明确）**：`devflow-config-client` 已废弃，**不得在其基础上进行**；必须在仓库根目录新建 `devflow-client-tauri`。
> **0.1.0 基线（2026-12-25）**：`devflow-client-tauri` 已实现为 `0.1.0` 并以提交 `5a053bf`、标签 `devflow-client-tauri-v0.1.0` 推送至 Gitee 与 GitHub。用户明确当前效果较差，需持续演进；版本号记录见 `devflow-client-tauri/VERSION.md`。

## Goal

以 Tauri 2 + Vue 3 持续演进 `D:\Coding\Axns8888\skill-repo\devflow-client-tauri`，在已推送的 `0.1.0` 可运行基线上改善视觉效果、交互质量与交付完整性，按显式版本号递增并保留可追溯证据；不复用已废弃的 GPUI 客户端源码、数据库、可执行文件或快照，不改写目录外真实配置。

## Next Step

经用户确认后执行 `S6-W01-T01`：梳理 `0.1.0` 的视觉与交互问题清单，确定 `0.2.0` 演进范围、验收口径与版本号；每轮演进先更新 `devflow-client-tauri/VERSION.md` 与 `package.json` / `Cargo.toml` 版本字段，再提交并打标签。

## Current Phase

Phase 6

## 当前主线、状态与边界

### 当前主线

主线 ID：`2026-12-24-devflow-config-client-restart`（沿用已初始化的 PWF 计划目录与 `.planning/.active_plan` 指针，名称保留历史标识，权威目标为 `devflow-client-tauri` 的持续演进）。历史计划目录全部保留、不覆盖、不回滚。

### Git 与标签状态（2026-12-25 实测）

分支 `main`，HEAD `5a053bf`（`feat(devflow-client-tauri): 0.1.0 首个可运行基线`）。
标签：`devflow-client-tauri-v0.1.0`（附注标签 `0a86292`，指向 `5a053bf`）。
远端：`origin`（Gitee `https://gitee.com/sdtckj/skill-repo.git`）与 `github`（`https://github.com/axns8888/skill-repo.git`）的 `main` 与上述标签均已推送并核验一致；同批推送的技能仓库修复提交为 `a444c36`、`9ce1f0e`。
工作区：`M .planning/.active_plan`；`M model-routing.json`；`?? .planning/2026-12-24-devflow-config-client-restart/`；`?? model-routing.json.bak-20261221-1522`、`-1618`、`-1620`。`devflow-config-client/` 与 `%SystemDrive%/` 已按用户要求删除。

### 已做（本轮已核实并完成）

- [x] `S0-W01-T01` 核实 Git、分支、标签、未提交与未跟踪保护范围。
- [x] `S0-W01-T02` 按用户纠正确认 `devflow-config-client` 已废弃，禁止以其源码、SQLite、EXE、`runtime-contract/` 快照或预览脚本为基础。
- [x] `S0-W01-T03` 核对 TK-Worker 规划范式与 Tauri 实现：`apps/desktop/src-tauri` 使用 Tauri 2.12.1、Cargo `tk_worker_lib`、`tauri.conf.json` + `config/generated/*/tauri.generated.conf.json` 派生、Vue 3/Vite 前端与 `@tauri-apps/api ~2.12.1`，Rust 侧以 Windows Job Object 回收本地服务子树。
- [x] `S0-W02-T01` 重写 PWF 三件套，并通过 `check-complete.ps1 -Validate`（原 5 phases）。
- [x] `S0-W02-T02` 在根目录创建 `devflow-client-tauri/README.md` 章程（空项目，仅章程）。
- [x] `S0-W02-T03` 建立并绑定新权威 Timeline `tree-eba9574575a967a8`，切换 `.planning/.active_plan`。
- [x] `S1–S4`（`0.1.0` 基线）：按 `ACCEPTANCE.md` 与 `PARITY.md` 记载，完成 Tauri 2 + Vue 3 壳、本地回环服务与鉴权、6 个配置页面、备份/恢复/导入导出、逐页视觉复核与修复；自动化验证记载为 `npm run type:check`、`npm test` 13/13、`cargo test` 3/3、`npm run build`、`npx tauri build --no-bundle` 通过（本轮未重跑客户端测试）。
- [x] `S4-W02` 版本与交付：`0.1.0` 记录在 `package.json`、`Cargo.toml`、`VERSION.md`、`README.md`；提交 `5a053bf`、标签 `devflow-client-tauri-v0.1.0` 已推送 Gitee 与 GitHub。
- [x] 外围修复：技能仓库浏览器场景中文诊断、最低 Node 版本 `>=24` 与第三方安装锁清理已提交推送（`a444c36`、`9ce1f0e`）；全量校验 308 项，307 通过、1 跳过、0 失败。

### 未做 / 待验证

- `0.1.0` 当前效果较差：视觉细节、交互流畅度与文本编辑体验需要按问题清单持续演进。
- MSI/NSIS 安装包受 WiX 下载中断限制未完成；发布版可执行程序可直接使用。
- 桌面端 WebView2 输入框文本改写受系统输入禁用限制，文本编辑与 409 冲突闭环由 REST 契约测试覆盖，仍需后续实窗与交互改进。
- 本轮更新计划文档后须重跑 PWF `check-complete.ps1 -Validate`；客户端源码测试在后续演进轮次重跑并写入 `progress.md`。
- 发布范围与增强功能优先级待 `S5` 人工裁决。

### 要做（按依赖顺序）

1. `S6` 演进规划：梳理 `0.1.0` 视觉与交互缺陷，确定 `0.2.0` 范围与验收口径（先经用户确认）。
2. `S6` 演进实现：按版本递增修复界面、交互与交付缺口，每轮同步 `VERSION.md` 与版本字段。
3. `S6-W02` 质量门禁：重跑前端 type:check / lint / build / tests 与 Rust 构建，记录真实命令与退出码。
4. `S7` 实机验收与交付：dev/build 启动健康退出、项目文件保护、证据回流与用户实窗确认。
5. `S5` 人工裁决：发布范围、安装包策略与增强功能优先级。

### 禁区（硬约束）

**绝不基于、复制、迁移或引用 `devflow-config-client/` 的任何源码、SQLite、EXE、runtime-contract 快照、start-preview.ps1 或 PARITY 结论**；该目录及误生成的 `%SystemDrive%/` 已于 2026-12-25 按用户要求删除，仅保留「已废弃」的事实记录。
不覆盖、不回滚、不提交 `model-routing.json`、三个 `.bak-*` 备份与既有历史 `.planning/` 计划。
不在真实项目目录或未隔离配置上做写入验证；不并行启动同库服务；不按进程名结束非本次自有进程。
不伪造自动回归通过，不把历史证据记作本轮通过，不代用户勾选人工验收项，不自动提交、打包发布或写现役目录。
遵循用户全局规则：禁用/卸载的桌面或浏览器控制插件一律不调用或走等价替代路径；涉及桌面实窗操作前先确认当前允许的控制方式。

## 多级 WBS（Timeline: tree-eba9574575a967a8）

| 层级/ID | 名称与验收口径 | 状态 |
| --- | --- | --- |
| S0 | 阶段0：基线纠正与唯一权威计划 | 完成 |
| S0-W01 / T01–T03 | 事实禁区核对、旧客户端废弃确认、TK-Worker 基线 | 完成 |
| S0-W02 / T01–T03 | PWF 三件套、新目录章程、Timeline 与活动指针绑定 | 完成 |
| S1 | 阶段1：契约与骨架（0.1.0） | 基线完成 |
| S1-W01 / T01–T02 | 现行网页契约核对、工具链、目录分层、最小闭环 | 基线完成 |
| S1-W02 / T01–T02 | Cargo/Vue 工程骨架、配置派生与权限边界 | 基线完成 |
| S2 | 阶段2：Tauri 壳与本地服务生命周期（0.1.0） | 基线完成 |
| S2-W01 / T01–T02 | Tauri 2 配置/最小 ACL、健康就绪与子树回收 | 基线完成 |
| S2-W02 / T01–T02 | Node 契约桥、前后端类型与 409/锁冲突模型 | 基线完成 |
| S3 | 阶段3：Vue3 配置界面（0.1.0） | 基线完成 |
| S3-W01 / T01–T02 | 6 个核心配置页、草稿/保存/冲突反馈 | 基线完成 |
| S3-W02 / T01 | type:check、lint、build 与测试（ACCEPTANCE 记载） | 基线完成 |
| S4 | 阶段4：实机验收与交付（0.1.0） | 基线完成 |
| S4-W01 / T01–T02 | dev/build 启动健康退出、项目文件保护 | 基线完成 |
| S4-W02 / T01–T02 | 版本 0.1.0 记录、证据回流、提交与推送 | 完成 |
| S5 | 阶段5：人工裁决 | 部分完成 |
| S5-W01 / T01 | Git 纳管与推送（`5a053bf` / 标签 `v0.1.0`） | 完成 |
| S5-W01 / T02 | 发布范围、安装包策略与增强功能优先级 | 待裁决 |
| S6 | 阶段6：0.2.0+ 持续演进（效果改进） | 待执行 |
| S6-W01 / T01–T02 | 0.1.0 视觉与交互问题清单、0.2.0 范围与版本口径 | 待执行 |
| S6-W02 / T01–T02 | 界面/交互改进、版本递增与质量门禁 | 待执行 |
| S7 | 阶段7：演进版实机验收与交付 | 待执行 |
| S7-W01 / T01–T02 | 启动健康退出、项目文件保护、用户实窗确认 | 待执行 |

## Phases

### Phase 1: Requirements & Discovery
- [x] Understand user intent（参照 TK-Worker，在根目录新建 `devflow-client-tauri`）
- [x] Identify constraints and requirements（旧 GPUI 客户端废弃、保护未提交工作、只读网页基准）
- [x] Document in findings.md
- **Status:** complete

### Phase 2: Planning & Structure
- [x] Define approach（TK-Worker Tauri2+Vue3 分层 + PWF 三件套 + 唯一权威 WBS + Timeline）
- [x] Create project structure（`devflow-client-tauri/README.md` 章程与 `.planning` 载体）
- **Status:** complete

### Phase 3: Implementation
- [x] `S1` 现行网页契约核对与工具链/目录分层（`0.1.0` 基线）
- [x] `S2` Tauri 2 壳、最小 ACL、本地服务生命周期与契约桥（`0.1.0` 基线）
- [x] `S3` Vue3 核心配置区与状态机（`0.1.0` 基线）
- **Status:** complete

### Phase 4: Testing & Verification
- [x] `S3-W02` 前端质量门禁（ACCEPTANCE.md 记载）
- [x] `S4-W01` dev/build 启动健康退出与项目文件保护（ACCEPTANCE.md 记载）
- [x] Document test results in progress.md
- **Status:** complete

### Phase 5: Delivery
- [x] `S4-W02` 证据回流与验收清单，`0.1.0` 版本记录与推送
- [x] `S5-W01 / T01` Git 纳管与推送（`5a053bf` / `devflow-client-tauri-v0.1.0`）
- [ ] `S5-W01 / T02` 发布范围、安装包策略与增强功能优先级人工裁决
- **Status:** complete

### Phase 6: Continuous Evolution
- [ ] `S6-W01` 梳理 0.1.0 效果缺陷并确定 0.2.0 范围与验收口径
- [ ] `S6-W02` 界面与交互改进，同步版本号与质量门禁
- [ ] `S7-W01` 演进版实机验收与用户实窗确认
- **Status:** pending

## Decisions Made

| Decision | Rationale |
|----------|-----------|
| 废弃 `devflow-config-client`，在根目录新建 `devflow-client-tauri` | 用户 2026-12-24 明确纠正，旧客户端不得作为基础；旧目录与误生成目录已于 2026-12-25 删除。 |
| 以 TK-Worker `apps/desktop` 为架构参照，以现行 `model-page.cjs` 为功能契约 | 复用已验证的 Tauri2+Vue3 生命周期与权限模式，同时避免旧快照漂移。 |
| 发布 `0.1.0` 首个可运行基线并推送双远端，后续按显式版本持续演进 | 用户 2026-12-25 明确当前效果较差但需先推送并记录版本号；`VERSION.md`、工程版本字段与 Git 标签共同记录版本。 |
| 权威文档为本文，Timeline `tree-eba9574575a967a8` 为任务视图 | 满足跨会话 WBS 与单一权威交接要求。 |

## Errors Encountered

| Error | Resolution |
|-------|------------|
| 初版计划误把已废弃 `devflow-config-client` 当作重启目标 | 用户纠正后全部重写为新建 `devflow-client-tauri`，旧 Timeline 树退役并新建 `tree-eba9574575a967a8`。 |
| `memory__memory_search` 简写与全仓 glob 截断 | 改用完整工具键名、目录枚举与定向 grep/read。 |
| 全量测试误判为挂起（实为 33 项工作区用例耗时约 252 秒） | 以完整超时重跑 `npm run validate`：308 项，307 通过、1 跳过、0 失败；无需修改用例。 |

## Notes

- 阶段完成后先在 `progress.md` 记录真实命令、退出码与证据，再勾选清单与更新 Timeline。
- 实窗核对前先确认当前允许的桌面控制方式；用户已明确禁用的插件及其等价替代路径不得使用。
- `devflow-config-client/` 与 `%SystemDrive%/` 已于 2026-12-25 删除；`_doc/使用说明文档/Devflow客户端一键预览.md` 仅保留历史事实，不作为新客户端规范。
