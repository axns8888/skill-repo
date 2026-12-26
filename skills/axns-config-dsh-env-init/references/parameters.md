# DSH 专属参数清单

期望值来自 `~/.dsh/devflow-dsh-settings.json`，由 DevFlow 配置中心「DSH 参数设置」页维护；实际值来自本机 `~/.dsh/profiles/desktop/cordis.patch.yml`。

| 参数名称 | 组件 | 配置键 | 类型 | 默认值 |
| --- | --- | --- | --- | --- |
| 自动续跑轮次上限 | `@deepseek-ai/dsh-goal` | `defaultMaxGoalRounds` | 整数 1–10000 | 256 |
| 声明受阻前最少连续轮次 | `@deepseek-ai/dsh-tool-goal` | `blockedAfterConsecutiveRounds` | 整数 1–1000 | 3 |
| 原生团队默认启用 | `@deepseek-ai/dsh-agent-team` | `defaultEnabled` | 布尔 | false |
| 团队任务看板上限 | `@deepseek-ai/dsh-agent-team` | `maxTasks` | 整数 1–100000 | 256 |
| 并发子智能体上限 | `@deepseek-ai/dsh-subagent` | `maxActiveSubagents` | 整数 1–1000 | 8 |
| Ralph 循环轮次上限 | `@deepseek-ai/dsh-tool-ralph` | `maxRounds` | 整数 1–10000 | 64 |

## 协同与生效

- `defaultEnabled` 已由本技能接管；旧 `dsh-team-default.cjs` 在期望值包含该字段时自动跳过写入。
- 写入后需重启 DSH；只影响之后新建且未显式指定上限的目标。已有目标的上限写在各自会话日志中，须单独通过目标编辑修改。
- `maxRounds` 仅在已启用 Ralph 循环工具的本机生效；若本机未安装该工具，参数可保存为期望值，但运行效果需按实际环境核验。
