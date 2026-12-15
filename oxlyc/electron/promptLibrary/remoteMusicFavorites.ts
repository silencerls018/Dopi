import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { currentPromptSyncTarget } from './promptSyncTarget'
import { promptSyncAccountStatus } from './promptSyncAccount'
import { promptSyncCachePath, runSyncGit, safeRemoveCheckout } from './promptSyncGit'
import { inheritPromptSyncCredentials } from './promptSyncCredentials'

export const MUSIC_FAVORITES_BRANCH = 'music-favorites'
const branchRef = 'refs/heads/' + MUSIC_FAVORITES_BRANCH
const manifest = 'favorites.json'
const maxManifestBytes = 16 * 1024 * 1024

type LinkBundle = { version: 1; collections: { id: string; name: string }[]; items: unknown[] }
// Shared with the companion store so imports, exports, and Git all use the same whitelist.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { normalizeLinkBundle, mergeLinkBundles } = require('../../resources/music-workbench/favorite-links.js') as {
  normalizeLinkBundle(input: unknown): LinkBundle
  mergeLinkBundles(preferred: LinkBundle, incoming: LinkBundle): { bundle: LinkBundle }
}

type Git = (...args: string[]) => Promise<string>

async function withMusicRepo<T>(remote: string, work: (dir: string, git: Git) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-prompt-sync-'))
  const git: Git = (...args) => runSyncGit(remote, dir, ...args)
  try {
    await git('init', '-q')
    const cache = promptSyncCachePath(remote)
    const config = await fs.stat(path.join(cache, 'config')).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return undefined
    })
    if (config?.isFile()) await inheritPromptSyncCredentials(cache, dir, (cwd, ...args) => runSyncGit(remote, cwd, ...args))
    return await work(dir, git)
  } finally { await safeRemoveCheckout(dir) }
}

async function fetchMusicLinks(git: Git, remote: string): Promise<LinkBundle | undefined> {
  if (!await git('ls-remote', '--heads', remote, branchRef)) return undefined
  await git('fetch', '--depth=1', '--no-tags', '-q', remote, branchRef)
  const entry = await git('ls-tree', 'FETCH_HEAD', '--', manifest)
  if (!/^100644 blob [0-9a-f]+\tfavorites\.json$/i.test(entry)) throw new Error('远端音乐收藏清单无效，请检查同步仓库。')
  const object = 'FETCH_HEAD:' + manifest
  const bytes = Number(await git('cat-file', '-s', object))
  if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxManifestBytes) throw new Error('远端音乐收藏清单大小异常。')
  const content = await git('cat-file', 'blob', object)
  return normalizeLinkBundle(JSON.parse(content))
}

// Import prepends new favorites. A different display order alone is not a remote edit.
function sameRecords(left: unknown[], right: unknown[]): boolean {
  if (left.length !== right.length) return false
  const sorted = (entries: unknown[]) => entries.map(entry => JSON.stringify(entry)).sort()
  const a = sorted(left), b = sorted(right)
  return a.every((value, index) => value === b[index])
}

export async function downloadMusicFavoriteLinks(remote = currentPromptSyncTarget().remote): Promise<LinkBundle> {
  return withMusicRepo(remote, async (_dir, git) => {
    const bundle = await fetchMusicLinks(git, remote)
    if (!bundle) {
      if (promptSyncAccountStatus(remote).readOnly) throw new Error('当前账号仅有读取权限，仓库中还没有音乐收藏。请先用有写入权限的账号同步。')
      throw new Error('此仓库尚未上传音乐收藏。')
    }
    return bundle
  })
}

export async function uploadMusicFavoriteLinks(input: unknown, remote = currentPromptSyncTarget().remote, checkLocal?: () => void) {
  const local = normalizeLinkBundle(input)
  const { readOnly } = promptSyncAccountStatus(remote)
  if (readOnly) return { bundle: await downloadMusicFavoriteLinks(remote), readOnly }
  return withMusicRepo(remote, async (dir, git) => {
    for (let attempt = 0; ; attempt++) {
      const previous = await fetchMusicLinks(git, remote)
      const merged = previous ? mergeLinkBundles(local, previous).bundle : local
      if (previous && sameRecords(previous.collections, merged.collections) && sameRecords(previous.items, merged.items)) {
        return { bundle: previous, readOnly }
      }
      const json = JSON.stringify(merged)
      if (Buffer.byteLength(json) + 1 > maxManifestBytes) throw new Error('音乐收藏清单超过 16 MB，无法上传。')
      // Preserve the remote tree without checking out any user-controlled paths.
      if (previous) await git('reset', '--mixed', '-q', 'FETCH_HEAD')
      await fs.writeFile(path.join(dir, manifest), json + '\n', 'utf8')
      const blob = await git('hash-object', '-w', '--no-filters', '--', manifest)
      await git('update-index', '--add', '--cacheinfo', '100644', blob, manifest)
      await git('-c', 'user.name=Dopi Music Sync', '-c', 'user.email=music-sync@oxlyc.local', 'commit', '-q', '-m', 'Sync music favorite links')
      checkLocal?.()
      try {
        await git('push', '-q', remote, 'HEAD:' + branchRef)
        return { bundle: merged, readOnly }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        if (attempt >= 2 || !/non-fast-forward|fetch first|stale info|cannot lock ref|reference already exists/i.test(detail)) throw error
      }
    }
  })
}
