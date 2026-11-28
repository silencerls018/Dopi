import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { getSettingsRoot } from '../runtimePaths'
import type { LibraryPrompt } from './promptLibraryTypes'
import { readSharedPromptBundle, type SharedPromptBundle } from './sharedPromptBundle'
import { publishPromptEdit, type PublishedMediaCache } from './promptPublishMedia'
import { planPromptSync } from './promptSyncPlan'
import { currentPromptSyncTarget, PROMPT_SYNC_BRANCH, type PromptSyncTarget } from './promptSyncTarget'
import { syncSharedPrompts } from './userPromptStore'
import { promptSyncGitEnv } from './promptSyncNetwork'
import { inheritPromptSyncCredentials } from './promptSyncCredentials'
import { formatPromptSyncGitError } from './promptSyncGitError'
import { promptGitExecutable } from './promptSyncGitSetup'
import { promptSyncAccountStatus, promptTransferConfig } from './promptSyncAccount'
import type { ReportPromptSyncProgress } from '../shared/promptSyncProgress'

const execFileAsync = promisify(execFile)
const bundleRelative = 'oxlyc/resources/prompt-library/prompts.json'
const mediaRelative = 'oxlyc/resources/prompt-library/media'
let pending: Promise<unknown> | null = null

type RunGit = (root: string, ...args: string[]) => Promise<string>

