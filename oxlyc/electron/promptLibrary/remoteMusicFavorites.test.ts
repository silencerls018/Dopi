import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }))
import { MUSIC_FAVORITES_BRANCH, downloadMusicFavoriteLinks, uploadMusicFavoriteLinks } from './remoteMusicFavorites'
import * as targets from './promptSyncTarget'
import * as accounts from './promptSyncAccount'

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], {
  encoding: 'utf8', windowsHide: true,
}).trim()
const bundle = (id: string) => ({ version: 1, collections: [{ id: 'default', name: '默认收藏' }],
  items: [{ collectionId: 'default', createdAt: '2026-10-14T08:00:00.000Z', track: {
    provider: 'chosic', id, title: id, audioUrl: 'https://www.chosic.com/wp-content/uploads/' + id + '.mp3',
  } }] })
let root: string
let remote: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-address-sync-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  remote = path.join(root, 'remote.git')
  git(root, 'init', '-q', '--bare', remote)
  vi.spyOn(targets, 'currentPromptSyncTarget').mockReturnValue({ remote, branch: 'prompt-library' })
  vi.spyOn(accounts, 'promptSyncAccountStatus').mockReturnValue({ username: null, readOnly: false })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
})

it('round-trips links only, preserving prompt branch and merging simultaneous uploads', async () => {
  git(root, 'init', '-q')
  fs.writeFileSync(path.join(root, 'prompts.json'), '{"prompts":[]}')
  git(root, 'add', 'prompts.json')
  git(root, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'prompts')
  git(root, 'push', '-q', remote, 'HEAD:refs/heads/prompt-library')
  const promptsHead = git(root, 'rev-parse', 'HEAD')
  await expect(downloadMusicFavoriteLinks()).rejects.toThrow('尚未上传')
  const written = await Promise.all([uploadMusicFavoriteLinks(bundle('piano')), uploadMusicFavoriteLinks(bundle('strings'))])
  expect(written.some(result => !result.readOnly && result.bundle.items.length === 2)).toBe(true)
  const head = git(remote, 'rev-parse', MUSIC_FAVORITES_BRANCH)
  const result = await downloadMusicFavoriteLinks()
  expect(result.items).toHaveLength(2)
  expect(result.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ track: expect.objectContaining({ id: 'piano' }) }),
    expect.objectContaining({ track: expect.objectContaining({ id: 'strings' }) }),
  ]))
  await uploadMusicFavoriteLinks({ ...result, items: [...result.items].reverse() })
  expect(git(remote, 'rev-parse', MUSIC_FAVORITES_BRANCH)).toBe(head)
  expect(git(remote, 'rev-parse', 'prompt-library')).toBe(promptsHead)
  expect(git(remote, 'ls-tree', '-r', '--name-only', MUSIC_FAVORITES_BRANCH)).toBe('favorites.json')
}, 60_000)

it('honors a read-only login and leaves the remote unchanged', async () => {
  vi.mocked(accounts.promptSyncAccountStatus).mockReturnValue({ username: 'reader', readOnly: true })
  await expect(uploadMusicFavoriteLinks(bundle('reader-local'))).rejects.toThrow('仅有读取权限')
  expect(git(remote, 'for-each-ref')).toBe('')
  vi.mocked(accounts.promptSyncAccountStatus).mockReturnValue({ username: 'owner', readOnly: false })
  const initial = await uploadMusicFavoriteLinks(bundle('piano'))
  const head = git(remote, 'rev-parse', MUSIC_FAVORITES_BRANCH)
  vi.mocked(accounts.promptSyncAccountStatus).mockReturnValue({ username: 'reader', readOnly: true })
  expect(await uploadMusicFavoriteLinks(bundle('reader-local'))).toEqual({ bundle: initial.bundle, readOnly: true })
  expect(git(remote, 'rev-parse', MUSIC_FAVORITES_BRANCH)).toBe(head)
}, 30_000)

it('leaves the remote unchanged if local favorites were edited before push', async () => {
  await expect(uploadMusicFavoriteLinks(bundle('piano'), remote, () => { throw new Error('本地收藏已更改') }))
    .rejects.toThrow('本地收藏已更改')
  expect(git(remote, 'for-each-ref')).toBe('')
}, 30_000)
