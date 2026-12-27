# CSP-3 独立真实 SDL 虚拟设备验证入口（仅测试用，不修改产品/共享入口）
# 依赖 CSP-1 已准备的 dist/csp1-lab（SDL3.dll 与 Koffi 3.5.1）
param(
  [switch]$NoOutput
)

$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$LabDll = Join-Path $Root 'dist\csp1-lab\sdl\SDL3.dll'
$LabKoffi = Join-Path $Root 'dist\csp1-lab\node_modules\koffi'

if (-not (Test-Path -LiteralPath $LabDll) -or -not (Test-Path -LiteralPath $LabKoffi)) {
  throw "未找到 CSP-1 隔离实验目录 dist/csp1-lab（需要 SDL3.dll 与 Koffi 3.5.1）；请先准备 tests/csp1 实验环境或勿运行本真实虚拟设备测试。"
}

Push-Location $Root
try {
  node (Join-Path $PSScriptRoot 'run.js')
  $code = $LASTEXITCODE
} finally {
  Pop-Location
}
if ($NoOutput) { exit $code }
exit $code