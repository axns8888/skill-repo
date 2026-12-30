# skill-repo

本仓库提供多机 DSH runtime 配置、宝塔面板运维、项目开发流程、浏览器视觉验收、设计图转 Vue 3 与中国软件著作权材料准备的 Agent Skills。开发流程由不绑定语言与框架的 axns-devflow 统一提供，技术约定保存在各项目中；软著技能包含操作手册、源码文档、登记信息及聚合编排，以当前项目已实现功能为依据生成材料。

## 技能列表

| Skill | 当前版本 | 适用场景 | 产出 |
| --- | --- | --- | --- |
| [axns-skill-evolution](skills/axns-skill-evolution/README.md) | `1.0.0-rc.2` | 收集任意技能的实际问题、用户评审与改进移交 | `_doc/skill进化树/<技能名称>/YYMMDD-标题.md`，Gitee 源码接续、批准范围及分层验证证据；可独立使用 |
| [axns-config-dsh-multica-runtime](skills/axns-config-dsh-multica-runtime/README.md) | `0.1.0` | 多台 Windows 电脑配置、检查、安装、验证或回退 Multica 原生 DSH runtime | 固定来源的可审查构建包、本机备份与逐机验收；不代替凭据配置或 Agent 绑定 |
| [axns-ops-bt](skills/axns-ops-bt/README.md) | `1.0.0-rc.1` | 宝塔面板运维、网站部署与接口兼容性修复 | 只读 API 诊断、三级执行流程及脱敏修复记录 |
| [axns-devflow](skills/axns-devflow/README.md) | `1.0.0-rc.18` | 不限语言、框架和应用形态的项目开发、修复与任务交接 | 通用开发工作流、目录初始化脚本、阶段提示词、项目与任务模板 |
| [axns-devflow-migrate](skills/axns-devflow-migrate/SKILL.md) | 迁移工具 | 已在使用 Devflow 的项目升级到当前工作流基线 | 安全迁移步骤、旧协作预设处理、验证和回滚 |
| [axns-devflow-ext-worktree](skills/axns-devflow-ext-worktree/README.md) | `1.0.0-rc.4` | 项目显式启用后的多任务窗口隔离与协调 | worktree 生命周期、共享登记、修改权校验、项目模型表维护及独立快照 |
| [axns-devflow-ext-autopilot](skills/axns-devflow-ext-autopilot/README.md) | `1.0.0-rc.29` | 项目显式启用后的任务巡检与调度建议 | 只读判定、配置中心、可选执行层、互斥领取与证据回调、跨会话执行清单与进度恢复 |
| [axns-devflow-ext-browser-control](skills/axns-devflow-ext-browser-control/README.md) | `1.0.0-rc.2` | DSH Wincu 浏览器控制、视觉验收、目标站对照与本机回归 | 登录交接、只读对照、独立样例及可追溯验收证据 |
| [dsh-browser-execution](skills/dsh-browser-execution/README.md) | `1.0.0-rc.10` | 按浏览器场景选择 DSH 执行方式 | 从 `browser_operation` 场景读取当前会话、子智能体模型或固定工作流，不另存项目模式 |
| [axns-ui-img2vue](skills/axns-ui-img2vue/README.md) | `1.0.0-rc.1` | 单图、批量设计图转 Vue 3，或按图修改已有页面 | 页面与组件、多状态整合、素材复用及验证结果；由当前会话模型直接完成 |
| [axns-copyright-gen](skills/axns-copyright-gen/README.md) | `1.0.0-rc.1` | 初始化配置、编排整套材料 | 三类独立配置、源码 Word、Agent 待办 |
| [axns-copyright-gen-doc](skills/axns-copyright-gen-doc/README.md) | `1.0.0-rc.1` | 用户操作手册、截图与 Word 嵌图 | Markdown / Word 手册及截图 |
| [axns-copyright-gen-code](skills/axns-copyright-gen-code/README.md) | `1.0.0-rc.1` | 源码程序鉴别材料 | 按配置抽取源码的 Word 文档 |
| [axns-copyright-gen-intro](skills/axns-copyright-gen-intro/README.md) | `1.0.0-rc.1` | 登记表基本信息 | 可分段复制的 Markdown 字段 |

## 版本管理

