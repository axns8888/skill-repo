# 功能与界面差异核对（devflow-client-tauri vs http://127.0.0.1:19321/）

- 核对时间：2026-12-24
- 界面基准：`D:\Coding\Demo\TK-Worker\apps\ui`（Element Plus + 白/浅灰管理后台配色 + 主色 `#3d7eff` + 左侧菜单/顶部工具栏/卡片表格/弹窗，支持深色模式）
- 页面功能与配置项基准：`http://127.0.0.1:19321/`（`skills/axns-devflow-ext-autopilot/scripts/model-page.cjs`）

## 页面与配置项对照

| 19321 页面/功能 | 19321 配置项 | 本客户端状态 | 对应实现 |
| --- | --- | --- | --- |
| 项目状态 | autopilot 扩展、新任务工作区、worktree 扩展、集成分支、autopilot 配置、允许自动派发、浏览器执行方式、配置路径/模型表/来源 | 已对齐 | `DiagnosticsPanel.vue` |
| 模型配置 | 字段使用说明、搜索、6 列表格（启用/显示名称/配置 ID/执行器/模型ID/设置）、展开行（provider/reasoning/supported_reasoning/supports_vision/strengths/strengths_description/description）、添加模型 | 已对齐 + 复制/删除 | `ModelPanel.vue` |
| 开发配置 | 3 个开关（worktree/autopilot/execution，启用自动执行二次确认）、集成分支（校验已存在本地分支）、Devflow 任务模型选择（session/project）、项目模型方案与旧方案提示、浏览器执行方式（direct/subagent/workflow）+ 固定工作流名称 + 加入浏览器场景、保存开发配置 | 已对齐 | `ProjectPanel.vue` + `project_save` |
| 场景&模型 | 会话模型只读提示、默认任务模型、场景搜索、4 列表格（场景名称/场景 ID/分配模型/使用边界）、展开行（能力要求/浏览器模式）、添加场景、6 个常见场景模板 | 已对齐 + 场景复制/删除 | `ScenePanel.vue` |
| 阶段与模型方案 | 活动方案摘要/名称/说明/用途/默认模型/Team 策略、P0–P5/conductor 阶段卡片与实际模型、复制模型分配并切换、对比模型方案弹窗 | 已对齐 | `StagePanel.vue` + 对比弹窗 |
| 导入 / JSON | JSON 草稿共用、应用 JSON 到表格、导入模型表、导出草稿、重新加载、保存模型配置、revision 冲突检查 | 已对齐 + 自动备份/恢复、基线恢复、只读抓取 19321 | `AdvancedPanel.vue` |
| 检查模板更新 | 常用/通用模板、差异分类筛选（新增/可更新/冲突/自定义/移除）、上次检查时间、冲突项「上次模板值」、选择推荐/清空/补齐缺失/应用所选/记录基线、有更新提示 | 已对齐（本地模板快照） | 模板弹窗 + `template_preview/apply/record` |
| 升级提示词 | 只读正文、复制提示词、下载提示词 | 已对齐 | 升级提示词弹窗 |

## 有意的差异与边界

1. **写入位置**：19321 直接写入仓库根 `model-routing.json`、`AGENTS.md`、`_plan/autopilot.json`、`.devflow/settings.json`；本客户端按约束仅读写 `devflow-client-tauri/data/下的 model-routing.json、project-state.json、templates/、backups/`，不改动目录外任何文件。
2. **实时抓取**：`导入 / JSON / 备份` 页提供只读抓取 19321 当前配置与项目状态（需页面令牌），不会写回 19321 页面或原项目文件。
3. **模板来源**：本客户端使用 `data/templates/personal.json`、`generic.json` 与 `personal-baseline.json` 快照；19321 从已安装技能目录读取。当前草稿与常用模板一致时，两边模板预览均为 0 差异；`有更新` 徽标口径一致。
4. **客户端额外能力**：每次保存自动备份并可恢复、恢复初始基线、深色模式、Tauri 2 桌面壳（最小 ACL、路径越界防护、原子替换），以及浏览器开发模式等价 API。
5. **未覆盖**：19321 页面保存时会依据项目 AGENTS.md / autopilot.json 更新真实项目文件并校验集成分支；本客户端的对应选项仅保存于本地 `project-state.json` 镜像，不替换真实项目配置。

## 自验收

桌面端逐页实测与修复记录见 [ACCEPTANCE.md](ACCEPTANCE.md)。

## 校验结果

- 浏览器对照：6 个页面、3 个弹窗（对比模型方案/检查模板更新/升级提示词）与 19321 逐项核对；项目状态 7 行与 19321 一致；模板预览差异数与 19321 一致（0）。
- 数据基线：`data/baseline.json` 与 19321 当前 `model-routing.json` 逐字节一致（SHA256 `1a8de568ca757f0acd050bf3400bf359d472f2b55bc631a3b211583f202c1301`），10 模型 / 19 场景 / 9 方案 / 7 阶段映射。
- 架构：Rust `domain / repo / service / http` 分层 + axum 本地回环 REST（token 鉴权、409 冲突），前端 TypeScript + Pinia + Vue Router + Element Plus；与 TK-Worker「Tauri 壳 + 本地服务 + 类型化 API」一致。
- 自动化测试：`npm run type:check`、`npm test` 13/13（配置引擎 + 模板引擎 + REST 契约）、`cargo test` 3/3、`npm run build`、`npx tauri build --no-bundle` 均通过；桌面版启动后本地回环服务监听并响应 `/health`，优雅关闭退出码 0。
- WiX MSI/NSIS 打包因 GitHub `wix314-binaries.zip` 下载中断（`io: unexpected end of file`）未完成，可配置本机 WiX 或网络恢复后重跑 `npx tauri build`。