# Devflow 浏览器尺寸自动应用修复 · 权威进度与证据

- 时间：2026-12-30（Asia/Shanghai）
- Timeline：tree=tree-ab5cf6c6a22eebb2
- 目标：Devflow 保存的网页内容区域 CSS 视口尺寸经实际执行链路自动应用并验证；普通新建入口收到尺寸要求时真实生效，不达标明确失败；可通过统一部署流程在独立设备重复生效。

## 1. 源码身份与根因

- `D:\Coding\Axns8888\skill-repo`（github axns8888/skill-repo.git，origin gitee sdtckj/skill-repo.git，分支 main，HEAD 4a7cf23）：Devflow 技能与配置中心源码；工作区原有未提交改动已保留。
- `D:\Coding\Axns6666\dsh-control-pc-win`（gitee axns6666/dsh-control-pc-win.git，github axns8888/dsh-control-pc-win.git，分支 tc-1.0，HEAD a40e1f0，工作区为 0.1.0 重写 + 原生视口修复）：浏览器插件源码；AGENTS.md 规定只在 tc-1.0 改写，base-1.0 与 github 只读。
- 已安装 0.7.3 对应上游发布提交 a1d38b6，与 DSH 0.3.0-rc.5 桥接文件一致；技能通过 `~/.agents/skills` 符号链接映射到 `.dsh/skills`、`.codex/skills`。
- 根因：`viewport.cjs plan` 只附加尺寸计划；`set_value` 的 `new-tab`/`dsh:new-tab` 创建动作未接收目标尺寸；启动参数 `--window-size=1280,900` 是外框参数且受工具栏/系统缩放影响，不能得到精确 CSS 视口。保存设置与校准成功均不等于普通新建入口自动生效。

## 2. 最终实现

- 插件新增 `mcp/browser-viewport.mjs`：`parseViewportRequest` 校验 320–7680 × 240–4320 与模式；`measureViewport` 读取 `innerWidth/innerHeight/outerWidth/outerHeight/devicePixelRatio/visualViewport.scale/Browser.getWindowForTarget`；`applyViewportToTab` 为独立新窗口按外框与工具栏差值最多两次 `Browser.setWindowBounds` 校正并回读；`windowHasOtherTabs` 禁止调整共享窗口；`selectMatchingReuseTab` 仅复用同会话实测一致的窗口；`finalizeViewportAfterNavigation` 复核导航后尺寸。
- `mcp/browser.mjs`：`openTab` 与 `runPage` 的 new-tab 分支接入 `viewport`，凡 `mismatch`/`failed` 返回 `ok:false` 并关闭本次新建标签，不导航业务站；旧调用未提供 `viewport` 时返回 `status:"unspecified"`。
- `mcp/server.mjs`、`mcp/catalog.mjs`：`set_value.inputSchema` 增加 `TARGET_CSS_VIEWPORT_PROP` 并做作用域与范围校验；批处理与重试经同一工具 schema 继承。
- `skills/dsh-browser-execution/viewport.cjs`：`plan()` 动态输出 `native` 调用描述符；新增 `verify` 子命令与 `verifyResult` 校验 `status/requested/created/actual/final/opened.id`；`calibration.cjs` 标记兼容模式与 `applied:false, verified:false`。
- 技能文档：`dsh-browser-execution/SKILL.md`、`axns-devflow-ext-browser-control/SKILL.md`、`axns-devflow/SKILL.md`、`references/quality-gates.md`、`axns-devflow-ext-autopilot/SKILL.md`、`BrowserSettingsView.vue` 明确原生优先、旧插件兼容条件、禁止重复开窗、最终标签交接、保存/应用/验证三态区分。
- 部署组件：`scripts/deploy-viewport.cjs`（build/check/install/swap/rollback）、`scripts/viewport-upstream.patch`、`scripts/viewport-upstream-package.patch`、`scripts/real-viewport-acceptance.cjs`、`scripts/real-calibration-compat.cjs`、`docs/viewport-capability.md`。

## 3. 真实平台验收证据（当前设备）

