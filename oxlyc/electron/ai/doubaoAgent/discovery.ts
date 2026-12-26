import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { supportsDoubaoDesktop } from '../../shared/canvasClientSetup';
import { readClientPath } from '../clientDiscovery/clientPaths';
import { discoverWindowsClientPaths, localWindowsPath } from '../clientDiscovery/windowsClients';
import type { DoubaoLocation } from './runtime';

// Never start an executable to identify it. Pass paths as data, including those
// found in per-user registry entries or shortcuts with spaces and quotes.
const publisherCheck = [
  "$ErrorActionPreference = 'Stop'",
  "$env:PSModulePath = Join-Path $PSHOME 'Modules'",
  '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
  '$file = $env:DOPI_DOUBAO_EXE',
  '$info = [System.Diagnostics.FileVersionInfo]::GetVersionInfo($file)',
  "if ($info.ProductName -ne 'Doubao' -or $info.OriginalFilename -notin @('samantha.exe','Doubao.exe')) { exit 1 }",
  '$sig = Get-AuthenticodeSignature -LiteralPath $file',
  "if ($sig.Status -ne 'Valid') { exit 2 }",
  '$sig.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false)',
].join('\n');

function trustedDesktop(file: string): Promise<boolean> {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  return new Promise(resolve => {
    execFile(shell, ['-NoProfile', '-NoLogo', '-NonInteractive', '-Command', publisherCheck], {
      env: { ...process.env, DOPI_DOUBAO_EXE: file }, encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 4096,
    }, (error, stdout) => resolve(!error && stdout.trim() === '北京春田知韵科技有限公司'));
  });
}

const verified = new Map<string, Promise<boolean>>();
async function inspectDesktop(file: string): Promise<string | null> {
  try {
    const exe = await realpath(file);
    if (!localWindowsPath(exe) || path.basename(exe).toLowerCase() !== 'doubao.exe') return null;
    const dir = path.dirname(exe);
    const files = await Promise.all([exe, path.join(dir, 'Doubao.dll'), path.join(dir, 'resources.pak')].map(name => stat(name)));
    if (files.some(info => !info.isFile() || !info.size)) return null;
    // Cache signature checks only while these same files exist. Never cache a
    // chosen path, since users may relocate, replace, or deselect the desktop.
    const key = JSON.stringify([exe, ...files.map(f => [f.ino, f.size, f.ctimeMs, f.mtimeMs])]);
    let check = verified.get(key);
    if (!check) {
      if (verified.size >= 8) verified.clear();
      check = trustedDesktop(exe);
      verified.set(key, check);
    }
    if (await check) return exe;
    verified.delete(key);
  } catch { /* Gone, inaccessible or incomplete installation. */ }
  return null;
}

function candidates(hint: string) {
  if (!localWindowsPath(hint)) return [];
  // The Start menu can point to Application/Doubao.exe, the update launcher.
  // Only its app/Doubao.exe sibling can receive our Chromium connection flags.
  if (path.basename(hint).toLowerCase() === 'doubao.exe') return [hint, path.join(path.dirname(hint), 'app', 'Doubao.exe')];
  return [path.join(hint, 'Doubao.exe'), path.join(hint, 'app', 'Doubao.exe'), path.join(hint, 'Application', 'app', 'Doubao.exe')];
}

async function firstValid(hints: string[], seen: Set<string>) {
  for (const hint of hints) {
    for (const file of candidates(hint)) {
      if (seen.has(file.toLowerCase())) continue;
      seen.add(file.toLowerCase());
      const executablePath = await inspectDesktop(file);
      if (executablePath) return executablePath;
    }
  }
  return null;
}

export async function validateDoubaoExecutable(file: string): Promise<string | null> {
  if (!supportsDoubaoDesktop(process.platform) || !localWindowsPath(file) || path.basename(file).toLowerCase() !== 'doubao.exe') return null;
  if (!await stat(file).then(info => info.isFile(), () => false)) return null;
  return firstValid([file], new Set());
}

export async function findDoubaoLocation(force: boolean): Promise<DoubaoLocation | null> {
  const local = process.env.LOCALAPPDATA;
  if (!supportsDoubaoDesktop(process.platform) || !localWindowsPath(local)) return null;
  // User profiles belong to the Windows user, regardless of installation drive.
  const root = path.join(local, 'Doubao'), dataDir = path.join(root, 'User Data');
  const manual = readClientPath('doubao');
  const seen = new Set<string>();
  const selected = manual && await firstValid([manual], seen);
  if (selected) return { executablePath: selected, dataDir };
  const hints = await discoverWindowsClientPaths('doubao', force).catch(() => []);
  const executablePath = await firstValid([...hints, root], seen);
  return executablePath ? { executablePath, dataDir } : null;
}
