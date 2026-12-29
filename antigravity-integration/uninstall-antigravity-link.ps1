<#
.SYNOPSIS
    一键卸载 Gemini 猫娘桌宠 Antigravity 联动插件
#>

$ErrorActionPreference = "Stop"
$TargetPluginDir = Join-Path $env:USERPROFILE ".gemini\config\plugins\gemini-desk-pet"

if (Test-Path $TargetPluginDir) {
    Remove-Item -Path $TargetPluginDir -Recurse -Force
    Write-Host "✅ 已卸载插件: $TargetPluginDir" -ForegroundColor Green
} else {
    Write-Host "ℹ️ 未找到已安装的插件目录: $TargetPluginDir" -ForegroundColor Yellow
}
