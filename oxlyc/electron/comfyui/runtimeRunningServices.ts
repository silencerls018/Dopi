import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export type RunningRuntime = { port: number; pid: number; directory?: string };
let cached: { time: number; rows: RunningRuntime[] } | undefined;
let pending: Promise<RunningRuntime[]> | undefined;
/** Read only listening Python processes when opening environment settings. No drive/installation scan. */
export async function runningRuntimeServices(): Promise<RunningRuntime[]> {
  if (process.platform !== 'win32') return [];
  if (cached && Date.now() - cached.time < 5000) return cached.rows;
  if (pending) return pending;
  pending = (async () => {
    const executable = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const { stdout } = await promisify(execFile)(executable, ['-NoProfile', '-NonInteractive', '-Command', String.raw`
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$processes = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'python%.exe'" | Where-Object { $_.CommandLine -match '(?:^|[\s"\\/])main\.py(?:[\s"]|$)' } | Select-Object -First 64)
$ids = @($processes | Select-Object -ExpandProperty ProcessId)
$rows = @(if ($ids.Count) { Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -in $ids } | Select-Object -First 64 | ForEach-Object {
  $process = $processes | Where-Object ProcessId -eq $_.OwningProcess | Select-Object -First 1
  @{ port=$_.LocalPort; pid=$_.OwningProcess; command=$process.CommandLine }
}})
ConvertTo-Json -InputObject $rows -Compress
`], { windowsHide: true, timeout: 8000, maxBuffer: 512 * 1024 });
    const rows = JSON.parse(stdout) as Array<{ port: number; pid: number; command: string }>;
    const seen = new Set<number>();
    return rows.filter(row => Number.isInteger(row.port) && row.port > 1023 && row.port < 65536 && !seen.has(row.port) && Boolean(seen.add(row.port))).map(row => {
      const args = [...row.command.matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
      const main = args.find(arg => /[\\/]main\.py$/i.test(arg) && path.isAbsolute(arg));
      return { port: row.port, pid: row.pid, directory: main ? path.dirname(main) : undefined };
    });
  })().catch(() => []).then(rows => { cached = { time: Date.now(), rows }; return rows; }).finally(() => { pending = undefined; });
  return pending;
}
