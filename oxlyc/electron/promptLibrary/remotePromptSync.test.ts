import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd(), isPackaged: false } }))
import { syncOnce, syncRemotePrompts } from './remotePromptSync'
import { resetUserPromptCache, updateUserPrompt } from './userPromptStore'
import { defaultPromptSyncTarget, validatePromptSyncRemote } from './promptSyncTarget'

let root: string
let remote: string
let seed: string
let settings: string
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, ...args], {
  encoding: 'utf8', windowsHide: true,
}).trim()
const bundlePath = (cwd: string) => path.join(cwd, 'oxlyc/resources/prompt-library/prompts.json')
const empty = { schema: 'oxlyc-prompt-bundle/v2', prompts: [] }
const localRow = { id: 'user-new', title: '本地新增', prompt: '本地正文', promptType: 'image',
  mediaType: 'image', mediaUrl: '', origin: 'user', source: '我的', sourceId: 'user', sourceUrl: '', tags: [] }

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-bidir-test-'))
  settings = path.join(root, 'settings')
  fs.mkdirSync(settings)
  process.env.OXLYC_SETTINGS_DIR = settings
  remote = path.join(root, 'remote.git')
  seed = path.join(root, 'seed')
  fs.mkdirSync(seed)
  git(root, 'init', '--bare', '-q', remote)
  git(seed, 'init', '-q')
  git(seed, 'config', 'user.name', 'Test')
  git(seed, 'config', 'user.email', 'test@example.invalid')
  fs.mkdirSync(path.dirname(bundlePath(seed)), { recursive: true })
  fs.writeFileSync(bundlePath(seed), JSON.stringify(empty))
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'seed')
  git(seed, 'branch', '-M', 'V4')
  git(seed, 'remote', 'add', 'origin', remote)
  git(seed, 'push', '-q', '-u', 'origin', 'V4')
  git(seed, 'switch', '-q', '-c', 'prompt-library')
  git(seed, 'push', '-q', '-u', 'origin', 'prompt-library')
  resetUserPromptCache()
})
afterEach(() => {
  resetUserPromptCache()
  delete process.env.OXLYC_SETTINGS_DIR
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
})

it('requires a credential-free HTTPS repository address', () => {
  expect(validatePromptSyncRemote('https://github.com/silencerls018/oxlyc-prompts.git')).toBe('https://github.com/silencerls018/oxlyc-prompts.git')
  for (const url of ['http://cnb.cool/team/repo.git', 'https://user:secret@cnb.cool/team/repo.git', 'https://cnb.cool/team/repo.git?token=secret']) {
    expect(() => validatePromptSyncRemote(url)).toThrow()
  }
})

it('rejects a stale target before contacting Git', async () => {
  const progress = vi.fn()
  await expect(syncRemotePrompts(progress, 'https://example.com/stale.git')).rejects.toThrow('同步仓库已更改')
  expect(progress).not.toHaveBeenCalled()
})

it('caches the prompt branch and clones locally without a promisor checkout', async () => {
  const fetched: string[][] = []
  const cloned: string[][] = []
  const runGit = async (cwd: string, ...args: string[]) => {
    if (args[0] === 'fetch') fetched.push(args)
    if (args[0] === 'clone') cloned.push(args)
    return git(cwd, ...args)
  }
  const result = await syncOnce({ remote, branch: 'prompt-library' }, runGit)
  expect(result.branch).toBe('prompt-library')
  expect(fetched).toEqual([['fetch', '-q', 'origin', '+refs/heads/prompt-library:refs/heads/prompt-library']])
  expect(cloned[0].slice(0, 3)).toEqual(['clone', '-q', '--shared'])
  const cacheRoot = path.join(settings, 'prompt-library-git-cache')
  expect(fs.readdirSync(cacheRoot)).toHaveLength(1)
  expect(git(path.join(cacheRoot, fs.readdirSync(cacheRoot)[0]), 'rev-parse', 'refs/heads/prompt-library'))
    .toBe(git(remote, 'rev-parse', 'refs/heads/prompt-library'))
})

it('uses the independent prompt branch by default and rejects a code branch', async () => {
  expect(defaultPromptSyncTarget().branch).toBe('prompt-library')
  await expect(syncOnce({ remote, branch: 'V4' })).rejects.toThrow('prompt-library')
})