- 环境：Windows 11 专业版 build 26300，系统显示缩放 1.00；DSH 0.3.0-rc.5；已安装 `dsh-computer-use-win@0.7.3-viewport.1`；动态配置读取 `1920 × 1080`。
- 原始失败复现（用户实测）：普通新开虚拟标签 1636 × 989；校准流程独立子页 1920 × 1080；校准后普通新开仍 1636 × 989。
- 修复后原生入口（证据 `D:\Coding\Axns6666\dsh-control-pc-win\dist\viewport\evidence\summary.json` 与 PNG）：
  - 3× 1920 × 1080：`applied_verified`，实测 CSS 1920 × 1080，外框 1936 × 1175，DPR=1，visualViewportScale=1，browserTab 原图 1920 × 1080，cssScale=1，三个独立原生窗口。
  - 动态改 1440 × 900：`applied_verified`，实测 1440 × 900，原图 1440 × 900，cssScale=1。
  - 不达标 7680 × 4320：`status:"mismatch"`，实测 7680 × 1376（屏幕高度限制），`ok:false`，关闭新建标签。
- 独立子智能体复核（第 3 轮）：`viewport-repro` 在独立上下文重新执行 `real-viewport-acceptance.cjs`，退出码 0；3×1920×1080 与 1440×900 均 `applied_verified` 且 PNG 文件存在，7680×4320 均为预期 `mismatch`，结果可复现。
- 项目隔离与动态配置验收（`project-isolation.json`）：项目 A 1600×900、项目 B 1366×768 各自从 `.devflow/environment.json` 动态读取并实测达标；项目 C `enabled=false` 返回 `status:"unspecified"`，互不干扰。
- 窗口复用与隔离验收（`window-reuse.json`）：`reuse_matching` 同尺寸复用同一原生窗口（`reused:true`，`attempts:0`），不同尺寸创建独立原生窗口且未修改原窗口。
- 兼容校准流程独立验收（`compat-calibration.json`）：普通新开返回 `status:"unspecified"`，点击“新建验收窗口 1920 × 1080”后子页回读“校准通过 · 目标 1920 × 1080 · 实际 {width:1920,height:1080,outerWidth:1936,outerHeight:1154,dpr:1,scale:1}”。
- 单元测试：`test/browser-viewport.mjs` 7/7 通过；`tests/browser-viewport.test.cjs` 8/8 通过（含 `resolve.cjs` 原生描述符与技能契约回归）；`npm run type:check` 通过；`git diff --check` 通过。
- 未通过但与本修复无关：`tests/project-baseline-sync.test.cjs` 2 项失败（基线期望 `magpie_wb`，实际 `other`），属于工作区原有配置差异。

## 4. 状态标注

