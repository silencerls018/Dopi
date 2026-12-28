import { execFile } from 'node:child_process';
import path from 'node:path';

/** Used only if taskkill fails. Pin process handles before stopping anything so recycled PIDs cannot select another process. */
export function confirmWindowsTreeStop(rootPid: number, requestedAt: number, execute: typeof execFile): Promise<void> {
  const script = `
$ErrorActionPreference = 'Stop'
$rootId = ${rootPid}
$until = [DateTimeOffset]::FromUnixTimeMilliseconds(${requestedAt + 1}).UtcDateTime
$columns = 'ProcessId','ParentProcessId','CreationDate'
$rows = @(Get-CimInstance Win32_Process -Property $columns)
$root = $rows | Where-Object ProcessId -eq $rootId
if (!$root) {
  if ($rows | Where-Object ParentProcessId -eq $rootId) { throw 'Cannot verify descendants of an exited process' }
  exit 0
}
if ($root.ParentProcessId -ne ${process.pid} -or $root.CreationDate.ToUniversalTime() -gt $until) { throw 'Root identity changed' }
$owned = @{}
$handles = [Collections.Generic.List[Diagnostics.Process]]::new()
$queue = [Collections.Queue]::new()
$queue.Enqueue($root)
try {
  while ($queue.Count) {
    $row = $queue.Dequeue()
    $id = [int]$row.ProcessId
    if ($owned.ContainsKey($id)) { continue }
    $start = $row.CreationDate.ToUniversalTime()
    $owned[$id] = $start
    foreach ($child in $rows) {
      if ($child.ParentProcessId -eq $id -and $child.CreationDate.ToUniversalTime() -ge $start) { $queue.Enqueue($child) }
    }
    try { $p = [Diagnostics.Process]::GetProcessById($id) } catch [ArgumentException] { continue }
    try {
      $null = $p.Handle
      # CIM creation times have microsecond precision.
      if ([Math]::Abs(($p.StartTime.ToUniversalTime() - $start).Ticks) -ge 10) { throw 'Process identity changed' }
      $handles.Add($p)
    } catch { $p.Dispose(); if (Get-Process -Id $id -ErrorAction SilentlyContinue) { throw } }
  }
  foreach ($p in $handles) {
    try { if (!$p.HasExited) { $p.Kill() } } catch { if (!$p.HasExited) { throw } }
    if (!$p.WaitForExit(1500)) { throw 'Process still running' }
  }
  foreach ($row in (Get-CimInstance Win32_Process -Property $columns)) {
    if ($owned.ContainsKey([int]$row.ProcessId) -and $owned[[int]$row.ProcessId] -eq $row.CreationDate.ToUniversalTime()) { throw 'Process still present' }
    $parentStart = $owned[[int]$row.ParentProcessId]
    if ($null -ne $parentStart -and $row.CreationDate.ToUniversalTime() -ge $parentStart) { throw 'Unconfirmed descendant' }
  }
} finally { foreach ($p in $handles) { $p.Dispose() } }`;
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    // Unlike taskkill, this fallback reads two process snapshots. Budget for
    // both on a busy machine, plus shell startup and waiting for owned exits.
    execute(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 20_000 }, error => error ? reject(error) : resolve());
  });
}
