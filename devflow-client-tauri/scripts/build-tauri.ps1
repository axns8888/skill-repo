#Requires -Version 7.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$sysroot = (& rustc --print sysroot).Trim()
if ($sysroot -notmatch 'FlyEnv-Data') { throw 'Rust 环境未指向 FlyEnv：' + $sysroot }
npm run build
if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
& cargo test --manifest-path src-tauri/Cargo.toml
if ($LASTEXITCODE -ne 0) { throw 'Rust 测试失败' }
& npx tauri build
if ($LASTEXITCODE -ne 0) { throw 'Tauri 打包失败' }
