import { execFile, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { reloadProcessIds, type HermesProcessRow } from './hermesProcessTree'

/** Windows venv python.exe is a launcher: killing it alone leaves the interpreter alive. */
export function stopOwnedHermesProcess(child: ChildProcess, options: { preserveKanbanWorkers?: boolean } = {}): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return Promise.resolve()
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      if (options.preserveKanbanWorkers) {
        const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        // Return identities only. Never log another process's command line.
        const probe = "$rows = @(Get-CimInstance Win32_Process | ForEach-Object { @{pid=[int]$_.ProcessId; ppid=[int]$_.ParentProcessId; worker=[bool]($_.CommandLine -match '(?i)(?:^|\\s)-q\\s+\"?work kanban task\\s+t_[a-z0-9]+') } }); ConvertTo-Json -InputObject $rows -Compress"
        execFile(shell, ['-NoProfile', '-NonInteractive', '-Command', probe], {windowsHide:true,timeout:10_000}, (probeError, output) => {
          if (probeError) { reject(probeError); return }
          let ids: number[]
          try { ids = reloadProcessIds(child.pid!, JSON.parse(output) as HermesProcessRow[]) }
          catch (error) { reject(error); return }
          if (child.exitCode !== null || child.signalCode !== null) { resolve(); return }
          // Explicit PIDs, no /T: independent leased workers survive a reload.
          execFile(path.join(process.env.SystemRoot || 'C:\\Windows','System32','taskkill.exe'),
            [...ids.flatMap(id => ['/PID',String(id)]),'/F'], {windowsHide:true,timeout:10_000}, error => {
              if (error && child.exitCode === null && child.signalCode === null) reject(error)
              else resolve()
            })
        })
        return
      }
      // Target only the process we spawned, while it still owns its descendants.
      execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10_000 }, (error) => {
          if (error && child.exitCode === null && child.signalCode === null) reject(error)
          else resolve()
        })
      return
    }
    const timer = setTimeout(() => child.kill('SIGKILL'), 3_000)
    child.once('exit', () => { clearTimeout(timer); resolve() })
    child.once('error', (error) => { clearTimeout(timer); reject(error) })
    child.kill()
  })
}
