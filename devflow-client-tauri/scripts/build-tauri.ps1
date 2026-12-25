#Requires -Version 7.0
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
$tool = Join-Path $env:USERPROFILE '.rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'
$env:RUSTC = Join-Path $tool 'rustc.exe'
$env:RUSTDOC = Join-Path $tool 'rustdoc.exe'
if (-not (Test-Path -LiteralPath $env:RUSTC)) { throw '找不到 rustup MSVC 工具链' }
npm run build
if ($LASTEXITCODE -ne 0) { throw '前端构建失败' }
& cargo test --manifest-path src-tauri/Cargo.toml
if ($LASTEXITCODE -ne 0) { throw 'Rust 测试失败' }
& npx tauri build
if ($LASTEXITCODE -ne 0) { throw 'Tauri 打包失败' }