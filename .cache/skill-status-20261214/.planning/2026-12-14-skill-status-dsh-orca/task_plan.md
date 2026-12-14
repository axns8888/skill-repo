# 技能状态与 DSH–Orca 通讯核查

## 目标
只读核查技能仓库与安装副本的最新状态、项目现行方案是否满足技能需求、以及 DSH ↔ Orca 是否有现存可验证通讯通道。任何安装、配置、凭据、daemon 或自动执行变更都不在本任务范围内。

## 检查项
- [x] 阅读项目 AGENTS.md 及 devflow / autopilot / worktree / Orca CLI / DSH runtime 技能要求。
- [x] 对照远端 origin/main、本机技能源、锁文件和 Codex/DSH 安装副本。
- [x] 只读检查 autopilot/worktree 项目配置、Orca runtime 与工作区、DSH/Multica 入口。
- [x] 收敛 DSH 与 Orca 可测试边界及用户需要重新同步/设置的项目。
- [x] 指定范围运行轻量验证，记录限制；仅提交本计划目录三个文件。

## 完成标准
事实结论区分已生效、已配置、源码支持、真实通讯、未验证和阻塞；不把运行时在线或单元测试当作跨平台通讯成功证据。仅对本目录的 task_plan.md、findings.md、progress.md 进行显式暂存和提交。