it('does not upload stale content when an edit occurs during asynchronous preparation', async () => {
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const before = git(remote, 'rev-parse', 'refs/heads/prompt-library')
  await expect(syncOnce({ remote, branch: 'prompt-library' }, undefined, progress => {
    if (progress.phase === 'preparing' && progress.completed === 1) updateUserPrompt(localRow.id, { prompt: 'new in-flight edit' })
  })).rejects.toThrow('未推送旧版本')
  expect(git(remote, 'rev-parse', 'refs/heads/prompt-library')).toBe(before)
  expect(JSON.parse(fs.readFileSync(path.join(settings, 'prompt-library-user.json'), 'utf8'))[0].prompt).toBe('new in-flight edit')
}, 30_000)

it('uses the cache credential helper chain for the temporary push repository', async () => {
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const helperKey = 'credential.https://cnb.cool.helper'
  const helper = '!echo test-helper'
  let pushChecked = false
  const runGit = async (cwd: string, ...args: string[]) => {
    if (args[0] === 'fetch') {
      git(cwd, 'config', '--local', '--add', helperKey, '')
      git(cwd, 'config', '--local', '--add', helperKey, helper)
      git(cwd, 'config', '--local', 'credential.https://cnb.cool.useHttpPath', 'true')
      git(cwd, 'config', '--local', 'credential.password', 'test-do-not-copy')
      git(cwd, 'config', '--local', 'user.name', 'Cache-only user')
    }
    if (args[0] === 'push') {
      const localConfig = git(cwd, 'config', '--local', '--null', '--list')
      expect(localConfig).toContain(`${helperKey}\n\0${helperKey}\n${helper}\0`)
      expect(localConfig).toContain('credential.https://cnb.cool.usehttppath\ntrue\0')
      expect(localConfig).not.toContain('test-do-not-copy')
      expect(localConfig).not.toContain('Cache-only user')
      pushChecked = true
    }
    return git(cwd, ...args)
  }
  expect(await syncOnce({ remote, branch: 'prompt-library' }, runGit)).toMatchObject({ pushed: 1 })
  expect(pushChecked).toBe(true)
}, 30_000)

it('pulls with a read-only account and keeps pending local edits for a later publish', async () => {
  const incoming = { id: 'shared-' + 'a'.repeat(24), title: '共享', prompt: '远端正文', promptType: 'image', tags: [], cover: null, referenceImages: [] }
  fs.writeFileSync(bundlePath(seed), JSON.stringify({ ...empty, prompts: [incoming] }))
  git(seed, 'commit', '-qam', 'remote prompt')
  git(seed, 'push', '-q')
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const before = git(remote, 'rev-parse', 'refs/heads/prompt-library')
  const target = { remote, branch: 'prompt-library' }
  const pulled = await syncOnce(target, undefined, undefined, true)
  expect(pulled).toMatchObject({ pushed: 0, added: 1 })
  expect(pulled.prompts.find(item => item.id === localRow.id)).toMatchObject({ sourceId: 'user', prompt: localRow.prompt })
  expect(git(remote, 'rev-parse', 'refs/heads/prompt-library')).toBe(before)
  expect(await syncOnce(target)).toMatchObject({ pushed: 1 })
}, 30_000)

it('publishes a local entry to the selected branch, pulls a remote entry and repeats without duplicates', async () => {
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const target = { remote, branch: 'prompt-library' }
  const codeBefore = git(remote, 'rev-parse', 'refs/heads/V4')
  const first = await syncOnce(target)
  expect(first).toMatchObject({ pushed: 1, added: 0, branch: 'prompt-library' })
  const remoteBundle = JSON.parse(git(remote, 'show', 'prompt-library:oxlyc/resources/prompt-library/prompts.json'))
  expect(remoteBundle.prompts).toHaveLength(1)
  expect(remoteBundle.prompts[0]).toMatchObject({ title: '本地新增', prompt: '本地正文' })
  expect(git(remote, 'rev-parse', 'refs/heads/V4')).toBe(codeBefore)
  const second = await syncOnce(target)
  expect(second).toMatchObject({ pushed: 0, added: 0, updated: 0 })
  git(seed, 'pull', '-q', '--rebase')
  const next = JSON.parse(fs.readFileSync(bundlePath(seed), 'utf8'))
  next.prompts.push({ id: 'shared-' + 'a'.repeat(24), title: '远端新增', prompt: '远端正文', promptType: 'image', tags: [], cover: null, referenceImages: [] })
  fs.writeFileSync(bundlePath(seed), JSON.stringify(next))
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'remote entry')
  git(seed, 'push', '-q')
  const third = await syncOnce(target)
  expect(third).toMatchObject({ pushed: 0, added: 1 })
  expect(third.prompts.map(item => item.title).sort()).toEqual(['本地新增', '远端新增'])
  expect(git(remote, 'rev-parse', 'refs/heads/V4')).toBe(codeBefore)
}, 30_000)

