# worktree 扩展在平台调用链中的边界

- 技能：axns-devflow-ext-worktree（主要责任）；关联 axns-devflow-ext-autopilot、axns-devflow。
- 日期 / 来源：2026-11-25（Asia/Shanghai）；用户要求评估 dsh、multica、orca、cli 的调用关系。本记录只覆盖与 worktree 相关的部分。
- 加载路径 / 版本：本仓库源码 `skills/axns-devflow-ext-worktree`，`SKILL.md` 版本 `1.0.0-rc.4`；未核对已安装副本。
- 移交标识：axns-devflow-ext-worktree/261125-调用链中的worktree边界.md
- 关联记录：[执行平台适配器与调用边界](../axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md)、[执行平台调用关系与优先级口径](../axns-devflow/261125-执行平台调用关系与优先级口径.md)。
- 状态：待用户评审。本轮仅静态核对源码，未运行测试或真实平台。

## 事实与需求

用户要求厘清 dsh、multica、orca、cli 之间的调用关系。核对后发现 worktree 扩展本身处于调用链的**被调用端**，且其与平台的关系存在一处容易被误读的地方。

### 调用事实

- 依赖方向单向：`autopilot/scripts/lib/runtime.cjs` 依赖本扩展，本扩展不依赖 autopilot，也不依赖 devflow 脚本。`worktree.cjs` 仅用 Node 标准库、Git 与自带的 `scripts/lib/acceptance.cjs`。
- 两条被调用路径：
  - `preflight`：以 `spawnSync(node, [worktree.cjs, 'check', '--project', taskRoot, '--id', taskId])` 调用，失败即阻止派发。
  - `finalize`：在共享锁内 `require('../../../axns-devflow-ext-worktree/scripts/worktree.cjs')`，调用 `context()` 与 `finish()`。`worktree.cjs:649` 导出的正是 `{ context, finish }`，与调用点一致。
- 门槛条件：`runtime.cjs` 的 `preflight` 与 `finalize` 只有在 `ctx.settings.worktree` 为 true（即 `AGENTS.md` 的 `extensions` 含 `worktree`）时才触碰本扩展；`lib/core.cjs:401` 在未启用 worktree 时直接返回 `finish_requires_worktree`。该懒加载结构正确，本批不改。
- 平台无关性：worktree 不感知 dsh／orca／multica，只负责分支、目录、scope、共享修改权与结案。平台由 autopilot 的桥负责。这一点在 `SKILL.md` 与 `references/protocol.md` 已有表述，无需新增。

### 需要落字的一处

`SKILL.md` 与 `references/protocol.md` 说明了 worktree 与平台的协作（"平台和 IDE 打开已登记的同一任务目录，不为同一任务再创建嵌套 worktree"），但没有说明**平台侧自带的 worktree 能力**与本扩展的关系。已识别的三类冲突来源：

1. Orca 自身的 worktree 概念（`orca worktree` 命令族）。
2. DSH 原生 worktree 插件（`@deepseek-ai/dsh-experimental-worktree` 与配套工具插件），由扩展 `references/dsh-native.md` 的 `team.worktree` 字段控制。
3. 本扩展的 `.worktrees/<task-id>` + `task/<task-id>` 登记。

三者在同一任务上叠加会产生第二个工作区或第二个分支，破坏 scope 与持权的唯一性。当前文档分散在三处，读者需要自己拼出"谁优先"。

## 预期与边界

本批目标：在 `references/protocol.md` 的"启用及共享位置"一节后补一段"与平台自带 worktree 的优先级"，明确 devflow 任务登记后以本扩展的 `.worktrees/<task-id>` 为唯一执行现场，平台侧 worktree 能力不得再为同一任务另建；未启用本扩展时沿用平台原生工作区，不添加本扩展登记。

范围仅限本扩展文档表述。不修改 `worktree.cjs` 的登记、scope、finish 逻辑；不改动 autopilot 的桥；不要求 Orca 或 DSH 修改其原生能力。

明确保留：`team.worktree`（DSH 原生）与本扩展的 `.worktrees/` 是两套机制，二者可在不同任务上分别使用，但不得对同一 task-id 同时启用。

## 候选改进与验收场景

验收场景：

- 输入：`AGENTS.md` 声明 `extensions: [autopilot, worktree]`，任务已 `register` 并生成 `.worktrees/<task-id>`。期望：文档明确平台应打开该目录，不再经 `orca worktree` 或 DSH `create_worktree` 为同一 task-id 新建工作区。
- 输入：未声明 `worktree` 扩展。期望：沿用平台原生工作区，`worktree.cjs` 不被调用，`finish` 返回 `finish_requires_worktree`（现状保持）。
- 输入：同一任务既配置了 `team.worktree=true` 又登记了 devflow worktree。期望：文档明确这是冲突配置，须先停用一种；不新增脚本拦截，仅要求按现场核实。
- 反例：已有 Orca worktree 被直接当作 devflow 任务目录。期望：仍按既有要求"先按扩展登记要求整理路径与分支"，不能仅凭平台工作区存在就视为已持权。

## 用户评审决定

待评审。本项为纯文档补齐，建议与 [扩展侧记录](../axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md) 的第 C 项（双派发语义边界）一并实施，因为二者都指向"同一任务只能有一个执行现场／一个写入者"。

## 实施及复验（批准后填写）

改动位置与 diff；文档引用链接核对；`node --test tests/worktree.test.cjs` 是否需重跑（纯文档改动时说明未重跑的理由）。改动后须同步 `SKILL.md` 的 `metadata.version`、`README.md` 与 `skills.lock.json`。本轮未开始实施。