各技能按自身版本线独立维护。每个技能以 `SKILL.md` 的 `metadata.version` 为版本来源，自己的 README 展示当前版本并按时间倒序保存版本记录。升级时同步更新本页列表、对应技能的版本字段及 README，记录改动、验证结果和必要的迁移说明。

预发布使用 `目标版本-rc.序号`；正式版本遵循 MAJOR.MINOR.PATCH。详细升级规则、记录要求和本地验证步骤见 [技能版本管理](docs/versioning.md)。技能版本、仓库发布 tag 与内容校验快照分别记录，版本号本身不表示已发布或已安装。

## 安装

本仓库同时维护两个远端，内容以同一套已验证提交为基础：

| 来源 | 地址 | 定位 | 安装入口 |
| --- | --- | --- | --- |
| Gitee（源码与 PR 入口） | `https://gitee.com/sdtckj/skill-repo.git` | 日常开发、评审、PR 接续 | `npx skills add https://gitee.com/sdtckj/skill-repo.git` |
| GitHub（发布与分发入口） | `https://github.com/axns8888/skill-repo.git` | 既有发布工作流、GitHub 生态分发 | `npx skills add axns8888/skill-repo` 或 `npx skills add https://github.com/axns8888/skill-repo.git` |

两种来源都可用，安装器会把实际来源写入 `skills-lock.json`；`npx skills update` 按该来源更新，不会自动跨源切换。要更换来源，用目标来源重新执行 `npx skills add`。详见 [本地开发与跨机一致性](docs/local-development.md)。

### 通用安装器（npx skills）

无需先克隆仓库，按你要使用的仓库复制下面对应一组命令即可。

从 Gitee 安装（源码与 PR 入口）：

```bash
# 安装全部技能
npx skills add https://gitee.com/sdtckj/skill-repo.git
# 只安装指定技能
npx skills add https://gitee.com/sdtckj/skill-repo.git --skill axns-copyright-gen-code
# 预览仓库中的可用技能
npx skills add https://gitee.com/sdtckj/skill-repo.git --list
```

从 GitHub 安装（发布与分发入口，`axns8888/skill-repo` 简写默认解析到 GitHub）：

```bash
# 安装全部技能
npx skills add axns8888/skill-repo
# 只安装指定技能
npx skills add axns8888/skill-repo --skill axns-copyright-gen-code
# 预览仓库中的可用技能
npx skills add axns8888/skill-repo --list
```

交互式安装时选择技能和目标 Agent。需要 worktree 隔离时同时选择 axns-devflow 与 axns-devflow-ext-worktree，并按扩展说明在项目中启用；默认单任务。需要调度建议时可再选择 axns-devflow-ext-autopilot，按其说明显式启用；自动执行需开启执行配置并按说明接入平台会话。使用整套软著聚合流程时，请同时选择全部 4 个 axns-copyright 技能。单独使用操作手册、源码或登记信息时，只安装对应技能即可。

### 开发机同步脚本（本仓库）

需要本仓库的内容指纹、备份和一致性检查时，从 Gitee 或 GitHub 克隆均可（开发机优先 Gitee），并按 `.nvmrc` 准备最新长期支持版 Node：

```bash
git clone https://gitee.com/sdtckj/skill-repo.git   # 或 https://github.com/axns8888/skill-repo.git
cd skill-repo
npm run skills:sync
npm run skills:check
```

默认同步并检查锁文件中的全部本仓库技能；只有显式追加 `-- --profile devflow` 时，才仅处理 devflow、worktree、autopilot 三项。修改源码后先 `npm run skills:lock` 和 `npm run validate`，再同步。其他电脑按文档检出固定 tag 或提交。

资源路径均相对于实际加载的 skill 目录。聚合 CLI 默认在本 skill 的相邻目录寻找子技能；安装位置分散时，传入 `--skills-dir "<包含子技能目录的父目录>"`。

开发流程的本地路径调用与初始化方式见 [使用说明](skills/axns-devflow/README.md)。新增技能通过远程命令安装前，需先合入 Gitee 源码仓库并同步到 GitHub；本地验证可从克隆目录用 `npx skills add .`，但这种方式会把本地路径写入安装锁，跨机安装与后续更新请改用上面的显式来源。

## 更新

