import { execFile } from 'node:child_process'
import { win32 as path } from 'node:path'
import { WINDOWS_CLIENT_FILE_NAMES, WINDOWS_PATH_CLIENTS, type WindowsPathClient } from '../../shared/nativeCanvas'

// Only product names are interpolated in this fixed query. Never run a target, inspect
// command lines, or pass file names obtained from settings, the OS or IPC to the shell.
const exeNames = [...new Set(Object.values(WINDOWS_CLIENT_FILE_NAMES).flat()
  .filter(name => /^[a-z0-9 -]+\.exe$/i.test(name)).map(name => name.toLowerCase()))]
const windowsQuery = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$env:PSModulePath = Join-Path $PSHOME 'Modules'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$names = @(${exeNames.map(name => "'" + name + "'").join(",")})
$labels = '^(?:豆包|Doubao|Trae CN|TRAE CLI|Traex|WorkBuddy|CodeBuddy|Qoder|ZCode)(?:[\s(._-]|$)'
$rows = [Collections.Generic.List[object]]::new()
function Write-Locations {
  if ($rows.Count) {
    [Console]::WriteLine((ConvertTo-Json -InputObject ($rows.ToArray()) -Compress))
    $rows.Clear()
  }
}
function Add-Location($kind, $label, $value) {
  if ($value -is [string] -and $value -and $rows.Count -lt 512) {
    $rows.Add(@{kind=$kind; name=$label; path=[Environment]::ExpandEnvironmentVariables($value)})
  }
}
Get-Process -Name ($names -replace '\.exe$', '') | ForEach-Object {
  if ($_.Path) { Add-Location 'process' $_.ProcessName $_.Path }
}
Write-Locations
# Avoid the expensive PowerShell registry provider's per-key expansion.
# Use read-only handles and never inspect UninstallString.
foreach ($hive in [Microsoft.Win32.Registry]::CurrentUser, [Microsoft.Win32.Registry]::LocalMachine) {
  foreach ($branch in 'Software','Software\WOW6432Node') {
    $base = "$branch\Microsoft\Windows\CurrentVersion"
    foreach ($name in $names) {
      $key = $null
      try {
        $key = $hive.OpenSubKey("$base\App Paths\$name")
        if ($key) { Add-Location 'registry' $name ($key.GetValue('')) }
      } catch {} finally { if ($key) { $key.Dispose() } }
    }
    $uninstall = $null
    try {
      $uninstall = $hive.OpenSubKey("$base\Uninstall")
      if (!$uninstall) { continue }
      foreach ($id in $uninstall.GetSubKeyNames()) {
        $key = $null
        try {
          $key = $uninstall.OpenSubKey($id)
          if (!$key) { continue }
          $label = $key.GetValue('DisplayName')
          if ($id -eq '268ce9e6-a30b-5890-ad18-d4b3ebba5377') { $label = 'ZCode' }
          if ($label -match $labels) {
            Add-Location 'install' $label ($key.GetValue('InstallLocation'))
            Add-Location 'icon' $label ($key.GetValue('DisplayIcon'))
          }
        } catch {} finally { if ($key) { $key.Dispose() } }
      }
    } catch {} finally { if ($uninstall) { $uninstall.Dispose() } }
  }
}
Write-Locations
# One folder level under Programs covers the vendor groups. Never walk a drive
# or open link arguments. Don't recurse into junctions or redirected UNC folders.
$links = New-Object -ComObject WScript.Shell
if ($links) {
  foreach ($id in 'Programs','CommonPrograms','DesktopDirectory','CommonDesktopDirectory') {
    $folder = [Environment]::GetFolderPath($id)
    if ($folder -notmatch '^[a-z]:\\') { continue }
    $dirs = @($folder)
    if ($id -like '*Programs') {
      $dirs += @(Get-ChildItem -LiteralPath $folder -Directory -Attributes !ReparsePoint | Select-Object -First 160 -ExpandProperty FullName)
    }
    Get-ChildItem -LiteralPath $dirs -Filter '*.lnk' -File -Attributes !ReparsePoint |
      Where-Object { $_.BaseName -match $labels } | Select-Object -First 64 | ForEach-Object {
        Add-Location 'shortcut' $_.BaseName ($links.CreateShortcut($_.FullName).TargetPath)
      }
  }
}
Write-Locations
`

const labels: Record<WindowsPathClient, RegExp> = {
  doubao: /^(豆包|doubao)/i, doubaocli: /^(豆包|doubao)/i,
  traedesktop: /^trae cn/i, trae: /^(trae cli|traex)/i, zcode: /^zcode/i,
  workbuddy: /^(workbuddy|codebuddy)/i, qoder: /^qoder/i,
}

export function localWindowsPath(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]:[\\/]/i.test(value) && !/[\p{Cc}"<>|:*?]/u.test(value.slice(2))
}

/** Treat all Windows metadata as hints. Each client must verify its own layout before use. */
export function windowsClientPaths(rows: unknown, client: WindowsPathClient): string[] {
  if (!Array.isArray(rows)) return []
  const paths = new Map<string, string>()
  const names = WINDOWS_CLIENT_FILE_NAMES[client].map(name => name.toLowerCase())
  for (const source of ['process', 'registry', 'install', 'icon', 'shortcut']) {
    for (const row of rows) {
      if (row?.kind !== source || typeof row.path !== 'string') continue
      const target = source === 'icon' ? row.path.trim().replace(/,\s*-?\d+$/, '') : row.path
      const raw = target.trim().replace(/^"([^"]+)"$/, '$1')
      if (!localWindowsPath(raw)) continue
      let value = path.normalize(raw)
      if (source === 'install' || source === 'icon') {
        if (typeof row.name !== 'string' || !labels[client].test(row.name)) continue
        if (source === 'icon' && !names.includes(path.basename(value).toLowerCase())) value = path.dirname(value)
      } else if (!names.includes(path.basename(value).toLowerCase())) continue
      if (value === path.parse(value).root || paths.has(value.toLowerCase())) continue
      paths.set(value.toLowerCase(), value)
    }
  }
  return [...paths.values()]
}

function queryWindows(): Promise<unknown> {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
  return new Promise(resolve => {
    execFile(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsQuery],
      { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 512 * 1024 }, (_error, stdout) => {
        // Keep complete stages if a redirected shortcut times out or a shell
        // policy blocks a later operation. Never accept partial JSON.
        const rows: unknown[] = []
        for (const line of stdout.split(/\r?\n/)) {
          if (!line.trim()) continue
          try {
            const batch = JSON.parse(line)
            if (Array.isArray(batch)) rows.push(...batch)
          } catch { /* Invalid batch. Other sources remain available. */ }
        }
        resolve(rows)
      })
  })
}

// Settings may request all clients at once. Share one bounded OS query, including
// during refresh, and never retain old results when a new query finds nothing.
export function createWindowsDiscovery(query: () => Promise<unknown>) {
  let expires = 0
  let rows: unknown = []
  let pending: Promise<void> | undefined
  return async (client: WindowsPathClient, force = false): Promise<string[]> => {
    if (!pending && (force || Date.now() >= expires)) {
      pending = Promise.resolve().then(query).catch(() => []).then(value => {
        rows = value
        expires = Date.now() + 30_000
      }).finally(() => { pending = undefined })
    }
    await pending
    return windowsClientPaths(rows, client)
  }
}
const discover = createWindowsDiscovery(queryWindows)
export async function discoverWindowsClientPaths(client: WindowsPathClient, force = false): Promise<string[]> {
  if (process.platform !== 'win32' || !WINDOWS_PATH_CLIENTS.includes(client)) return []
  return discover(client, force)
}