- 源码已修复：是（两个仓库；`dsh-control-windows` 已完成改名与内容优化，新增 3 个设备级界面参数 `browserViewportEnabled`、`browserViewportDefaultMode`、`browserViewportScaleGuard`，最终测试证据见 `dist/viewport/evidence/dsh-control-windows/summary.json` 与 `dsh-control-windows-installed/summary.json`）。
- 已安装同步：是（技能已通过 skills-local.cjs 同步；当前设备已通过 `swap` 安装 `dsh-control-windows@0.1.0` 发布候选包并复测通过，`autoUpdate=false`；旧 `0.7.3-viewport.1` 仍在 `node_modules` 中作为回退备份）。
- 当前设备已验证：是（`dsh-control-windows@0.1.0` 源码包与已安装副本均通过真实浏览器 MCP stdio 验收；设备级开关 `browserViewportEnabled=false` 经实际 MCP 调用验证拒绝；当前会话 MCP 工具绑定仍需宿主重启后新会话刷新）。
- 其他设备待验证：是（仅有统一部署脚本和版本化产物，未在其他物理设备安装或验收）。
- DSH 宿主行为核实：启用插件约 3 秒后，宿主会把 `dsh-computer-use-win` 从 `profiles/desktop/package.json` 的 `dsh.profile.bundles` 中移除并记为禁用，同时批量影响其他若干包；已核实安装文件完好、在 DSH `bridgeConfig` 完整环境下 MCP 服务可持续运行、`deploy-viewport.cjs check` 为 `ready:true`，排除插件启动崩溃与版本不匹配。该行为需要宿主重启或用户在 DSH 设置中启用后开新会话。
- `dsh-control-windows` 提交状态：本次视口能力与 3 个设备级界面参数已并入 `D:\Coding\Axns6666\dsh-control-pc-win` 的 HEAD（当前 `2b9716d`，工作区仅保留用户并行的 `scripts/publish-npm.ps1` 改动）。
- 端到端交接与校验修正（第 6 轮）：新增 `scripts/real-devflow-handoff.cjs`，完整串联 `viewport.cjs plan.native.toolCandidates` → 已安装 `dsh-control-windows` 的 `dsh_control_windows_set_value` → `viewport.cjs verify`，生成 `dist/viewport/evidence/devflow-handoff.json` 并通过；发现并修复 `verifyResult` 误把窗口调整前的 `created` 尺寸当作失败条件的缺陷，9/9 测试通过，技能已重新同步。
- 改名工具对接修正（第 5 轮）：`viewport.cjs` 的 `plan.native` 默认使用 `mcp__dshcw__dsh_control_windows_set_value`，并提供 `toolCandidates`（含旧版 `mcp__wincu__...` 与改写版 `mcp__dshcp__...`）与 `--tool` 覆盖；两份技能文档同步更新，已通过 `skills-local.cjs lock/sync/verify` 与 8/8 测试。
- 发布包复核（第 4 轮）：`npm run check:pack` 通过（169 文件、3,749,192 字节），`dsh-control-windows-0.1.0.tgz` 包含 `mcp/browser-viewport.mjs` 与 3 项新设置涉及的 4 个文件。
- 回归套件（第 4 轮）：`settings-schema`、`catalog-contract`、`ui-copy`、`schema-compatibility`、`browser-viewport` 全部 PASS；`client-settings-contract` 因该仓库本地 `node_modules/electron` 缺少二进制失败，`v7-tierA-settings-cli-web` 因宿主沙盒组继承 ACL 触发 `STORAGE_ACL_DENIED` 失败，均与本次参数改动无关。
- 全量复核（第 7 轮）：`npm run validate` 共 394 项，389 通过；4 项失败仍为 `tests/project-baseline-sync.test.cjs` 的原有基线差异，与本次改动无关。
- 其他设备探测：当前局域网仅发现本机 DSH 中继（192.168.3.103）及 192.168.3.250，第 7 轮局域网出现 192.168.3.48 的 60010 端口监听，但 HTTP 健康探测超时，未确认是 DSH 设备且未获安装授权；未推送或安装到其他设备。
- 尚存限制：不声称 Firefox BiDi、用户扩展通道、非 Windows 平台、改写分支 `dsh-control-pc-win@0.1.1` 兼容；用户浏览器共享窗口不会被动调整；现有已打开标签不会自动改尺寸；未做主/子智能体真实派发与重启后新会话复测（需用户授权重启宿主）。

## 6. 阶段五：浏览器视窗设置彻底剪枝（2026-12-30 晚）

用户安装 dsh-control-windows@0.1.3 并启用默认打开尺寸（cordis.patch.yml：browserViewportDefaultEnabled:true，1920×1080）后，确认插件为唯一视窗尺寸来源，选择「彻底剪枝」。刷新插件进程后会话内 MCP 实测：无 viewport 参数新开即 applied_verified 1920×1080。

- 客户端剪枝：删除 BrowserSettingsView.vue 与 browser_service.rs；移除 /browser-settings 路由与导航、/api/browser-settings 接口、viewport.cjs bind/serve 调用、部署/保存方案中的浏览器附带选项与 verify-project.cjs 脚本检查；npm run type:check、npm test 178/178、cargo check/test 22 通过 1 忽略、git diff --check 通过。
- 技能剪枝：viewport.cjs 缩减为只读 verify；删除 calibration.cjs；resolve.cjs 不再注入项目 viewport；portable-environment.cjs 忽略并剥离旧 browser 字段（兼容历史项目数据）；技能文档统一改为「插件默认尺寸为单一来源，Devflow 只核验实测与 cssScale」。
- 复核：skills-local.cjs lock/sync/verify 通过；npm run validate 388 项 383 通过，仅余 4 项原有 project-baseline-sync 基线差异失败；会话 MCP 无 viewport 参数新开 1920×1080 后经 viewport.cjs verify 得到 verified:true。
- 行为边界：不再支持 Devflow 客户端内多预设、多尺寸验收矩阵与校准入口；若需临时尺寸，由调用方在 MCP 调用中显式传 viewport 覆盖插件默认，Devflow 不维护该配置。
