$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$appRoot = Join-Path $root 'oxlyc'
$runtimeRoot = Join-Path $root '.runtime'
$freshnessScript = Join-Path $appRoot 'scripts\ensure-build-fresh.mjs'
$buildFailureMarker = Join-Path $runtimeRoot 'oxlyc-build-incomplete'
$nodeResolver = Join-Path $root 'resolve-oxlyc-node.ps1'
$userSettings = Join-Path $runtimeRoot 'oxlyc-user-settings.ps1'

function Write-LauncherError([string]$message) {
  Write-Host ''
  Write-Host "[Dopi] $message" -ForegroundColor Red
}

function Get-RunningOxlycProcesses([string]$applicationRoot) {
  # Match Electron's existing isolated E2E contract without disturbing the user's app.
  if ($env:OXLYC_E2E_ALLOW_MULTI_INSTANCE -eq '1' -and $env:OXLYC_ELECTRON_USER_DATA_DIR) { return @() }
  $normalizedRoot = [System.IO.Path]::GetFullPath($applicationRoot).TrimEnd('\') + '\'
  return @(
    Get-Process -Name 'electron', 'oxlyc', 'Dopi' -ErrorAction SilentlyContinue |
      Where-Object {
        if ($_.ProcessName -in @('oxlyc', 'Dopi')) { return $true }
        try {
          return $_.Path -and $_.Path.StartsWith(
            $normalizedRoot,
            [System.StringComparison]::OrdinalIgnoreCase
          )
        } catch {
          return $false
        }
      }
  )
}

if (-not (Test-Path -LiteralPath $nodeResolver)) {
  Write-LauncherError "缺少 Node.js 定位脚本：$nodeResolver"
  exit 10
}
if (Test-Path -LiteralPath $userSettings) {
  . $userSettings
}
. $nodeResolver
try {
  $nodeRuntime = Resolve-OxlycNodeExecutable -RuntimeRoot $runtimeRoot
  $nodeExecutable = $nodeRuntime.Path
  Add-OxlycNodeDirectoryToPath -NodeExecutable $nodeExecutable
} catch {
  Write-LauncherError $_.Exception.Message
  exit 10
}
if (-not (Test-Path -LiteralPath $freshnessScript)) {
  Write-LauncherError "缺少构建新旧检测脚本：$freshnessScript"
  exit 11
}

function Read-BuildFreshness {
  $json = & $nodeExecutable $freshnessScript --root $appRoot
  if ($LASTEXITCODE -ne 0) {
    throw "构建新旧检测失败（退出码 $LASTEXITCODE）。"
  }
  return ($json | ConvertFrom-Json)
}

try {
  $freshness = Read-BuildFreshness
} catch {
  Write-LauncherError $_.Exception.Message
  exit 12
}

if ($args -contains '--diagnose') {
  Write-Host "[Dopi] Node.js $($nodeRuntime.Version)：$nodeExecutable"
  Write-Host "[Dopi] 构建状态：fresh=$($freshness.fresh)，reason=$($freshness.reason)"
  exit 0
}

$runningOxlyc = Get-RunningOxlycProcesses $appRoot
if ($runningOxlyc.Count -gt 0) {
  $processSummary = ($runningOxlyc | ForEach-Object { "$($_.ProcessName) PID $($_.Id)" }) -join ', '
  Write-Host ''
  Write-Host '[Dopi] 检测到本机已有 Dopi 实例正在运行。' -ForegroundColor Yellow
  Write-Host "[Dopi] $processSummary"
  Write-Host '[Dopi] 本次已中止，不会把焦点切回可能仍在使用旧构建的窗口。'
  Write-Host '[Dopi] 请先完全退出已有 Dopi，再双击“启动-Dopi.cmd”；届时会先校验并构建最新版。'
  exit 3
}

$previousBuildIncomplete = Test-Path -LiteralPath $buildFailureMarker
try {
  $deploymentArgs = @()
  if ($args -contains '--refresh-hermes') { $deploymentArgs += '--refresh' }
  & $nodeExecutable (Join-Path $appRoot 'scripts\hermes-deployment.mjs') @deploymentArgs
  if ($LASTEXITCODE -ne 0) { throw 'Hermes release selection failed; previous installation retained.' }
  $runtimeSetup = Join-Path $appRoot 'scripts\hermes-runtime-setup.mjs'
  $runtimeJson = & $nodeExecutable $runtimeSetup --check
  if ($LASTEXITCODE -ne 0) {
    Write-Host '[Dopi] 正在准备官方稳定版 Hermes / Python 3.14，旧运行环境会保留……'
    & $nodeExecutable (Join-Path $appRoot 'scripts\bootstrap.mjs') --hermes-only
    if ($LASTEXITCODE -ne 0) { throw 'Hermes runtime preparation failed; previous environment retained.' }
    $runtimeJson = & $nodeExecutable $runtimeSetup --check
    if ($LASTEXITCODE -ne 0) { throw 'Hermes runtime validation failed.' }
  }
  $hermesRuntime = $runtimeJson | ConvertFrom-Json
  $hermesPython = $hermesRuntime.python
  $freshness = Read-BuildFreshness
} catch {
  Write-LauncherError $_.Exception.Message
  exit 20
}
$mustBuild = $previousBuildIncomplete -or (-not $freshness.fresh)

if ($mustBuild) {
  if ($previousBuildIncomplete) {
    Write-Host '[Dopi] 检测到上次构建未成功完成，本次将重新构建，绝不复用残缺产物。' -ForegroundColor Cyan
  } elseif ($freshness.reason -eq 'input-newer') {
    Write-Host "[Dopi] 检测到源码或构建配置比当前产物更新：$($freshness.newestInput.path)" -ForegroundColor Cyan
  } elseif ($freshness.reason -eq 'missing-input') {
    Write-Host '[Dopi] 检测到构建所需的源码或配置缺失，将尝试重新构建并验证。' -ForegroundColor Cyan
  } else {
    Write-Host '[Dopi] 检测到构建产物缺失或不完整。' -ForegroundColor Cyan
  }
  Write-Host '[Dopi] 正在构建最新版，完成后才会启动应用……' -ForegroundColor Cyan

  $pnpmCommand = Get-Command pnpm.cmd -ErrorAction SilentlyContinue
  if (-not $pnpmCommand) {
    $pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
  }
  try {
    New-Item -ItemType Directory -Force -Path $runtimeRoot | Out-Null
    Set-Content -LiteralPath $buildFailureMarker -Value (Get-Date -Format 'o') -Encoding UTF8
  } catch {
    Write-LauncherError '无法建立构建保护标记；为避免误启动旧产物，本次已中止。'
    exit 14
  }

  Push-Location $appRoot
  try {
    $savedErrorActionPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    if ($pnpmCommand) {
      & $pnpmCommand.Source run build
      $buildExitCode = $LASTEXITCODE
    } else {
      Write-Host '[Dopi] 未在 PATH 找到 pnpm，改用已安装的本地构建工具。' -ForegroundColor Yellow
      $localBuildSteps = @(
        @{ Script = 'scripts\build-hermes-capabilities.mjs'; Args = @() },
        @{ Script = 'scripts\build-tailwind.mjs'; Args = @('--minify') },
        @{ Script = 'node_modules\vite\bin\vite.js'; Args = @('build', '--mode', 'production') },
        @{ Script = 'scripts\build-electron.mjs'; Args = @() }
      )
      $buildExitCode = 0
      foreach ($step in $localBuildSteps) {
        if (-not (Test-Path -LiteralPath $step.Script -PathType Leaf)) {
          Write-Host "[Dopi] 缺少本地构建工具：$($step.Script)" -ForegroundColor Red
          $buildExitCode = 13
          break
        }
        $stepArguments = $step.Args
        & $nodeExecutable $step.Script @stepArguments
        if ($LASTEXITCODE -ne 0) {
          $buildExitCode = $LASTEXITCODE
          break
        }
      }
    }
    $ErrorActionPreference = $savedErrorActionPreference
  } finally {
    $ErrorActionPreference = $savedErrorActionPreference
    Pop-Location
  }

  if ($buildExitCode -ne 0) {
    Write-LauncherError "最新版构建失败（退出码 $buildExitCode）。为避免误用旧产物，本次不会启动。"
    exit 15
  }

  try {
    $freshness = Read-BuildFreshness
  } catch {
    Write-LauncherError $_.Exception.Message
    exit 16
  }
  if (-not $freshness.fresh) {
    Write-LauncherError '构建命令虽已结束，但产物仍未通过新旧校验。为避免启动旧版本，本次不会启动。'
    exit 17
  }
  try {
    Remove-Item -LiteralPath $buildFailureMarker -Force
  } catch {
    Write-LauncherError '构建已完成，但无法清除构建保护标记。为保证下次仍会复核，本次暂不启动。'
    exit 18
  }
  Write-Host '[Dopi] 最新版构建完成并通过校验。' -ForegroundColor Green
} else {
  Write-Host '[Dopi] 构建产物已是最新版，正在快速启动……' -ForegroundColor Green
}

$env:OXLYC_HERMES_PYTHON = $hermesPython
$env:OXLYC_PYTHON = $hermesPython
$env:HERMES_PYTHON = $hermesPython
$env:OXLYC_HERMES_SOURCE_DIR = $hermesRuntime.sourceRoot
$env:OXLYC_HERMES_PROFILE = 'oxlyc'
$env:HERMES_PROFILE = 'oxlyc'
$env:HERMES_HOME = Join-Path $root '.runtime\hermes-home'
# Let Hermes publish and select plugin environments under each project's own home.
Remove-Item Env:HERMES_INSTALL_STATE_DIR -ErrorAction SilentlyContinue

# Preserve a Hermes process that belonged to an already-running oxlyc instance.
$existingHermes = @(
  Get-Process python -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $hermesPython } |
    Select-Object -ExpandProperty Id
)

$exitCode = 0
Push-Location $appRoot
try {
  if ($args -contains '--dev') {
    & $nodeExecutable 'scripts\dev-electron.mjs'
  } else {
    & $nodeExecutable 'scripts\start-electron.mjs'
  }
  $exitCode = $LASTEXITCODE
} finally {
  Pop-Location

  # The app normally stops Hermes itself. This removes only a leftover process
  # created by this launch, together with any child processes it spawned.
  Get-Process python -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $hermesPython -and $_.Id -notin $existingHermes } |
    ForEach-Object {
      & taskkill.exe /PID $_.Id /T /F 2>$null | Out-Null
    }
}

exit $exitCode
