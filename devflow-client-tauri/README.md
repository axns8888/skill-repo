# devflow-client-tauri

> 当前版本：`0.1.16`（2026-12-25，按 TK-Worker 原框架还原表格方形图标操作按钮与尺寸令牌；详见 [VERSION.md](VERSION.md)）

Devflow 配置桌面客户端：参照 `D:\Coding\Demo\TK-Worker` 的**完整后端 + 前端工程架构**，UI 沿用 TK-Worker 的 Element Plus 管理后台布局，页面功能与配置项以 `http://127.0.0.1:19321/` 为准。逐项核对见 [PARITY.md](PARITY.md)。

> **边界**：`devflow-config-client` 已废弃，本目录不基于、不复制其源码、SQLite、EXE 或 runtime-contract 快照；所有读写仅发生在 `devflow-client-tauri/data/`，不改动目录外文件。

## 架构

```
src-tauri/src/
  domain/mod.rs           # 领域模型、常量、错误类型
  repo/file_repo.rs       # 受限数据目录、路径越界防护、SHA256 revision、原子替换、备份轮转
  service/
    config_service.rs     # 配置校验/编译/检查/导入导出/保存/备份恢复/只读抓取
    project_service.rs    # 开发配置、autopilot、项目设置镜像
    template_service.rs   # 三方模板差异与采纳/基线记录
  http/server.rs          # axum 本地回环 REST 服务（token 鉴权、409 冲突、/health）
  lib.rs                  # Tauri 壳、服务生命周期、service_info 命令
src/
  types/config.ts         # 类型契约
  api/client.ts           # 类型化 REST 客户端（Tauri 桌面服务 / 浏览器开发代理）
  stores/config.ts        # Pinia 草稿、脏状态、冲突、保存动作
  router/index.ts         # Vue Router 6 个配置视图
  layouts/VerticalLayout.vue # TK-Worker 风格侧栏/顶栏/标签页/工具栏/弹窗
  views/*.vue             # 6 个路由视图
  components/*.vue        # 表格/表单/面板组件
  lib/*.js                # 配置与模板引擎（前端与 Node 测试共用）
scripts/dev-server.mjs    # 与 Rust REST 等价的浏览器开发服务
```

桌面启动时 Tauri 在 `127.0.0.1:<随机端口>` 启动 axum 本地服务，通过 `service_info` 把地址与令牌交给前端；前端统一走 `/api/*` REST 契约，与 TK-Worker「Tauri 壳 + 本地服务 + 类型化 API」一致。

## 页面与功能

- 项目状态、模型配置、开发配置、场景&模型、阶段与模型方案、导入 / JSON（6 页，与 19321 同名同序）。
- 全局交互：配置说明、检查模板更新（三方比较/筛选/采纳/基线）、升级提示词、对比模型方案、深色模式、自动备份与恢复、只读抓取 19321。

## 运行与验证

```powershell
npm install
npm run type:check     # TypeScript 类型检查
npm test               # 13 项：配置引擎 + 模板引擎 + REST 契约
npm run build          # 前端生产构建（按路由分包）
npm run dev:api        # 浏览器开发 REST 服务（端口 51922）
npm run dev            # http://127.0.0.1:51921/
pwsh scripts/build-tauri.ps1   # 设置 rustup RUSTC/RUSTDOC + 测试 + Tauri 打包
npx tauri build --no-bundle     # 仅生成发布版 EXE
```

权威计划：[task_plan.md](../.planning/2026-12-24-devflow-config-client-restart/task_plan.md)；Timeline：`tree-eba9574575a967a8`。