本仓库支持两种更新方式，按安装方式选择。两种机制不要交替管理同一份技能目录：若 `npx skills` 覆盖了同步脚本安装的技能，`npm run skills:check` 会报告差异。

### 方式一：按安装来源更新（npx skills）

对 `npx skills add` 安装的副本，按锁文件记录的来源更新，也可用 `--source` 显式限定 Gitee 或 GitHub 来源：

```bash
# Gitee 来源
npx skills update -y --source https://gitee.com/sdtckj/skill-repo.git

# GitHub 来源（锁中来源为简写时用 axns8888/skill-repo）
npx skills update -y --source axns8888/skill-repo
```

`--source` 必须与安装时写入 `skills-lock.json` 的来源字符串一致；不确定时直接运行 `npx skills update -y` 按锁内来源更新。要从 GitHub 切换到 Gitee：

```bash
npx skills add https://gitee.com/sdtckj/skill-repo.git --skill axns-devflow -y
npx skills update -y --source https://gitee.com/sdtckj/skill-repo.git
```

要从 Gitee 切换到 GitHub：

```bash
npx skills add axns8888/skill-repo --skill axns-devflow -y
npx skills update -y --source axns8888/skill-repo
```

### 方式二：检出同步更新（git + 仓库脚本）

对使用本仓库同步脚本的开发机，先运行 `git fetch --tags`，再 `git checkout --detach` 到选定的已验证 tag 或完整提交 SHA（不要用浮动 main），然后同步，带内容指纹、备份与一致性检查：

```bash
npm run skills:sync
npm run skills:check
```

两个来源的已验证提交一致时，任选其一克隆即可执行此流程。

### 已有项目跟进更新

在已加载新版技能的目标项目会话里说「把这个项目同步到最新 Devflow 能力基线」。Agent 按[增量升级流程](skills/axns-devflow/prompts/project-upgrade.md)执行预览、自动补缺和回读。已有模型、方案、场景选择和自动执行开关保持原样；已有值的差异仍可在配置中心按需采纳。

用 Devflow 初始化新项目时，默认复制[常用模型模板](skills/axns-devflow/assets/model-routing.personal.json)，可在各项目单独定制。模板沿用本仓库已验证的浏览器场景和模型路由，不包含凭据；使用前检查本机渠道权限。需要通用模板时可显式使用 `--models-from` 指向通用模型表。

## 名称迁移

| 原技能名称 | 当前名称 |
| --- | --- |
| ui-to-vue | axns-ui-img2vue |
| basic_dev_flow | axns-devflow |
| ops-bt-agent | axns-ops-bt |
| ruanzhu-gen | axns-copyright-gen |
| ruanzhu-gen-doc | axns-copyright-gen-doc |
| ruanzhu-gen-code | axns-copyright-gen-code |
| ruanzhu-gen-intro | axns-copyright-gen-intro |

原 python-vue3-tauri-guide 独立技能已移除，通用流程统一使用 axns-devflow；技术约定整理为上述可选项目模板。

已安装旧名称的成员需安装新名称，确认可用后移除旧技能，并将现有项目提示词中的技能调用改为新名称。安装技能、更新项目提示词和合并项目规范分别处理，已有项目文档不会被自动改写。远程安装前需先将本次变更发布到仓库。

技能改名保留已有 `*-ruanzhu-*-config.md` 配置文件格式、旧 `ruanzhu-gen.md` 配置兼容读取，以及宝塔私有记录目录 `.ops-bt-agent/`。

## 环境与依赖

宝塔技能的内置只读诊断脚本需要 Node.js 22+，SSH 操作按目标环境准备，详见其使用说明。以下依赖用于软著材料生成与截图；开发流程指令为 Markdown，初始化、worktree 协调及 autopilot 判定脚本仅使用 Node.js 内置模块，worktree 模式及 Git 项目身份校验另需 Git；项目运行依赖按目标项目确定。

- 运行脚本需要 Node.js 24 或更高版本；允许使用更新的长期支持版或当前版本。
- 源程序量统计与配置初始化仅使用 Node.js 内置模块。
- Word 导出需要 `docx`；自动截图还需要 `playwright` 及可启动的浏览器。
- 操作手册撰写需要 Agent 读取项目代码；真实页面截图需要已启动、可访问的业务环境和登录信息。

