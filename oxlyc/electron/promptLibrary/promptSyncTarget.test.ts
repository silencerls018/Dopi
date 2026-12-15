import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const appRoot = vi.hoisted(() => ({ value: '' }))
vi.mock('electron', () => ({ app: { getAppPath: () => appRoot.value } }))
import { currentPromptSyncTarget, defaultPromptSyncTarget, savePromptSyncRemote } from './promptSyncTarget'

let root: string
let settings: string
let previousSettings: string | undefined
const oldRemote = 'https://github.com/silencerls018/oxlyc-prompts.git'
const cnbRemote = 'https://cnb.cool/oclyc/newoxlyc.git'
const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-target-test-'))
  appRoot.value = path.join(root, 'app')
  settings = path.join(root, 'settings')
  previousSettings = process.env.OXLYC_SETTINGS_DIR
  process.env.OXLYC_SETTINGS_DIR = settings
})

afterEach(() => {
  if (previousSettings === undefined) delete process.env.OXLYC_SETTINGS_DIR
  else process.env.OXLYC_SETTINGS_DIR = previousSettings
  if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('prompt-target-test-')) {
    throw new Error('Unexpected test directory')
  }
  fs.rmSync(root, { recursive: true, force: true })
})

it('uses CNB for a fresh installation and for an old bundled default', () => {
  expect(defaultPromptSyncTarget()).toEqual({ remote: cnbRemote, branch: 'prompt-library' })
  write(path.join(appRoot.value, 'resources/prompt-library/sync-target.json'), { remote: oldRemote })
  expect(currentPromptSyncTarget()).toEqual({ remote: cnbRemote, branch: 'prompt-library' })
})

it.each([oldRemote, 'https://github.com/silencerls018/oxlyc-prompts/'])(
  'resolves a persisted old default to CNB: %s', remote => {
    write(path.join(settings, 'prompt-sync-target.json'), { remote })
    expect(currentPromptSyncTarget()).toEqual({ remote: cnbRemote, branch: 'prompt-library' })
  },
)

it('preserves a custom target even when the bundled default still points to GitHub', () => {
  const custom = 'https://github.com/example/personal-prompts.git'
  write(path.join(appRoot.value, 'resources/prompt-library/sync-target.json'), { remote: oldRemote })
  write(path.join(settings, 'prompt-sync-target.json'), { remote: custom })
  expect(currentPromptSyncTarget()).toEqual({ remote: custom, branch: 'prompt-library' })
})

it('preserves a custom bundled repository', () => {
  const custom = 'https://cnb.cool/example/personal-prompts.git'
  write(path.join(appRoot.value, 'resources/prompt-library/sync-target.json'), { remote: custom })
  expect(defaultPromptSyncTarget()).toEqual({ remote: custom, branch: 'prompt-library' })
})

it('protects the new shared address against an edit based on an older value', () => {
  const changed = 'https://example.com/music.git'
  savePromptSyncRemote(changed)
  expect(() => savePromptSyncRemote('https://example.com/draft.git', cnbRemote)).toThrow('同步仓库已更改')
  expect(currentPromptSyncTarget().remote).toBe(changed)
})

it('persists CNB when saving the old default and rejects embedded credentials', () => {
  expect(savePromptSyncRemote(oldRemote)).toEqual({ remote: cnbRemote, branch: 'prompt-library' })
  expect(JSON.parse(fs.readFileSync(path.join(settings, 'prompt-sync-target.json'), 'utf8'))).toEqual({ remote: cnbRemote })
  expect(() => savePromptSyncRemote('https://user:secret@cnb.cool/oclyc/newoxlyc.git')).toThrow()
  expect(currentPromptSyncTarget().remote).toBe(cnbRemote)
})
