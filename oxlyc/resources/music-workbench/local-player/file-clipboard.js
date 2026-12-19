const { execFile } = require('node:child_process')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { fileURLToPath, pathToFileURL } = require('node:url')
const { isAudio, localPath } = require('./library')

// Fixed command. Filenames only ever travel as UTF-8 JSON on stdin/stdout.
// Use the native drop handle and DWORD when reading, not an arbitrary
// serialized clipboard object. Check and clear a completed cut under one lock.
const windowsScript = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$request = ConvertFrom-Json -InputObject ([Console]::In.ReadToEnd())
if ($request.action -eq 'write') {
  Add-Type -AssemblyName System.Windows.Forms
  $files = [Collections.Specialized.StringCollection]::new()
  $files.AddRange([string[]]$request.paths)
  $drop = [Windows.Forms.DataObject]::new()
  $drop.SetFileDropList($files)
  $effect = if ($request.cut) { 2 } else { 1 }
  $drop.SetData('Preferred DropEffect', $false, [IO.MemoryStream]::new([BitConverter]::GetBytes([int]$effect)))
  [Windows.Forms.Clipboard]::SetDataObject($drop, $true, 5, 60)
  [Console]::Write('true')
  exit
}
Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class AudioDrop {
  [DllImport("user32")] static extern bool OpenClipboard(IntPtr hwnd);
  [DllImport("user32")] static extern bool CloseClipboard();
  [DllImport("user32")] static extern bool EmptyClipboard();
  [DllImport("user32")] static extern IntPtr GetClipboardData(uint format);
  [DllImport("user32", CharSet=CharSet.Unicode)] static extern uint RegisterClipboardFormat(string name);
  [DllImport("kernel32")] static extern UIntPtr GlobalSize(IntPtr h);
  [DllImport("kernel32")] static extern IntPtr GlobalLock(IntPtr h);
  [DllImport("kernel32")] static extern bool GlobalUnlock(IntPtr h);
  [DllImport("shell32", CharSet=CharSet.Unicode)]
  static extern uint DragQueryFile(IntPtr drop, uint index, StringBuilder name, uint capacity);

  public string[] paths = new string[0];
  public bool cut;
  public AudioDrop(string[] clear) {
    for (int i = 0; !OpenClipboard(IntPtr.Zero); ++i) {
      if (i == 5) throw new InvalidOperationException();
      System.Threading.Thread.Sleep(60);
    }
    try {
      IntPtr drop = GetClipboardData(15); // CF_HDROP
      if (drop == IntPtr.Zero) return;
      uint count = DragQueryFile(drop, uint.MaxValue, null, 0);
      if (count == 0 || count > 10000) return;
      string[] names = new string[count];
      int total = 0;
      for (uint i = 0; i < count; ++i) {
        uint size = DragQueryFile(drop, i, null, 0);
        if (size == 0 || size > 32767 || (total += (int)size) > 1000000) return;
        StringBuilder name = new StringBuilder((int)size + 1);
        if (DragQueryFile(drop, i, name, size + 1) != size) return;
        names[i] = name.ToString();
      }
      paths = names;
      IntPtr effect = GetClipboardData(RegisterClipboardFormat("Preferred DropEffect"));
      if (effect == IntPtr.Zero || GlobalSize(effect).ToUInt64() < 4) return;
      IntPtr data = GlobalLock(effect);
      if (data == IntPtr.Zero) return;
      try { cut = Marshal.ReadInt32(data) == 2; }
      finally { GlobalUnlock(effect); }
      if (!cut || clear == null || clear.Length != paths.Length) return;
      for (int i = 0; i < clear.Length; ++i) if (clear[i] != paths[i]) return;
      EmptyClipboard();
    } finally { CloseClipboard(); }
  }
}
'@
$drop = [AudioDrop]::new([string[]]$request.paths)
[Console]::Write((ConvertTo-Json -InputObject $drop -Compress))
`

function windowsRequest(run, request) {
  const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32\\WindowsPowerShell\\v1.0\\powershell.exe')
  return new Promise((resolve, reject) => {
    const child = run(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-Command', windowsScript], {
      windowsHide: true, timeout: 10000, maxBuffer: 4 * 1024 * 1024,
    }, (error, stdout) => {
      if (error) return reject(error)
      try { resolve(JSON.parse(stdout)) } catch (error) { reject(error) }
    })
    child.stdin.once('error', reject)
    child.stdin.end(JSON.stringify(request))
  })
}

function valid(paths) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 10000) return false
  let total = 0
  for (const file of paths) {
    if (!localPath(file) || !isAudio(file) || file.split(path.sep).includes('..') ||
        file.length > 32767 || (total += file.length) > 1000000) return false
  }
  return true
}
const same = (a, b) => a.length === b.length && a.every((file, i) => file === b[i])
const empty = () => ({ paths: [], cut: false })
const gnome = 'x-special/gnome-copied-files', uris = 'text/uri-list', mac = 'public.file-url'
const ticket = 'application/x-dopi-audio-ticket'

function readUrls(clipboard, platform) {
  for (const format of platform === 'darwin' ? [mac, uris] : [gnome, uris]) {
    const bytes = clipboard.readBuffer(format)
    if (!bytes?.length) continue
    if (bytes.length > 4 * 1024 * 1024) break
    const lines = bytes.toString('utf8').split(/\r?\n/).filter(line => line && !line.startsWith('#'))
    const mode = format === gnome ? lines.shift() : 'copy'
    if (!['copy', 'cut'].includes(mode) || lines.length > 10000) break
    const paths = lines.map(line => {
      const url = new URL(line)
      if (url.protocol !== 'file:' || url.host || url.search || url.hash) throw new Error('INVALID_URL')
      return fileURLToPath(url)
    })
    return { paths, cut: mode === 'cut' }
  }
  return empty()
}

async function writeSystem(clipboard, entry, platform, run) {
  const { paths, cut } = entry
  try {
    if (platform === 'win32') return await windowsRequest(run, { action: 'write', ...entry }) === true
    if (platform === 'darwin' && (cut || paths.length !== 1)) return false
    const urls = paths.map(file => pathToFileURL(file).href)
    const body = cut ? 'cut\n' + urls.join('\n') : urls.join('\r\n')
    clipboard.writeBuffer(platform === 'darwin' ? mac : cut ? gnome : uris, Buffer.from(body))
    return true
  } catch { return false }
}

// Folder paste is handled by the system file manager. Keep the player's
// local fallback, paste and cut cleanup strictly limited to audio files.
function writeFolderClipboard(clipboard, folder, cut, { platform = process.platform, run = execFile } = {}) {
  if (!localPath(folder) || folder.split(/[\\/]/).includes('..') || folder.length > 32767) return false
  return writeSystem(clipboard, { paths: [folder], cut: cut === true }, platform, run)
}

function createFileClipboard(clipboard, { platform = process.platform, run = execFile } = {}) {
  let local
  async function write(paths, cut) {
    if (!valid(paths)) throw new Error('INVALID_AUDIO')
    local = null
    const entry = { paths: [...paths], cut: cut === true }
    if (await writeSystem(clipboard,entry,platform,run)) return true
    // An opaque token expires the fallback when another app replaces the clipboard.
    local = entry
    try {
      const token = Buffer.from(randomUUID())
      clipboard.writeBuffer(ticket, token)
      local.token = token
    } catch { /* System clipboard entirely unavailable. */ }
    return false
  }

  async function read() {
    try {
      if (local && (!local.token || local.token.equals(clipboard.readBuffer(ticket) || Buffer.alloc(0)))) {
        return { paths: [...local.paths], cut: local.cut }
      }
      local = null
      const entry = platform === 'win32' ? await windowsRequest(run, { action: 'read' }) : readUrls(clipboard, platform)
      if (valid(entry?.paths)) return { paths: entry.paths, cut: entry.cut === true }
    } catch { /* Clipboard busy, unavailable or not a file list. */ }
    return empty()
  }

  async function clearCut(paths) {
    if (!valid(paths)) return
    if (local) {
      if (local.cut && same(local.paths, paths)) local = null
      return
    }
    try {
      if (platform === 'win32') await windowsRequest(run, { action: 'clear', paths })
      else {
        const current = readUrls(clipboard, platform)
        if (current.cut && same(current.paths, paths)) clipboard.clear()
      }
    } catch { /* A completed move must not be reported as failed if cleanup was denied. */ }
  }
  // Ctrl+V may arrive before the copy helper exits. Preserve input order.
  let pending = Promise.resolve()
  const serial = operation => (...args) => {
    const next = pending.then(() => operation(...args))
    pending = next.catch(() => {})
    return next
  }
  return { write: serial(write), read: serial(read), clearCut: serial(clearCut) }
}

module.exports = { createFileClipboard, writeFolderClipboard }
