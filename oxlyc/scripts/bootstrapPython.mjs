import { spawnSync } from 'node:child_process'

const VERSION_PROBE = 'import sys; print("%d.%d" % sys.version_info[:2])'

export function pythonLauncherCandidates({ isWin, env = process.env, uvCommand = 'uv' }) {
  const candidates = []
  const explicit = String(env.OXLYC_PYTHON || '').trim()
  if (explicit) candidates.push({ command: explicit, args: [], label: explicit, explicit: true })

  if (isWin) {
    candidates.push(
      { command: 'py', args: ['-3.14'], label: 'py -3.14' },
      { command: 'py', args: [], label: 'py' },
      { command: 'python', args: [], label: 'python' },
    )
  } else {
    candidates.push(
      { command: 'python3', args: [], label: 'python3' },
      { command: 'python', args: [], label: 'python' },
    )
  }

  if (uvCommand) {
    candidates.push({
      command: uvCommand,
      args: ['run', '--no-project', '--python', '3.14', 'python'],
      label: 'uv Python 3.14',
      explicit: uvCommand !== 'uv',
    })
  }
  return candidates
}

export function probePythonLauncher(launcher, spawn = spawnSync) {
  const result = spawn(
    launcher.command,
    [...launcher.args, '-c', VERSION_PROBE],
    { encoding: 'utf8', shell: false, windowsHide: true, timeout: 30_000,
      env: { ...process.env, UV_OFFLINE: '1', UV_PYTHON_DOWNLOADS: 'never' } },
  )
  if (result.status !== 0) return null
  const version = String(result.stdout || '').trim()
  return version === '3.14' ? { ...launcher, version } : null
}

export function findPythonLauncher({
  isWin,
  env = process.env,
  uvCommand = 'uv',
  commandExists,
  spawn = spawnSync,
}) {
  for (const candidate of pythonLauncherCandidates({ isWin, env, uvCommand })) {
    if (!candidate.explicit && !commandExists(candidate.command)) continue
    const resolved = probePythonLauncher(candidate, spawn)
    if (resolved) return resolved
  }
  return undefined
}

export function pythonLauncherArgs(launcher, args) {
  return [...launcher.args, ...args]
}
