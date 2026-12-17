# Devflow 客户端一键预览

> 历史开发入口。当前仓库提交未包含 `devflow-config-client/`，此页只供已经单独保有旧 GPUI 源码的开发者查阅；不是新版客户端或配置中心的安装步骤。

在旧源码所在的仓库根目录，用 Windows PowerShell 7 启动。先确认对应脚本实际存在：

```powershell
$preview = Join-Path (Get-Location) 'devflow-config-client/start-preview.ps1'
if (-not (Test-Path -LiteralPath $preview -PathType Leaf)) { throw '此工作树没有旧客户端预览脚本' }
pwsh.exe -NoLogo -NoProfile -File $preview
```

旧脚本使用本机 Rust MSVC 工具链编译并打开调试窗口。即使启动使用临时 SQLite 草稿，仍可能关联真实项目。只读查看界面时不要点击「导出到项目」。
