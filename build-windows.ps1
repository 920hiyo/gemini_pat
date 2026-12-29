<#
.SYNOPSIS
    一键通过 Docker 交叉编译 Windows 原生 Tauri 2.0 桌宠（无需本机安装 Rust）
#>

$ErrorActionPreference = "Stop"

Set-Location $PSScriptRoot
Write-Host "==> 启动 Docker 一键编译 Gemini 猫娘桌宠（Windows x64）..." -ForegroundColor Cyan
docker compose run --rm --build build-win

if ($LASTEXITCODE -eq 0) {
    Write-Host "`n✅ 编译完成！产物已输出到: $PSScriptRoot\dist-windows\" -ForegroundColor Green
    Write-Host "双击 dist-windows\gemini-desk-pet.exe 即可直接运行透明置顶猫娘桌宠！" -ForegroundColor Yellow
} else {
    Write-Host "`n❌ Docker 编译失败，请查看上方日志。" -ForegroundColor Red
    exit $LASTEXITCODE
}
