# axns-config-dsh-env-init

按 DevFlow 配置中心「DSH 参数设置」表中的期望值，检测并初始化本机 DSH 开发环境。

## 使用

1. 在 DevFlow 网页配置中心或桌面客户端打开「DSH 设置」，填写期望值并保存（仅写期望值文件，不改 DSH 配置）。
2. 运行 `node scripts/init.cjs --check` 查看 6 项参数状态。
3. 将差异清单展示给用户；确认后运行 `node scripts/init.cjs --apply --confirm`。
4. 重启 DSH 后在新会话复核生效情况。

## 参数与边界

详见 [references/parameters.md](references/parameters.md)。默认只读，写入前自动备份并做修订冲突保护；不重启 DSH、不管理凭据、不改表外字段。