在目标项目准备导出工具目录并安装依赖：

```bash
mkdir -p _doc/软著申请/.docx-tools
cd _doc/软著申请/.docx-tools
npm install docx playwright
npx playwright install chromium
```

PowerShell 可将 `mkdir -p` 替换为 `New-Item -ItemType Directory -Force "_doc/软著申请/.docx-tools"`。若本机 Chrome/Edge 可用，可直接使用；截图脚本依次尝试 Chrome、Edge、Playwright Chromium。

操作手册模板的复制与执行方式见 [模板说明](skills/axns-copyright-gen-doc/templates/README.md)。

## 使用

任意技术栈项目可使用通用开发工作流：

```text
使用 $axns-devflow，阅读当前项目规范和相关源码，明确成功标准，制定必要计划，并完成已授权的开发、自检与交接。
需求：〈填写本次需求和预期效果〉
```

阶段指令见 [通用开发提示词集](skills/axns-devflow/references/prompt-kit.md)。新项目统一建立 `_doc`、`_plan` 最低流程骨架，可用技能自带初始化脚本快速创建；任务记录按规模裁剪，语言、框架、工具和业务源码目录沿用目标项目。快速上手见 [通用流程使用说明](skills/axns-devflow/README.md)。

项目技术栈、架构、界面、接口与发布策略写入各项目的 `_plan/prompts/project.md` 和 `_plan/guides/`；项目自有的技能使用、工具配合及补充约束可维护在 `_plan/project/`，开发时按任务读取。已采用 Python + Vue 3 + Tauri 的项目可选用 [项目规范模板](templates/python-vue3-tauri/README.md)，裁剪后合并到项目；模板不注册为独立技能，安装技能不会自动复制它。

以下为软著技能用法。

直接向 Agent 提出任务，例如：

```text
使用 axns-copyright-gen 为本仓库准备软著材料。
项目名称：示例管理系统
源码范围：apps/server 占 40%，apps/web/src 占 60%
先初始化配置，再生成登记信息、源码文档和操作手册。
```

也可从命令行初始化配置。将 `<SKILL_DIR>` 换成实际加载的 `axns-copyright-gen` 目录：

```bash
node "<SKILL_DIR>/scripts/cli.js" init --root "<目标项目根目录>" --project-name "示例管理系统" --preset custom --paths "apps/server:40,apps/web/src:60"
```

默认在目标项目的 `_doc/软著申请/` 中创建三个独立的 `*-ruanzhu-*-config.md`。已有配置会保留，只有显式传入 `--force` 才覆盖。

执行源码导出并列出其余 Agent 任务：

```bash
node "<SKILL_DIR>/scripts/cli.js" generator --root "<目标项目根目录>" --project-name "示例管理系统"
```

CLI 的 `generator` 执行源码 Word 导出；登记信息正文、操作手册正文、截图配置和业务页面截图由 Agent 按子技能完成。看到待办清单表示这些步骤仍需执行。

可用 `--only code|doc|intro` 选择子任务，或用 `--skip-code-run` 校验配置并查看待办。完整参数见 [CLI 参考](skills/axns-copyright-gen/references/cli.md)。

源程序量采用物理行口径：包含空白行和注释行，空文件计 0 行，末尾换行不额外计行；源码 Word 的“有效行数”另由源码导出脚本统计。

## 本地验证

```bash
node --test tests/axns-copyright.test.cjs tests/axns-ops-bt.test.cjs tests/workflow-init.test.cjs tests/worktree.test.cjs tests/autopilot.test.cjs tests/autopilot-runner.test.cjs
npx skills add https://gitee.com/sdtckj/skill-repo.git --list
npx skills add https://github.com/axns8888/skill-repo.git --list
```

第一条运行软著行为测试、本地模拟面板测试，以及开发流程目录初始化、重复执行保留已有文件和可移植性测试，以及隔离 Git 仓库中的 worktree 登记、范围/持权冲突、依赖、验收清理及 autopilot 阶段、去重建议、验收身份、执行互斥、回调与恢复测试；后两条检查 Gitee 与 GitHub 两个远端的实际技能发现是否一致。完整 Word 导出和真实页面截图还需相应运行依赖与环境。

## 许可证

[MIT](LICENSE)
