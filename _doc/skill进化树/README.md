# 技能进化树索引

本目录按技能名称分组保存技能进化记录。每条记录以 `<技能名称>/YYMMDD-标题.md` 命名，移交标识为 `<技能名称>/<文件名>`。记录状态默认为"待用户评审"，只有用户明确批准的范围才实施。

| 技能 | 目录 | 记录数 |
| --- | --- | --- |
| axns-devflow | [axns-devflow/](axns-devflow/) | 8 |
| axns-devflow-ext-autopilot | [axns-devflow-ext-autopilot/](axns-devflow-ext-autopilot/) | 2 |
| axns-devflow-ext-worktree | [axns-devflow-ext-worktree/](axns-devflow-ext-worktree/) | 1 |
| orca-cli | [orca-cli/](orca-cli/) | 1 |

Multica 与 DSH 一样属于可选工具；当前仓库没有对应技能目录及随附自动派发桥，不单列技能目录。工具定位已明确，接入能力仍须核实。

## 2026-11-25 执行平台调用关系专项

用户要求整理 devflow 基线技能并评估 dsh、multica、orca、cli 之间的调用关系。本轮产出按责任技能分组如下，四份记录互相引用，实施时应作为一个批次评审，但可分批批准。

| 记录 | 责任范围 |
| --- | --- |
| [axns-devflow/261125-执行平台调用关系与优先级口径.md](axns-devflow/261125-执行平台调用关系与优先级口径.md) | 宿主侧三处优先级口径冲突；`cli` 指代收敛；平台能力四态核实规则维持 |
| [axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md](axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md) | 控制器命名与实际能力错配；`--dsh-bin` shim 校验；双派发语义；multica 未实现声明；跨技能 require 提示；仓库文档一致性 |
| [axns-devflow-ext-worktree/261125-调用链中的worktree边界.md](axns-devflow-ext-worktree/261125-调用链中的worktree边界.md) | devflow worktree 与平台自带 worktree（Orca / DSH 原生）的优先级 |
| [orca-cli/261125-与devflow派发链的边界.md](orca-cli/261125-与devflow派发链的边界.md) | devflow 派发链与 Orca 原生技能两套语义的边界；不建议改平台内置技能 |

### 本轮核对结论摘要

- 四者不在同一层：DSH、Multica、Orca 属于可选工具；CLI 指 Bash、PowerShell 等终端执行方式。`orca-cli` 是 Orca 的专用命令操作技能；Multica 工具定位不代表自动桥已实现。
- 本仓库 `skills/` 下没有名为 `cli` 的技能。
- 扩展 `axns-devflow-ext-autopilot` 是调用枢纽；它单向依赖 `axns-devflow-ext-worktree` 的 `worktree.cjs` 与 `axns-devflow` 的模型库，反向无依赖。
- 平台间无直接 API 耦合，通过 `_plan/autopilot/<task-id>/{dsh,orca}/<dispatch>.json` 落盘互斥，跨平台重复启动已被双向拒绝。

### 本轮验证范围

仅静态核对源码与文档（含 `git` 工作区当前状态）；未运行 `node --test`、`npm run validate`、`skills-local verify`，未启动真实 Orca／DSH 会话，未修改任何技能源码，未同步安装副本。上述记录中的"验收场景"是待执行项，不是已通过证据。

## 维护约定

- 一个文件围绕一个可评审问题或紧密相关的一批需求；跨技能时选主要责任技能，其余以路径链接引用，不复制权威记录。
- 复用同问题已有记录，不覆盖既有内容；同日不同问题使用可区分标题。
- 实施前读取目标技能源码与 [技能版本管理](../../docs/versioning.md)，改动后同步 `SKILL.md` 的 `metadata.version`、对应 README 版本记录与 `skills.lock.json`。
- 状态只能因实际复验证据从"已实施待复验"改为"已复验"；模拟桥通过不等于真实平台验收通过。
## 2026-11-25 用户补充与实施范围

用户明确：cli 是 Bash、PowerShell 等终端执行方式；Multica 是与 DSH 类似的可选工具；控制器名称去掉 DSH 前缀。该补充取代本记录中 CLI 指代待确认、Multica 仅作为占位，以及建议保留平台冠名入口的旧判断。工具定位与自动适配器是否已实现须分开描述。

本批源码与模板使用通用 `controller.cjs`，保留 `orca-controller.cjs` 兼容别名和 `dsh-controller.cjs` 的直接 DSH 校验；按项目配置选择随附桥，不新增 Multica 自动桥、不修改平台内置技能。宿主文档统一终端/工具/执行者和路径判定，补充单一派发链边界。Orca 原生直接派发不携带 devflow 运行账务，随附 orca-bridge 已有 dispatch 幂等及落盘机制。

实现与验证以 [本批实施评审](../评审/261125-Orca自动执行闭环优化方案.md) 为准；原候选中的 shim 校验、跨技能依赖错误提示尚未实施，不能将本记录全部标为完成。真实平台与安装副本同步仍未执行。

## 2026-12-14 实际使用补充

用户补充：需要同时观察 DSH 子代理详细会话内容和指定模型时，实际路径仍需要 Orca + DSH 协作。DSH → Orca 使用独立插件，Orca → DSH 可复用 `dsh-multica-cli`；插件入口、版本和真实回执待平台核验。详见 [执行平台适配器与调用边界](axns-devflow-ext-autopilot/261125-执行平台适配器与调用边界.md) 的 2026-12-14 补充。本条只更新需求记录，不代表双向插件已完成真实验收。

## 2026-12-14 执行清单与窗口评估

本次补充还要求维护详细执行清单、清单项进度和分轮窗口。现有短工单与窗口接力可作为实现基础，但完整清单状态、依赖、证据汇总和真实上下文收益仍需单独设计与验收，详见上述需求记录的 2026-12-14 补充。