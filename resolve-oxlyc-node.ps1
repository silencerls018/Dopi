function Get-OxlycNodeCandidates {
  param([Parameter(Mandatory = $true)][string]$RuntimeRoot)

  $candidates = New-Object System.Collections.Generic.List[string]
  if ($env:OXLYC_NODE_EXE) {
    $candidates.Add($env:OXLYC_NODE_EXE)
  }

  $candidates.Add((Join-Path $RuntimeRoot 'node\node.exe'))
  $localPackages = Join-Path $RuntimeRoot 'node-packages'
  if (Test-Path -LiteralPath $localPackages) {
    Get-ChildItem -LiteralPath $localPackages -Filter node.exe -File -Recurse -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTimeUtc -Descending | ForEach-Object { $candidates.Add($_.FullName) }
  }
  $pathNode = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($pathNode -and $pathNode.Source) {
    $candidates.Add($pathNode.Source)
  }

  if ($env:USERPROFILE) {
    $workbuddyVersions = Join-Path $env:USERPROFILE '.workbuddy\binaries\node\versions'
    if (Test-Path -LiteralPath $workbuddyVersions) {
      Get-ChildItem -LiteralPath $workbuddyVersions -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        ForEach-Object { $candidates.Add((Join-Path $_.FullName 'node.exe')) }
    }
  }

  if ($env:ProgramFiles) {
    $candidates.Add((Join-Path $env:ProgramFiles 'nodejs\node.exe'))
  }
  if (${env:ProgramFiles(x86)}) {
    $candidates.Add((Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'))
  }
  if ($env:LOCALAPPDATA) {
    $candidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'))
  }

  if ($env:USERPROFILE) {
    $codexRuntimes = Join-Path $env:USERPROFILE '.cache\codex-runtimes'
    if (Test-Path -LiteralPath $codexRuntimes) {
      Get-ChildItem -LiteralPath $codexRuntimes -Directory -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTimeUtc -Descending |
        ForEach-Object { $candidates.Add((Join-Path $_.FullName 'dependencies\node\bin\node.exe')) }
    }
  }

  return @($candidates | Where-Object { $_ } | Select-Object -Unique)
}

function Resolve-OxlycNodeExecutable {
  param([Parameter(Mandatory = $true)][string]$RuntimeRoot)

  foreach ($candidate in (Get-OxlycNodeCandidates -RuntimeRoot $RuntimeRoot)) {
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
      continue
    }
    try {
      $versionText = (& $candidate -p 'process.versions.node' 2>$null | Select-Object -First 1)
      if (-not $versionText) {
        continue
      }
      $version = [Version]([string]$versionText).Trim()
      if (-not (($version.Major -eq 22 -and $version.Minor -ge 22) -or ($version.Major -eq 24 -and $version.Minor -ge 11) -or $version.Major -ge 26)) {
        continue
      }
      return [PSCustomObject]@{
        Path = [System.IO.Path]::GetFullPath($candidate)
        Version = $version.ToString()
      }
    } catch {
      continue
    }
  }

  throw '未找到兼容的 Node.js（22.22+ / 24.11+ / 26+）。请准备本地 Node 绿色包，或在 .runtime\oxlyc-user-settings.ps1 中设置 $env:OXLYC_NODE_EXE。'
}

function Add-OxlycNodeDirectoryToPath {
  param([Parameter(Mandatory = $true)][string]$NodeExecutable)

  $nodeDirectory = Split-Path -Parent $NodeExecutable
  $pathEntries = @($env:Path -split ';' | Where-Object { $_ })
  if (-not ($pathEntries | Where-Object { $_.TrimEnd('\') -ieq $nodeDirectory.TrimEnd('\') })) {
    $env:Path = "$nodeDirectory;$env:Path"
  }
}