async function git(remote: string, root: string, ...args: string[]): Promise<string> {
  const transfer = args[0] === 'fetch' || args[0] === 'push'
  const timeout = transfer ? 20 * 60_000 : 300_000
  const auth = transfer ? promptTransferConfig(remote) : { args: [], env: {} }
  try {
    const result = await execFileAsync(promptGitExecutable(), [...auth.args, '-C', root, ...args], {
      encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024,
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

function readLocalLibrary(): { rows: LibraryPrompt[]; signature: string } {
  const file = path.join(getSettingsRoot(), 'prompt-library-user.json')
  const bytes = fs.existsSync(file) ? fs.readFileSync(file) : Buffer.from('[]')
  const rows: unknown = JSON.parse(bytes.toString('utf8'))
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || typeof row.id !== 'string'
    || typeof row.prompt !== 'string' || row.origin !== 'user')) throw new Error('本地提示词库格式异常，未同步。')
  return { rows: rows as LibraryPrompt[], signature: crypto.createHash('sha256').update(bytes).digest('hex') }
}

async function checkoutBranch(target: PromptSyncTarget, runGit: RunGit): Promise<string> {
  const cacheRoot = path.join(getSettingsRoot(), 'prompt-library-git-cache')
  const key = crypto.createHash('sha256').update(target.remote).digest('hex').slice(0, 24)
  const cache = path.join(cacheRoot, key)
  fs.mkdirSync(cacheRoot, { recursive: true })
  if (!fs.existsSync(cache)) await runGit(cacheRoot, 'init', '--bare', '-q', cache)
  const remotes = (await runGit(cache, 'remote')).split(/\r?\n/)
  if (!remotes.includes('origin')) await runGit(cache, 'remote', 'add', 'origin', target.remote)
  else if (await runGit(cache, 'remote', 'get-url', 'origin') !== target.remote) {
    throw new Error('提示词缓存的仓库地址不匹配，未同步。')
  }
  await runGit(cache, 'fetch', '-q', 'origin', `+refs/heads/${target.branch}:refs/heads/${target.branch}`)
  await runGit(cache, 'symbolic-ref', 'HEAD', `refs/heads/${target.branch}`)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-prompt-sync-'))
  try {
    await runGit(cacheRoot, 'clone', '-q', '--shared', cache, root)
    await runGit(root, 'remote', 'set-url', 'origin', target.remote)
    await inheritPromptSyncCredentials(cache, root, runGit)
    await runGit(root, 'checkout', '-q', '-B', 'prompt-sync')
    return root
  } catch (error) { await safeRemoveCheckout(root); throw error }
}

function readRemoteBundle(file: string): SharedPromptBundle {
  if (!fs.existsSync(file)) throw new Error('目标分支没有 Dopi 提示词库清单，请检查仓库地址和分支。')
  const stat = fs.lstatSync(file)
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 10 * 1024 * 1024) throw new Error('远端提示词清单不是有效文件。')
  const mediaRoot = path.join(path.dirname(file), 'media')
  if (fs.existsSync(mediaRoot) && (!fs.lstatSync(mediaRoot).isDirectory() || fs.lstatSync(mediaRoot).isSymbolicLink())) {
    throw new Error('远端媒体目录无效。')
  }
  const bundle = readSharedPromptBundle(file)
  return bundle.schema === 'oxlyc-prompt-bundle/v1'
    ? { schema: 'oxlyc-prompt-bundle/v2', prompts: bundle.prompts.map(item => ({ ...item, cover: null, referenceImages: [] })) }
    : bundle
}

async function safeRemoveCheckout(root: string): Promise<void> {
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

export async function syncOnce(target: PromptSyncTarget,
  runGit: RunGit = (root, ...args) => git(target.remote, root, ...args), onProgress?: ReportPromptSyncProgress, readOnly = false) {
  const report: ReportPromptSyncProgress = progress => { try { onProgress?.(progress) } catch { /* A closed view must not abort a sync. */ } }
  if (target.branch !== PROMPT_SYNC_BRANCH) throw new Error(`提示词只能同步到独立的 ${PROMPT_SYNC_BRANCH} 分支。`)
  report({ phase: 'fetching' })
  const checkout = await checkoutBranch(target, runGit)
  try {
    const local = readLocalLibrary()
    const bundleFile = path.join(checkout, bundleRelative)
    const bundle = readRemoteBundle(bundleFile)
    if (readOnly) {
      report({ phase: 'installing' })
      const pulled = await syncSharedPrompts(bundleFile, undefined,
        (completed, total) => report({ phase: 'installing', completed, total }))
      return { ...pulled, pushed: 0, conflicts: 0, branch: target.branch, remote: target.remote }
    }
    const plan = planPromptSync(local.rows, bundle)
    report({ phase: 'preparing', completed: 0, total: plan.edits.length })
    let pushed = 0
    if (plan.edits.length) {
      const byId = new Map(bundle.prompts.map(item => [item.id, item]))
      const mediaCache: PublishedMediaCache = new Map()
      let completed = 0
      for (const edit of plan.edits) {
        byId.set(edit.id, await publishPromptEdit(edit, getSettingsRoot(), path.dirname(bundleFile), mediaCache))
        report({ phase: 'preparing', completed: ++completed, total: plan.edits.length })
      }
      fs.mkdirSync(path.dirname(bundleFile), { recursive: true })
      fs.writeFileSync(bundleFile, JSON.stringify({ schema: 'oxlyc-prompt-bundle/v2',
        prompts: [...byId.values()].sort((a, b) => a.id.localeCompare(b.id)) }, null, 2) + '\n')
      readSharedPromptBundle(bundleFile)
      await runGit(checkout, 'add', '--', bundleRelative)
      if (fs.existsSync(path.join(checkout, mediaRelative))) await runGit(checkout, 'add', '-A', '--', mediaRelative)
      const changed = await runGit(checkout, 'diff', '--cached', '--name-only')
      if (changed) {
        if (readLocalLibrary().signature !== local.signature) throw new Error('同步期间本地提示词发生变化，请重试；未推送旧版本。')
        await runGit(checkout, '-c', 'user.name=oxlyc Prompt Sync', '-c', 'user.email=prompt-sync@oxlyc.local',
          'commit', '-q', '-m', `Sync shared prompts (${target.branch})`)
        report({ phase: 'uploading' })
        await runGit(checkout, 'push', '-q', 'origin', `HEAD:refs/heads/${target.branch}`)
        pushed = plan.edits.length
      }
    }
    if (readLocalLibrary().signature !== local.signature) throw new Error('同步期间本地提示词发生变化，请重新同步。')
    try {
      report({ phase: 'installing' })
      return { ...await syncSharedPrompts(bundleFile, plan.promotions,
        (completed, total) => report({ phase: 'installing', completed, total })), pushed, conflicts: plan.conflicts,
        branch: target.branch, remote: target.remote }
    } catch (error) {
      if (pushed) throw new Error(`远端已推送 ${pushed} 条，但本地保存失败；请再次同步。${error instanceof Error ? error.message : String(error)}`, { cause: error })
      throw error
    }
  } finally { report({ phase: 'cleanup' }); await safeRemoveCheckout(checkout) }
}

/** A button click is the only entry point. No startup/background publishing. */
export function syncRemotePrompts(onProgress?: ReportPromptSyncProgress): Promise<Awaited<ReturnType<typeof syncOnce>>> {
  if (pending) return Promise.reject(new Error('提示词同步正在进行，请稍候。'))
  const job = (async () => {
    const target = currentPromptSyncTarget()
    const { readOnly } = promptSyncAccountStatus(target.remote)
    for (let attempt = 0; attempt < 3; attempt++) {
      try { return await syncOnce(target, undefined, onProgress, readOnly) }
      catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (attempt === 2 || !/non-fast-forward|fetch first|stale info|failed to push some refs|rejected.*fetch/i.test(message)) throw error
      }
    }
    throw new Error('远端分支持续变化，请稍后重试。')
  })()
  pending = job
  void job.finally(() => { if (pending === job) pending = null }).catch(() => {})
  return job
}

export function promptSyncTargetForUi(): PromptSyncTarget { return currentPromptSyncTarget() }
