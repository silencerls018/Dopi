# Internal helper for the single Windows launcher. No machine-wide PATH changes.
function Initialize-DopiPortablePaths {
  param([string]$RuntimeRoot)
  # Process-scoped settings are inherited by Electron, pnpm and Python.
  $paths = @{
    TEMP = 'tmp'; TMP = 'tmp'; TMPDIR = 'tmp'
    npm_config_cache = 'cache\npm'; npm_config_store_dir = 'cache\pnpm-store'
    npm_config_devdir = 'cache\node-gyp'
    npm_config_cache_dir = 'cache\pnpm'; npm_config_state_dir = 'pnpm-state'
    PNPM_CONFIG_STORE_DIR = 'cache\pnpm-store'; PNPM_CONFIG_CACHE_DIR = 'cache\pnpm'
    PNPM_CONFIG_STATE_DIR = 'pnpm-state'
    PNPM_HOME = 'pnpm-home'; COREPACK_HOME = 'cache\corepack'
    PIP_CACHE_DIR = 'cache\pip'; UV_CACHE_DIR = 'cache\uv'
    UV_PYTHON_INSTALL_DIR = 'uv-python'; UV_PYTHON_BIN_DIR = 'uv-bin'
    ELECTRON_CACHE = 'cache\electron'; ELECTRON_BUILDER_CACHE = 'cache\electron-builder'
    XDG_CACHE_HOME = 'cache'; XDG_STATE_HOME = 'state'; XDG_DATA_HOME = 'data'
    OXLYC_ELECTRON_USER_DATA_DIR = 'electron-user-data'
    OXLYC_DEFAULT_PROJECTS_DIR = 'projects'
    OXLYC_CAPABILITY_DIR = 'capability-core'
    HERMES_HOME = 'hermes-home'
    HERMES_GATEWAY_LOCK_DIR = 'hermes-home\cache\gateway-locks'
  }
  foreach ($name in $paths.Keys) {
    if ($name.StartsWith('OXLYC_') -and [Environment]::GetEnvironmentVariable($name, 'Process')) { continue }
    [Environment]::SetEnvironmentVariable($name, (Join-Path $RuntimeRoot $paths[$name]), 'Process')
  }
  [IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
}

function Initialize-DopiLocalDependencies {
  param([string]$Root)
  $depot = if ($env:OXLYC_DEPENDENCY_DIR) { $env:OXLYC_DEPENDENCY_DIR } else { Join-Path $Root 'dependencies' }
  $env:OXLYC_DEPENDENCY_DIR = [IO.Path]::GetFullPath($depot)
  $installedPython = Join-Path $Root '.runtime\python\python.exe'
  if (-not $env:OXLYC_PYTHON -and (Test-Path -LiteralPath $installedPython)) { $env:OXLYC_PYTHON = $installedPython }
  foreach ($entry in @(
    @('node\node.exe', 'OXLYC_NODE_EXE'),
    @('python\python.exe', 'OXLYC_PYTHON'),
    @('pnpm\bin\pnpm.cjs', 'OXLYC_PNPM_CLI'),
    @('npm-cache', 'npm_config_cache'),
    @('electron-cache', 'ELECTRON_CACHE'),
    @('wheels', 'PIP_FIND_LINKS')
  )) {
    $localPath = Join-Path $depot $entry[0]
    if ((Test-Path -LiteralPath $localPath) -and -not [Environment]::GetEnvironmentVariable($entry[1], 'Process')) {
      [Environment]::SetEnvironmentVariable($entry[1], $localPath, 'Process')
    }
  }
  $env:npm_config_prefer_offline = 'true'
}

function Install-DopiLocalNode {
  param([string]$RuntimeRoot)
  if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { throw '本地 Node ZIP 自动安装目前只支持 Windows x64。请用 OXLYC_NODE_EXE 指定匹配本机的 Node。' }
  $depot = $env:OXLYC_DEPENDENCY_DIR
  if (-not (Test-Path -LiteralPath $depot)) { return $false }
  $archives = @(Get-ChildItem -LiteralPath $depot -Filter 'node-v*-win-x64.zip' -File | Sort-Object LastWriteTimeUtc -Descending)
  foreach ($archive in $archives) {
    # Preserve earlier installations; an incompatible archive must not replace them.
    $destination = Join-Path $RuntimeRoot ('node-packages\' + $archive.BaseName)
    Expand-Archive -LiteralPath $archive.FullName -DestinationPath $destination -Force
    $candidate = Join-Path $destination ($archive.BaseName + '\node.exe')
    if (Test-Path -LiteralPath $candidate) {
      $previous = $env:OXLYC_NODE_EXE
      $env:OXLYC_NODE_EXE = $candidate
      try {
        $resolved = Resolve-OxlycNodeExecutable -RuntimeRoot $RuntimeRoot
        if ($resolved.Path -eq $candidate) { return $true }
      } catch { }
      $env:OXLYC_NODE_EXE = $previous
    }
  }
  return $false
}

function Request-DopiDownload([string]$Message) {
  Write-Host "[Dopi] $Message" -ForegroundColor Yellow
  $answer = Read-Host '本地依赖不足。是否允许联网补齐？[y/N]'
  if ($answer -notmatch '^(y|yes)$') { throw '已停止；可将依赖包放入 dependencies 后重新启动，现有环境保留。' }
}
