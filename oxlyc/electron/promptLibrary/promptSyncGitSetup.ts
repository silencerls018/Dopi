import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { shell } from 'electron'

const run = promisify(execFile)

// An already running Electron process retains the PATH from before Git was installed.
export function promptGitExecutable(): string {
  if (process.platform !== 'win32') return 'git'
  const dirs = [...(process.env.PATH || '').split(path.delimiter).map(dir => dir.replace(/^"|"$/g, '')),
    ...[process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .filter((dir): dir is string => Boolean(dir)).map(dir => path.join(dir, 'Git', 'cmd'))]
  return dirs.filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, 'git.exe')).find(file => fs.existsSync(file)) || 'git'
}

export async function hasPromptGit(): Promise<boolean> {
  try {
    const result = await run(promptGitExecutable(), ['--version'], { windowsHide: true, timeout: 5000 })
    return /^git version /i.test(result.stdout)
  } catch { return false }
}

let installing: Promise<boolean> | undefined

async function install(): Promise<boolean> {
  if (await hasPromptGit()) return true
  if (process.platform === 'win32') {
    try {
      await run('winget.exe', ['install', '--id', 'Git.Git', '--exact', '--source', 'winget',
        '--accept-source-agreements', '--accept-package-agreements', '--disable-interactivity'], { windowsHide: true, timeout: 600_000 })
    } catch { /* WinGet may be unavailable or report that Git is already installed. */ }
    if (await hasPromptGit()) return true
  }
  const platform = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux'
  await shell.openExternal('https://git-scm.com/install/' + platform)
  return false
}

export function installPromptGit(): Promise<boolean> {
  return installing ??= install().finally(() => { installing = undefined })
}
