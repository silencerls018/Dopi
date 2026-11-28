import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { matchesLaunch, type LaunchSpec } from './runtimeLauncher';

export type RuntimeProcess = { ProcessId: number; ParentProcessId: number; ExecutablePath: string; CommandLine: string; CreationDate: string };
const executableKey = (file: string) => { try { return fs.realpathSync(file).toLowerCase(); } catch { return path.win32.normalize(file).toLowerCase(); } };
export function selectRuntimeProcess(spec: LaunchSpec, listenerPid: number, processes: RuntimeProcess[]): RuntimeProcess | null {
  const byId = new Map(processes.map(item => [item.ProcessId, item]));
  let current = byId.get(listenerPid), selected: RuntimeProcess | null = null;
  const seen = new Set<number>();
  while (current && !seen.has(current.ProcessId) && seen.size < 5) {
    seen.add(current.ProcessId);
    const args = [...(current.CommandLine || '').matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
    if (!current.CreationDate || !matchesLaunch(spec, args.slice(1))) break;
    // A venv's listening process can be the base Python; its verified parent is the selected venv.
    if (current.ExecutablePath && [spec.python, spec.executable].some(file => file && executableKey(current!.ExecutablePath) === executableKey(file))) selected = current;
    current = byId.get(current.ParentProcessId);
  }
  return selected;
}
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
async function run(script: string, env: NodeJS.ProcessEnv = {}) {
  return promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 ** 2, encoding: 'utf8', env: { ...process.env, ...env } });
}
export async function inspectRuntimeProcess(spec: LaunchSpec): Promise<{ process: RuntimeProcess; listener: RuntimeProcess }> {
  if (process.platform !== 'win32') throw new Error('此平台请在启动 ComfyUI 的终端停止服务');
  const result = await run(String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$listeners = @(Get-NetTCPConnection -LocalPort ([int]$env:OXLYC_STOP_PORT) -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
$rows = @(Get-CimInstance Win32_Process -Filter "Name='python.exe' OR Name='pythonw.exe'" | Select-Object ProcessId,ParentProcessId,ExecutablePath,CommandLine,@{n='CreationDate';e={$_.CreationDate.ToUniversalTime().ToString('o')}})
@{ listeners=$listeners; processes=$rows } | ConvertTo-Json -Depth 4 -Compress
`, { OXLYC_STOP_PORT: String(spec.port) });
  const value = JSON.parse(result.stdout) as { listeners: number[]; processes: RuntimeProcess[] };
  if (value.listeners.length !== 1) throw new Error('无法唯一确认此服务的进程，未停止任何进程');
  const selected = selectRuntimeProcess(spec, value.listeners[0], value.processes);
  const listener = value.processes.find(item => item.ProcessId === value.listeners[0]);
  if (!selected || !listener) throw new Error('此服务进程与 Dopi 启动记录不一致，未停止任何进程');
  return { process: selected, listener };
}
export async function terminateRuntimeProcess(identity: Awaited<ReturnType<typeof inspectRuntimeProcess>>): Promise<void> {
  await run(String.raw`
$ErrorActionPreference = 'Stop'
$expected = $env:OXLYC_STOP_IDENTITY | ConvertFrom-Json
foreach ($item in @($expected.process, $expected.listener)) {
  $actual = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$item.ProcessId)
  if (!$actual -or $actual.CreationDate.ToUniversalTime().ToString('o') -cne $item.CreationDate -or $actual.ExecutablePath -ine $item.ExecutablePath -or $actual.CommandLine -cne $item.CommandLine) { throw '服务进程已经变化，已取消停止' }
}
& (Join-Path $env:SystemRoot 'System32\taskkill.exe') /PID ([string]$expected.process.ProcessId) /T /F | Out-Null
if ($LASTEXITCODE -ne 0) { throw '停止服务失败，请重新检测后重试' }
`, { OXLYC_STOP_IDENTITY: JSON.stringify(identity) });
}
