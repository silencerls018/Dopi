import { execFile } from 'node:child_process';

let cached: string[] = [];
let checkedAt = 0;
let pending: Promise<string[]> | undefined;
export function discoveredQoderPaths(): string[] { return cached; }

/** Read running processes and Windows installation records, without launching Qoder. */
export function discoverQoderPaths(force = false): Promise<string[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  if (pending) return pending;
  if (!force && Date.now() - checkedAt < 60000) return Promise.resolve(cached);
  const script = `
$found = @()
Get-Process -Name Qoder,"Qoder CN",qodercli -ErrorAction SilentlyContinue | ForEach-Object { if ($_.Path) { $found += $_.Path } }
$roots = @('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*')
Get-ItemProperty -Path $roots -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Qoder' } | ForEach-Object { if ($_.InstallLocation) { $found += $_.InstallLocation }; if ($_.DisplayIcon) { $found += $_.DisplayIcon } }
Get-Command Qoder.exe,"Qoder CN.exe",qodercli.exe -ErrorAction SilentlyContinue | ForEach-Object { $found += $_.Source }
ConvertTo-Json -Compress -InputObject @($found | Select-Object -Unique)
`;
  pending = new Promise<string[]>(resolve => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new();' + script],
    { windowsHide: true, timeout: 5000, encoding: 'utf8', maxBuffer: 256 * 1024 }, (error, stdout) => {
      checkedAt = Date.now();
      if (!error) {
        try {
          const values: unknown = JSON.parse(stdout);
          if (Array.isArray(values)) cached = values.filter((p): p is string => typeof p === 'string' && !!p.trim())
            .map(p => p.trim().replace(/,\s*-?\d+$/, '').replace(/^"|"$/g, ''));
        } catch { /* Default paths and the manual picker remain available. */ }
      }
      resolve(cached);
    });
  }).finally(() => { pending = undefined; });
  return pending;
}
