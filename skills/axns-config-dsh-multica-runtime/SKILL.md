---
name: axns-config-dsh-multica-runtime
description: >-
  在新电脑检查、准备、安装、验证或回退 Multica 原生 DSH runtime；用于多台 Windows 电脑逐机接入同一 Multica workspace。安装与回退必须由用户明确选择，不能代替 Agent 绑定或 daemon 生命周期管理。
metadata:
  version: "0.2.1"
---

# Multica 原生 DSH Runtime 多机配置

使用随附 `scripts/runtime.ps1`，以它而不是当前目录作为资源定位基准。默认 `Check` 只读；构建、profile 安装和回退必须显式指定 `-Action`。先读 [操作、安全及验收边界](references/operations.md)。

```powershell
pwsh -NoProfile -File "<skill目录>/scripts/runtime.ps1" -Action Check
pwsh -NoProfile -File "<skill目录>/scripts/runtime.ps1" -Action Prepare -Workspace "<本机工作目录>"
pwsh -NoProfile -File "<skill目录>/scripts/runtime.ps1" -Action Build -Workspace "<本机工作目录>"
# 仅用户决定修改 profile 后：
pwsh -NoProfile -File "<skill目录>/scripts/runtime.ps1" -Action Install -Workspace "<本机工作目录>" -DshHome "<本机 DSH_HOME>"
```

工作目录每台电脑分别决定；默认放在用户 LocalAppData 下的技能专用子目录。不会复制源码工作区、DSH_HOME、Multica 身份、daemon_id、session 或凭据。私有源码访问失败时停止并提示用户配置 Git 权限，不改用 tag、Release、latest 或未经校验脚本。只支持 Windows 且需 PowerShell 7.4+；其他系统尚未验证。检查输出不得包含秘密值。

安装成功不表示 daemon 已发现 runtime、Agent 已绑定、负载均衡/故障切换已配置，亦不表示真实推理通过。Agent 创建/绑定与 daemon 启停保持人工预览及操作。

## DSH 插件 profile 边界

DSH Desktop 的 `desktop` profile 由 Electron 官方插件管理器独占；Multica 原生 runtime 通常由独立的 `multica` profile 启动。两者安装状态互不继承：在 Desktop 安装 `dsh-multica-cli` 不代表 `multica` profile 已加载它，反之亦然。runtime 的 `@multica-ai/dsh-runtime` 与 Desktop 的 `@axns8888/dsh-multica-cli` 是不同职责、不同生命周期的包。不要为“补齐反向工具”就把 Desktop 插件盲目安装到 runtime profile；在 DSH 0.2.2-rc.5 的现场实验中，此操作导致 `dsh --profile multica` 返回 `STARTUP_FAILED`。只通过对应的官方 profile 管理入口安装，确认目标 profile、包版本和加载工具后再验收。

profile 插件升级后，当前运行实例仍使用启动时加载的 bundle；按该 profile 的安全生命周期重启/重新打开应用后，再验证工具注册。不得重启承载其他活动任务的 daemon，也不得把重启机器作为配置加载的通用修复。

DSH→Multica 插件验收要实际调用 `multica_agents`、`multica_delegate`、`multica_status`、`multica_receipt`。使用同一 `request_id` 和同一 Desktop session 回收结果；查询本地请求状态时优先传 `request_id`，仅传 `issue_id` 时插件可能无法关联本地请求 journal。独立 Desktop session 没有 Multica 托管任务环境时 `source_task_id=null` 是允许的；核对 `source_session_id`、issue/run、回执作者与内容即可。区分 run completed、issue in_review、receipt progress/terminal=false 和人工审核完成，不能将其中一种状态冒充另一种。

## 当前有效模型持续同步

显式请求当前模型同步、目录漂移诊断或停用/回退时，先读 [当前模型同步与生命周期](references/model-sync.md)，再使用 `scripts/model-sync.ps1` 或主入口 `Sync*` 动作。旧 manifest 固定版本不自动获得维护补丁；先检测控制入口是否可用，不强行改 pin。仅同步所选当前有效来源的原 ID，不从历史 profile/备份合并，不推断 namespace 映射。
