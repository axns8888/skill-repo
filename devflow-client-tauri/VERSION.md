# devflow-client-tauri 版本记录

> 版本规则：`0.1.x` 阶段内的功能修复与增强递增修订号（如 `0.1.0 → 0.1.1`），不直接变更次版本号。

## 0.1.1（2026-12-25）

- 场景与方案默认分配新增可显式指定的推理深度，按所选模型声明的可选强度校验，覆盖模型默认设置；浏览器场景同步显示与解析场景推理深度。
- 同步配置中心校验与桌面客户端前端、后端校验规则，避免双端配置漂移。
- 验证：客户端 `npm test` 14/14 通过；技能仓库场景解析与配置页定向测试 68/68 通过；Rust 与前端构建门禁在后续演进轮次重跑。

## 0.1.0（2026-12-25）

- 定位：首个可运行基线，已完成 Tauri 2 + Vue 3 壳、本地回环接口与配置中心核心页面；当前效果较差，作为持续演进的起点。
- 版本字段：[package.json](package.json) `version`、[src-tauri/Cargo.toml](src-tauri/Cargo.toml) `version`、本文件与 Git 标签 `devflow-client-tauri-v0.1.0`。
- 验收证据：见 [ACCEPTANCE.md](ACCEPTANCE.md)（逐页视觉复核、页面与界面修复、自动化验证）与 [PARITY.md](PARITY.md)（与配置中心功能对照）。
- 已知边界：MSI/NSIS 安装包受 WiX 下载中断限制未完成；发布版可执行程序可直接运行；桌面端文本编辑由接口契约测试覆盖，后续需改进交互与视觉质量。
- 数据边界：仅读写 `devflow-client-tauri/data/`，不改动目录外文件；`devflow-config-client` 已废弃、不复用。
