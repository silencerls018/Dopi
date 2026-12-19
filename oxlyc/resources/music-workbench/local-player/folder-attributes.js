const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const path = require('node:path')

// Dirent doesn't expose Windows hidden/system attributes or drive labels.
// One short-lived helper serves a burst of requests. Input paths are data
// over stdin, never commands. No traversal, profiles or external modules.
const query = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $request = ConvertFrom-Json -InputObject $line
    $result = @{}
    if ($request.labels) {
      foreach ($drive in [IO.DriveInfo]::GetDrives()) {
        try {
          if ($drive.DriveType -in 'Fixed','Removable' -and $drive.IsReady -and $drive.VolumeLabel) {
            $result[$drive.Name.Substring(0,2)] = $drive.VolumeLabel
          }
        } catch {}
      }
    } else {
      $folder = [IO.DirectoryInfo]::new($request.directory)
      foreach ($item in $folder.EnumerateDirectories()) {
        $flags = $item.Attributes
        if ($flags -band [IO.FileAttributes]::ReparsePoint) { $result[$item.Name] = 'link' }
        elseif ($flags -band ([IO.FileAttributes]::Hidden -bor [IO.FileAttributes]::System)) { $result[$item.Name] = 'hidden' }
      }
    }
    [Console]::WriteLine((ConvertTo-Json -InputObject $result -Compress))
  } catch { [Console]::WriteLine('null') }
}
`

function createFolderAttributes() {
  let worker, idle, disabled = process.platform !== 'win32'
  let tail = Promise.resolve()
  function close() {
    clearTimeout(idle)
    const active = worker
    worker = undefined
    active?.finish?.(null)
    active?.child.kill()
  }
  function dispose() {
    disabled = true
    close()
  }
  function open() {
    const exe = path.join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const child = spawn(exe, ['-NoProfile','-NoLogo','-NonInteractive','-Command',query], {
      cwd:path.dirname(exe), windowsHide:true, stdio:['pipe','pipe','ignore'],
    })
    const instance = { child }
    const fail = () => { if (worker === instance) dispose() }
    child.once('error', fail)
    child.once('close', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    const lines = createInterface({ input:child.stdout, crlfDelay:Infinity })
    lines.on('error', fail)
    lines.on('line', line => {
      try { instance.finish?.(JSON.parse(line)) }
      catch { fail() }
    })
    return instance
  }
  function request(data, signal) {
    // Serialize to match exactly one JSON response to each request. A
    // restricted Windows installation falls back to Node for this session.
    tail = tail.then(() => {
      if (disabled || signal?.aborted) return null
      clearTimeout(idle)
      worker ||= open()
      return new Promise(resolve => {
        const timeout = setTimeout(dispose, 3000)
        const active = worker
        active.finish = value => {
          active.finish = null
          clearTimeout(timeout)
          if (!disabled) idle = setTimeout(close, 30000).unref()
          resolve(value)
        }
        active.child.stdin.write(JSON.stringify(data) + '\n')
      })
    }).catch(() => { dispose(); return null })
    return tail
  }
  return {
    driveLabels:async () => await request({ labels:true }) || {},
    read:(directory,signal) => request({ directory },signal),
    dispose,
  }
}

module.exports = { createFolderAttributes }
