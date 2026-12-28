import { execFile } from 'node:child_process'
import path from 'node:path'

export type MediaBusyNotice = { error: 'file-busy'; operation: 'rename' | 'move'; app?: string }

// Ask Restart Manager about this file only. The path is data, never PowerShell
// source. Do not stop applications, enumerate their arguments or release locks.
const windowsQuery = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class FileUsers {
    [StructLayout(LayoutKind.Sequential)]
    public struct ProcessKey { public int pid; public System.Runtime.InteropServices.ComTypes.FILETIME created; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    public struct Entry {
        public ProcessKey proc;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string app;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string service;
        public int type;
        public uint status, session;
        [MarshalAs(UnmanagedType.Bool)] public bool restartable;
    }
    [DllImport("rstrtmgr", CharSet=CharSet.Unicode)]
    static extern int RmStartSession(out uint session, uint flags, StringBuilder key);
    [DllImport("rstrtmgr", CharSet=CharSet.Unicode)]
    static extern int RmRegisterResources(uint session, uint files, string[] paths, uint apps, IntPtr processes, uint services, IntPtr names);
    [DllImport("rstrtmgr")]
    static extern int RmGetList(uint session, out uint needed, ref uint count, [Out] Entry[] entries, ref uint reason);
    [DllImport("rstrtmgr")]
    static extern int RmEndSession(uint session);

    public static void Query(string file) {
        uint session, needed, count = 16, reason = 0;
        if (RmStartSession(out session, 0, new StringBuilder(33)) != 0) return;
        try {
            if (RmRegisterResources(session, 1, new[]{file}, 0, IntPtr.Zero, 0, IntPtr.Zero) != 0) return;
            var rows = new Entry[count];
            if (RmGetList(session, out needed, ref count, rows, ref reason) != 0) return;
            for (int i=0; i<count; i++) {
                var key = rows[i].proc;
                using (var process = System.Diagnostics.Process.GetProcessById(key.pid)) {
                    long created = ((long)key.created.dwHighDateTime << 32) | (uint)key.created.dwLowDateTime;
                    if (created == process.StartTime.ToFileTimeUtc()) Console.WriteLine(process.ProcessName);
                }
            }
        } finally { RmEndSession(session); }
    }
}
'@
[FileUsers]::Query($env:DOPI_BUSY_FILE)
`

// Keep other files in a mass rename from spawning a process per error.
let active: { file: string; result: Promise<string | undefined> } | undefined

function fileUser(file: string): Promise<string | undefined> {
  if (active) return active.file === file ? active.result : Promise.resolve(undefined)
  const windows = process.platform === 'win32'
  const tool = windows
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
    : process.platform === 'darwin' ? '/usr/sbin/lsof' : '/usr/bin/lsof'
  const args = windows ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsQuery]
    : ['-nP', '+c', '0', '-Fc', '--', file]
  const result = new Promise<string | undefined>(resolve => {
    execFile(tool, args, {
      windowsHide: true, timeout: 2000, maxBuffer: 8192, encoding: 'utf8',
      env: windows ? { ...process.env, DOPI_BUSY_FILE: file } : process.env,
    }, (error, stdout) => {
      if (error) return resolve(undefined)
      const lines = stdout.trim().split(/\r?\n/)
      const names = new Set(windows ? lines : lines.filter(line => line.startsWith('c')).map(line => line.slice(1)))
      const [name] = names
      // Do not guess the blocker if more than one program has the file open.
      resolve(names.size === 1 && name && /^[\p{L}\p{N} ._()+-]{1,24}$/u.test(name) ? name : undefined)
    })
  }).finally(() => { active = undefined })
  active = { file, result }
  return result
}

export async function mediaBusyNotice(error: unknown, moving: boolean): Promise<MediaBusyNotice> {
  const failure = error as NodeJS.ErrnoException
  if (failure?.code !== 'EBUSY') throw error
  const operation = failure.syscall !== 'rename' && (moving || failure.syscall === 'unlink') ? 'move' : 'rename'
  const file = failure.path
  const app = file && path.isAbsolute(file) ? await fileUser(file).catch(() => undefined) : undefined
  return { error: 'file-busy', operation, ...(app && { app }) }
}
