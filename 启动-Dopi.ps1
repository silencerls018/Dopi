# Dopi one-click launcher (Windows / PowerShell)
# Double-click 启动-Dopi.cmd, or run this file.
# Optional: --show-console   show Hermes console window
# Personal overrides: .runtime\oxlyc-user-settings.ps1

$ErrorActionPreference = 'Stop'

# One public entry point; updating remains an explicit action so starting the
# app never changes a developer's checkout.
if ($args -contains '--update') {
  $forwardArgs = @($args | Where-Object { $_ -ne '--update' })
  & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot '更新-Dopi.ps1') @forwardArgs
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

$toolsHelper = Join-Path $root 'prepare-dev-tools.ps1'
. $toolsHelper
Initialize-DopiPortablePaths -RuntimeRoot $runtimeRoot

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
Initialize-DopiLocalDependencies -Root $root
try {
  $nodeRuntime = Resolve-OxlycNodeExecutable -RuntimeRoot $runtimeRoot
} catch {
  if (($args -contains '--diagnose') -or -not (Test-Path -LiteralPath $toolsHelper)) { throw }
  if (-not (Install-DopiLocalNode -RuntimeRoot $runtimeRoot)) {
    throw '请将兼容的 Node.js Windows x64 ZIP 放到项目的 dependencies 目录，再双击启动。'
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
$runningApp = @(Get-Process -Name 'electron', 'oxlyc', 'Dopi' -ErrorAction SilentlyContinue | Where-Object {
  try { $_.Path -and $_.Path.StartsWith($normalizedAppRoot, [StringComparison]::OrdinalIgnoreCase) } catch { $false }
})
if ($runningApp.Count -gt 0) {
  Write-Log 'Dopi is already running. Exit it normally before upgrading or starting the new runtime; active tasks were preserved.'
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

Write-Log "Dependencies ready. Starting Dopi..."
& powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File $runPs1 @args
$runExitCode = $LASTEXITCODE
# A terminated application cannot write its own final diagnostic.
if ($runExitCode -ne 0) {
  try {
    $line = "[{0}] Dopi runner exited with code {1}" -f (Get-Date -Format 'o'), $runExitCode
    Add-Content -LiteralPath $logFile -Value $line -Encoding UTF8 -ErrorAction Stop
  } catch {
    # The original exit code must survive an unavailable log.
  }
}
exit $runExitCode
