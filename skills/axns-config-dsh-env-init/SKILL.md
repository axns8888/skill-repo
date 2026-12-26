---
name: axns-config-dsh-env-init
description: >-
  按 DevFlow 配置中心「DSH 参数设置」表中的期望值一键检测并初始化本机 DSH 开发环境；用于用户提到 DSH 环境初始化、一键初始化 DSH、检查 DSH 参数是否生效、按参数表同步 DSH 配置或自动续跑轮次上限是否已设置。默认只读检测预览，确认后仅对有差异的白名单字段备份修改并复检，一致项跳过。
metadata:
  version: "1.0.0"
---

# DSH 开发环境一键初始化

使用随附 `scripts/init.cjs`，以它而不是当前目录作为资源定位基准。默认 `--check` 只读；修改必须显式 `--apply --confirm`，且必须先向用户展示检测结果并取得明确确认。

```powershell
node "<技能目录>/scripts/init.cjs" --check
# 用户确认后：
node "<技能目录>/scripts/init.cjs" --apply --confirm
```

## 执行闭环

1. 读取期望值文件 `~/.dsh/devflow-dsh-settings.json`（由 DevFlow 配置中心「DSH 参数设置」页保存）与当前 `~/.dsh/profiles/desktop/cordis.patch.yml`。
2. 对白名单 6 项逐项比对：未设置期望值标记「跳过」，当前值与期望值一致标记「已生效跳过」，有差异列入待改清单。
3. 只输出预览，不写任何文件；把差异清单展示给用户并等待决策。
4. 用户确认后运行 `--apply --confirm`：仅修改差异字段，写入前自动备份 `cordis.patch.yml`，同一修订号保护避免覆盖其它窗口改动，写入后再次复检并输出变更清单与备份路径。
5. 提示重启 DSH 后在新会话核验；已创建且跑满轮次的目标仍须单独通过目标编辑修改上限。

## 边界与禁止

- 仅允许修改 [参数清单](references/parameters.md) 中的 6 个字段；不改动 `cordis.patch.yml` 的其它条目、注释或行尾格式，不创建第二份 DSH 配置。
- `defaultEnabled` 由本技能与参数表接管；`axns-devflow/scripts/lib/dsh-team-default.cjs` 在检测到期望值含该字段时自动跳过写入，避免互相覆盖。
- 不重启 DSH、不管理 daemon、不启动任务、不代替 Agent 绑定、不读取或输出凭据。
- 期望值文件不存在或为空时只报告「无需修改」，不擅自写入默认值。
- 写入失败或修订冲突时保留原文件与备份，报告原因，不重试覆盖。

## 验收口径

- `--check` 输出 6 行参数状态与差异数量，且不产生备份或修改。
- `--apply` 未带 `--confirm` 时拒绝写入并以退出码 2 返回预览。
- `--apply --confirm` 对一致项跳过、对差异项备份后修改，复检结果与期望值一致；备份文件存在且其它配置条目未变化。
