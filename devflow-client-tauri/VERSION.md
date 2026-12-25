# devflow-client-tauri 版本记录

## 0.1.0（2026-12-25）

- 定位：首个可运行基线，已完成 Tauri 2 + Vue 3 壳、本地回环接口与配置中心核心页面；当前效果较差，作为持续演进的起点。
- 版本字段：[package.json](package.json) `version`、[src-tauri/Cargo.toml](src-tauri/Cargo.toml) `version`、本文件与 Git 标签 `devflow-client-tauri-v0.1.0`。
- 验收证据：见 [ACCEPTANCE.md](ACCEPTANCE.md)（逐页视觉复核、页面与界面修复、自动化验证）与 [PARITY.md](PARITY.md)（与配置中心功能对照）。
- 已知边界：MSI/NSIS 安装包受 WiX 下载中断限制未完成；发布版可执行程序可直接运行；桌面端文本编辑由接口契约测试覆盖，后续需改进交互与视觉质量。
- 数据边界：仅读写 `devflow-client-tauri/data/`，不改动目录外文件；`devflow-config-client` 已废弃、不复用。
