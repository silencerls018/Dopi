import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type PlatformRuntimeHints = { roots: string[]; directories: string[]; incomplete: boolean };
// No disk-letter assumptions. Shortcuts are inspected, never executed. CIM excludes network/CD drives.
export async function windowsRuntimeHints(): Promise<PlatformRuntimeHints> {
  if (process.platform !== 'win32') return { roots: [], directories: [], incomplete: false };
  const script = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$dirs = [System.Collections.Generic.List[string]]::new()
$shell = New-Object -ComObject WScript.Shell
$places = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('CommonDesktopDirectory'), [Environment]::GetFolderPath('StartMenu'), [Environment]::GetFolderPath('CommonStartMenu'))
foreach ($place in $places) {
  if (!$place) { continue }
  Get-ChildItem -LiteralPath $place -Filter '*.lnk' -File -Recurse -Depth 3 | Where-Object { $_.Name -match 'comfy|simpai|minimax' } | Select-Object -First 40 | ForEach-Object {
    $link = $shell.CreateShortcut($_.FullName)
    if ($link.WorkingDirectory) { $dirs.Add($link.WorkingDirectory) }
    if ($link.TargetPath) { $dirs.Add([IO.Path]::GetDirectoryName($link.TargetPath)) }
  }
}
Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" | ForEach-Object {
  foreach ($match in [regex]::Matches($_.CommandLine, '"([A-Za-z]:\\[^"\r\n]*\\main\.py)"|([A-Za-z]:\\[^\s"]*\\main\.py)')) {
    $entry = if ($match.Groups[1].Success) { $match.Groups[1].Value } else { $match.Groups[2].Value }
    $dirs.Add([IO.Path]::GetDirectoryName($entry))
  }
}
@($dirs | Select-Object -Unique) | ConvertTo-Json -Compress
`;
  const execute = async (command: string): Promise<string[]> => {
    const result = await promisify(execFile)(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 8000, maxBuffer: 1024 ** 2, encoding: 'utf8' });
    const value: unknown = result.stdout.trim() ? JSON.parse(result.stdout.trim()) : [];
    return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && path.isAbsolute(v) && !v.startsWith('\\\\'));
  };
  // A slow/broken shortcut must not discard successfully enumerated drives.
  const [drives, directories] = await Promise.allSettled([
    execute(String.raw`[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3 OR DriveType=2' -ErrorAction Stop | Where-Object { $_.Size -gt 0 } | ForEach-Object { $_.DeviceID + '\' }) | ConvertTo-Json -Compress`),
    execute(script),
  ]);
  return { roots: drives.status === 'fulfilled' ? drives.value : [], directories: directories.status === 'fulfilled' ? directories.value : [],
    incomplete: drives.status === 'rejected' || directories.status === 'rejected' };
}
