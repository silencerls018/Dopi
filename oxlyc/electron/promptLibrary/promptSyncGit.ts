import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { getSettingsRoot } from '../runtimePaths'
import { promptTransferConfig } from './promptSyncAccount'
import { promptSyncGitEnv } from './promptSyncNetwork'
import { formatPromptSyncGitError } from './promptSyncGitError'
import { promptGitExecutable } from './promptSyncGitSetup'

const execFileAsync = promisify(execFile)

export async function runSyncGit(remote: string, root: string, ...args: string[]): Promise<string> {
  const transfer = ['fetch', 'push', 'ls-remote'].includes(args[0])
  const timeout = transfer ? 20 * 60_000 : 300_000
  const auth = transfer ? await promptTransferConfig(remote) : { args: [], env: {} }
  try {
    const result = await execFileAsync(promptGitExecutable(), [...auth.args, '-C', root, ...args], {
      encoding: 'utf8', windowsHide: true, timeout, maxBuffer: args[0] === 'cat-file' ? 16 * 1024 * 1024 : 4 * 1024 * 1024,
      env: { ...promptSyncGitEnv(remote), ...auth.env },
    })
    return result.stdout.trim()
  } catch (error) {
    const problem = error as NodeJS.ErrnoException & { stderr?: string; killed?: boolean; signal?: string }
    if (problem.code === 'ENOENT') throw new Error('未找到 Git，请点击「安装 Git」。', { cause: error })
    if (problem.killed && problem.signal === 'SIGTERM') {
      throw new Error(`Git ${args[0]} 超过 ${timeout / 60_000} 分钟，连接过慢或已中断；请稍后重试。`, { cause: error })
    }
    // eslint-disable-next-line preserve-caught-error -- Raw Git errors can contain credentials; keep only diagnostic metadata.
    throw new Error(formatPromptSyncGitError(args[0], String(problem.stderr || problem.code || '')), { cause: { code: problem.code, signal: problem.signal } })
  }
}

export function promptSyncCachePath(remote: string): string {
  const key = crypto.createHash('sha256').update(remote).digest('hex').slice(0, 24)
  return path.join(getSettingsRoot(), 'prompt-library-git-cache', key)
}

export async function safeRemoveCheckout(root: string): Promise<void> {
  const parent = path.resolve(os.tmpdir())
  if (path.dirname(path.resolve(root)) !== parent || !path.basename(root).startsWith('oxlyc-prompt-sync-')) return
  const remove = () => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  try { await remove() }
  catch (error) {
    // Windows can keep a recently used Git checkout locked after Git exits.
    // Cleanup must never turn an already committed/pushed sync into a failure.
    console.warn('[prompt-sync] 临时目录清理延后重试：', (error as NodeJS.ErrnoException).code ?? 'unknown')
    const retry = setTimeout(() => {
      void remove().catch(later => console.warn('[prompt-sync] 临时目录清理仍未完成：', (later as NodeJS.ErrnoException).code ?? 'unknown'))
    }, 10_000)
    retry.unref?.()
  }
}