it('publishes hashed cover/video bytes and imports portable media URLs', async () => {
  const covers = path.join(settings, 'prompt-library-covers')
  fs.mkdirSync(covers)
  fs.writeFileSync(path.join(covers, 'cover.mp4'), 'video-bytes')
  fs.writeFileSync(path.join(covers, 'reference.png'), 'image-bytes')
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([
    { ...localRow, id: 'user-video', promptType: 'video', mediaType: 'video',
      mediaUrl: 'oxlyc-local://prompt-cover/cover.mp4',
      referenceImages: [{ url: 'oxlyc-local://prompt-cover/reference.png' }] },
    { ...localRow, id: 'user-image', mediaUrl: 'oxlyc-local://prompt-cover/reference.png' },
  ]))
  const codeBefore = git(remote, 'rev-parse', 'refs/heads/V4')
  const result = await syncOnce({ remote, branch: 'prompt-library' })
  expect(result.pushed).toBe(2)
  const published = JSON.parse(git(remote, 'show', 'prompt-library:oxlyc/resources/prompt-library/prompts.json')).prompts
  const video = published.find((item: { promptType: string }) => item.promptType === 'video')
  const image = published.find((item: { promptType: string }) => item.promptType === 'image')
  expect(video.cover).toMatchObject({ type: 'video', bytes: 11 })
  expect(video.referenceImages[0].media).toMatchObject({ type: 'image', bytes: 11 })
  expect(image.cover).toMatchObject({ type: 'image', bytes: 11 })
  expect(git(remote, 'show', `prompt-library:oxlyc/resources/prompt-library/${video.cover.file}`)).toBe('video-bytes')
  expect(git(remote, 'show', `prompt-library:oxlyc/resources/prompt-library/${image.cover.file}`)).toBe('image-bytes')
  expect(result.prompts.some(item => item.mediaUrl.includes(video.cover.sha256))).toBe(true)
  expect((await syncOnce({ remote, branch: 'prompt-library' })).pushed).toBe(0)
  expect(git(remote, 'rev-parse', 'refs/heads/V4')).toBe(codeBefore)
}, 30_000)

it('keeps a successful push successful when Windows denies temporary checkout cleanup', async () => {
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const removeOriginal = fs.promises.rm.bind(fs.promises)
  let blockedRoot = ''
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const remove = vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
    const candidate = String(target)
    if (!blockedRoot && path.basename(candidate).startsWith('oxlyc-prompt-sync-')) {
      blockedRoot = candidate
      throw Object.assign(new Error('Permission denied'), { code: 'EPERM' })
    }
    return removeOriginal(target, options)
  })
  try {
    const result = await syncOnce({ remote, branch: 'prompt-library' })
    expect(result).toMatchObject({ pushed: 1, branch: 'prompt-library' })
    expect(blockedRoot).toBeTruthy()
    expect(JSON.parse(git(remote, 'show', 'prompt-library:oxlyc/resources/prompt-library/prompts.json')).prompts).toHaveLength(1)
  } finally {
    remove.mockRestore()
    warning.mockRestore()
    if (blockedRoot) await removeOriginal(blockedRoot, { recursive: true, force: true })
  }
}, 30_000)

it('retains both versions if local and remote edit the same prompt', async () => {
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([localRow]))
  const target = { remote, branch: 'prompt-library' }
  await syncOnce(target)
  git(seed, 'pull', '-q', '--rebase')
  const upstream = JSON.parse(fs.readFileSync(bundlePath(seed), 'utf8'))
  upstream.prompts[0].prompt = '远端修改'
  fs.writeFileSync(bundlePath(seed), JSON.stringify(upstream))
  git(seed, 'add', '.')
  git(seed, 'commit', '-q', '-m', 'remote edit')
  git(seed, 'push', '-q')
  updateUserPrompt('user-new', { prompt: '本地修改' })
  const result = await syncOnce(target)
  expect(result).toMatchObject({ pushed: 1, conflicts: 1, added: 1 })
  expect(result.prompts.map(item => item.prompt).sort()).toEqual(['本地修改', '远端修改'])
  expect((await syncOnce(target)).pushed).toBe(0)
}, 30_000)
