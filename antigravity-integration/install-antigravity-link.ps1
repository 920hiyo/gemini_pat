<#
.SYNOPSIS
    一键安装 Gemini 猫娘桌宠 Antigravity 联动插件（Hooks + MCP + 规则）
.DESCRIPTION
    将插件复制到 ~/.gemini/config/plugins/gemini-desk-pet/ 并自动写入 MCP 服务器绝对路径，
    实现 Antigravity 生命周期状态同步与 MCP 主动控宠。
#>

$ErrorActionPreference = "Stop"

$SourcePluginDir = Join-Path $PSScriptRoot "plugin"
$TargetBaseDir = Join-Path $env:USERPROFILE ".gemini\config\plugins"
$TargetPluginDir = Join-Path $TargetBaseDir "gemini-desk-pet"

Write-Host "==> 正在安装 Antigravity 联动插件到: $TargetPluginDir" -ForegroundColor Cyan

if (!(Test-Path $TargetBaseDir)) {
    New-Item -ItemType Directory -Path $TargetBaseDir -Force | Out-Null
}

if (Test-Path $TargetPluginDir) {
    Remove-Item -Path $TargetPluginDir -Recurse -Force
}

Copy-Item -Path $SourcePluginDir -Destination $TargetPluginDir -Recurse -Force

# 将 mcp_config.json 中的脚本路径替换为安装后的绝对路径，确保任何工作目录下都能稳定启动
$McpScriptPath = Join-Path $TargetPluginDir "scripts\pet-mcp-server.mjs"
$McpConfigPath = Join-Path $TargetPluginDir "mcp_config.json"

$McpConfig = @{
    mcpServers = @{
        "gemini-desk-pet" = @{
            command = "node"
            args    = @($McpScriptPath)
            env     = @{
                GEMINI_PET_BRIDGE_URL = "http://127.0.0.1:17890"
            }
        }
    }
}

$McpConfig | ConvertTo-Json -Depth 6 | Set-Content -Path $McpConfigPath -Encoding UTF8

Write-Host "✅ 安装完成！" -ForegroundColor Green
Write-Host "插件位置: $TargetPluginDir"
Write-Host "请重启或新开一个 Antigravity 对话窗口，即可自动生效 Hooks 状态同步与 MCP 工具。"
