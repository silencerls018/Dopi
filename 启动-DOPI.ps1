# DOPI one-click launcher (Windows / PowerShell)
# Double-click 启动-DOPI.cmd, or run this file.
# Optional: --show-console   show Hermes console window
# Personal overrides: .runtime\oxlyc-user-settings.ps1

$ErrorActionPreference = 'Stop'

# One public entry point; updating remains an explicit action so starting the
# app never changes a developer's checkout.
if ($args -contains '--update') {
  $forwardArgs = @($args | Where-Object { $_ -ne '--update' })
  & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot '更新-DOPI.ps1') @forwardArgs
  exit $LASTEXITCODE
}

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$appRoot = Join-Path $root 'oxlyc'
$runtimeRoot = Join-Path $root '.runtime'
$logFile = Join-Path $runtimeRoot 'oxlyc-setup.log'
$userSettings = Join-Path $runtimeRoot 'oxlyc-user-settings.ps1'
$runPs1 = Join-Path $root 'run-oxlyc.ps1'
$bootstrap = Join-Path $appRoot 'scripts\bootstrap.mjs'
$nodeResolver = Join-Path $root 'resolve-oxlyc-node.ps1'

function Write-Log([string]$msg) {
  $line = "[{0}] {1}" -f (Get-Date -Format 'o'), $msg
  Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8
  Write-Host $msg
}

New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
Write-Log "check Node.js..."

if (Test-Path $userSettings) {
  . $userSettings
}

if ($args -contains '--show-console') {
  $env:OXLYC_HERMES_SHOW_CONSOLE = '1'
}

if (-not (Test-Path -LiteralPath $nodeResolver)) {
  throw "Node.js resolver not found: $nodeResolver"
}
. $nodeResolver
$devkitInstaller = Join-Path $root 'install-devkit.ps1'
if (Test-Path -LiteralPath $devkitInstaller) {
  . $devkitInstaller
  Initialize-DopiDevkit -Root $root -Diagnose:($args -contains '--diagnose')
}
$toolsHelper = Join-Path $root 'prepare-dev-tools.ps1'
if (Test-Path -LiteralPath $toolsHelper) {
  . $toolsHelper
  Initialize-DopiLocalDependencies -Root $root
}
try {
  $nodeRuntime = Resolve-OxlycNodeExecutable -RuntimeRoot $runtimeRoot
} catch {
  if (($args -contains '--diagnose') -or -not (Test-Path -LiteralPath $toolsHelper)) { throw }
  if (-not (Install-DopiLocalNode -RuntimeRoot $runtimeRoot)) {
    Request-DopiDownload '缺少兼容的 Node.js，本地也未找到可用的 node-v*-win-x64.zip。将通过 winget 安装 Node.js LTS。'
    if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
      throw '本机没有 winget。请将完整的 Node.js Windows x64 ZIP 放到 dependencies 后重试。'
    }
    & winget.exe install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements --silent
    if ($LASTEXITCODE -ne 0) { throw 'Node.js 安装失败，请使用本地 ZIP 包重试。' }
  }
  $nodeRuntime = Resolve-OxlycNodeExecutable -RuntimeRoot $runtimeRoot
}
$nodeExecutable = $nodeRuntime.Path
Add-OxlycNodeDirectoryToPath -NodeExecutable $nodeExecutable
Write-Log "Node.js $($nodeRuntime.Version): $nodeExecutable"

if ($args -contains '--diagnose') {
  Write-Log 'Node.js fallback resolution passed.'
  & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $runPs1 --diagnose
  exit $LASTEXITCODE
}

$normalizedAppRoot = [IO.Path]::GetFullPath($appRoot).TrimEnd('\') + '\'
$runningApp = @(Get-Process -Name 'electron', 'oxlyc', 'DOPI' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.Path -and $_.Path.StartsWith($normalizedAppRoot, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
})
if ($runningApp.Count -gt 0) {
  Write-Log 'DOPI is already running. Exit it normally before upgrading or starting the new runtime; active tasks were preserved.'
  exit 3
}

$hermesReady = $false
$runtimeSetup = Join-Path $appRoot 'scripts\hermes-runtime-setup.mjs'
try {
  $runtimeJson = & $nodeExecutable $runtimeSetup --check
  $hermesReady = ($LASTEXITCODE -eq 0) -and ($runtimeJson | ConvertFrom-Json).ready
} catch {
  $hermesReady = $false
}
& $nodeExecutable (Join-Path $appRoot 'scripts\check-development-deps.mjs')
$dependenciesReady = $LASTEXITCODE -eq 0
$needBootstrap = (-not $dependenciesReady) -or (-not $hermesReady)

if ($needBootstrap -or ($args -contains '--prepare-only') -or -not (Test-Path $runPs1)) {
  Write-Log "Dependencies not ready. Running bootstrap (first run may take a while)..."
  Push-Location $appRoot
  try {
    & $nodeExecutable $bootstrap @args
    exit $LASTEXITCODE
  } finally {
    Pop-Location
  }
}

Write-Log "Dependencies ready. Starting DOPI..."
& powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $runPs1 @args
exit $LASTEXITCODE
