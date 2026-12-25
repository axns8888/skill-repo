# 桌面客户端自验收记录（2026-12-24）

- 验收对象：`devflow-client-tauri.exe`（发布版，直接进首页，无登录）
- 对照基准：`http://127.0.0.1:19321/`（页面功能与配置项）+ `D:\Coding\Demo\TK-Worker\apps\ui`（UI 风格）

## 1920×1080 逐页视觉复核（最终）

窗口已设为 1920×1080（`tauri.conf.json`），6 个页面与弹窗逐页截图复核：布局、列宽、表格、开关、卡片、弹窗均正常，无变形/裁切/溢出；模型展开行（供应商 ID、默认/可选强度、图像识别、擅长能力与范围、描述、复制/删除）、升级提示词、检查模板更新（含上次检查时间）全部正常。

## 验收中发现并修复的问题

1. **WebView2 本地 REST 跨域失败（严重）**：首启显示「加载失败：Failed to fetch」。原因：Tauri WebView 源与本地 axum 服务跨域且未返回 CORS 头。修复：`http/server.rs` 增加 CORS 中间件（允许 `*`、`content-type`、`x-devflow-token`、GET/POST/PUT/OPTIONS）。
2. **备份面板在桌面端为空**：`config_state_payload` 未按前端契约返回 `dataDir` / `backups` / `baselineRevision`。修复：补齐字段，桌面端正常显示目录、版本与备份列表。
3. **恢复初始基线字节不一致**：原实现重新序列化基线导致 revision 与基线文件不同。修复：`config_reset_baseline` / `config_restore_backup` 直接按原始字节原子恢复；实测恢复后工作副本与基线 SHA256 均为 `1a8de568ca757f0acd050bf3400bf359d472f2b55bc631a3b211583f202c1301`。
4. **标签栏被 flex 压缩裁切**：styles.css 增加 `.tk-header,.tk-tabs{flex-shrink:0}`，截图复核正常。
5. **项目状态首列严重变形（截图复核发现）**：`el-table-column width="38%"` 被 Element Plus 解析为极窄宽度，中文逐字竖排、行高被撑到 ~100px。改为对象行 `{item,value}` + 固定 `width="300"` / `min-width="380"`；修复过程中一次错误的 `.map` 挂在 computed ref 上导致首页空白，已一并修正并重新截图确认 7 行表格正常。
6. **标签顺序与残留提示**：标签按菜单顺序排序，路由切换时清除旧状态提示。
7. **模板弹窗「上次检查 Invalid Date」**：Rust `template_preview_state` 的 `last_sync` 漏返 `updated_at`；补齐并在前端加空值保护，实测显示正常日期。
8. **模型表格「设置」列按钮竖排**：改为横向弹性布局，减少行高。

## 逐页核对（桌面 UIA + 截图）

| 页面 | 核对结果 |
| --- | --- |
| 项目状态 | 7 行与 19321 一致：autopilot 已声明、单工作区、worktree 可用未声明、集成分支不适用、autopilot 校验通过、允许自动派发开启、浏览器执行方式为指定模型的子智能体；配置路径与来源一致 |
| 模型配置 | 10/10 模型，字段说明、搜索、6 列表格与展开行、添加模型；codex_main/claude_main/…/omlx_remote_short 与 19321 一致 |
| 开发配置 | worktree 关、autopilot 开、自动派发开；模型路由「按项目方案选择模型」、活动方案 mixed、浏览器操作方式「指定模型的子智能体」；与 19321 一致 |
| 场景&模型 | 默认任务模型 magpie·wb (magpie_wb) → dsh / wb / group/never-stuck；19/19 场景；常见项目场景模板与添加入口齐全 |
| 阶段与模型方案 | P0 intake→magpie_wb，P1 planning→plan_astra，P2 implementation→codex_main，P3 review→magpie_wb，P4 acceptance→magpie_wb，P5 escalation→magpie_wb，conductor coordination→plan_astra；与 19321 一致 |
| 导入 / JSON | JSON 草稿、应用/校验/导入导出、只读抓取 19321、备份目录与 6 份备份、恢复初始基线；自动备份与版本回退实测通过 |

## 对话框与交互实测

- 配置说明、检查模板更新（常用模板 · 技能 1.0.0-rc.13 · 当前草稿与模板一致 0 差异，与 19321 API 一致）、升级提示词（正文与复制/下载）、对比模型方案。
- 保存模型配置：点击后出现「模型配置已保存并自动备份旧版本」，revision 更新且备份数 +1。
- 恢复初始基线：点击后工作副本与基线字节一致，备份列表保留历史。
- 鉴权：桌面本地服务监听 `127.0.0.1:<随机端口>`，`/health` 公开返回 200，无令牌访问 `/api/config` 返回 403。

## 自动化验证

`npm run type:check`、`npm test` 13/13、`cargo test` 3/3、`npm run build`、`npx tauri build --no-bundle` 全通过。

## 已知边界

- 仅写入 `devflow-client-tauri/data/`，不改写仓库根真实配置（按用户边界约束）。
- MSI/NSIS 安装包受 WiX 下载中断限制未完成；发布版 EXE 可直接使用。
- 系统输入被禁用，桌面 UIA 的 `Value.SetValue` 与窗口键盘未能改写 WebView2 输入框；文本编辑与 409 冲突闭环由 REST 契约测试覆盖，按钮级保存/备份/恢复已在桌面端实测。