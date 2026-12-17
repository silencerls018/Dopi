import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { net } from 'electron'
import { ensureAudioModel, modelDirectory } from './models'
import { audioLocation, defaultAudioRoot, audioModelFolder } from './modelLocation'
import { manageAudioModels, relocateModels } from './modelManager'
import { withAudioModels } from './modelActivity'
import { createHash } from 'node:crypto'
import { mdxModels } from './mdxModels'
import { audioSteps, cleanupSteps, stemSteps, validCleanup, validSteps } from '../../shared/audioCleanup'

let root = ''
vi.mock('electron', () => ({ net: { fetch: vi.fn() }, app: { getPath: () => root } }))
vi.mock('../../settings/settingsRoot', () => ({ getSettingsRoot: () => root }))

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-model-test-')) })
afterEach(() => {
  vi.resetAllMocks()
  if (root && path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('dopi-model-test-')) {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('accepts all three individual cleanup steps in any order without applying one twice', () => {
  for (const first of cleanupSteps) {
    for (const second of cleanupSteps) {
      expect(validCleanup({ action: second, previous: [first] })).toBe(first !== second)
      if (first !== second) {
        const third = cleanupSteps.find(s => s !== first && s !== second)!
        expect(validCleanup({ action: third, previous: [first, second] })).toBe(true)
      }
    }
  }
  expect(audioSteps('voice')).toEqual(['music', 'noise'])
  expect(validCleanup({ action: 'voice', previous: ['reverb'] })).toBe(true)
  expect(validCleanup({ action: 'voice', previous: ['noise'] })).toBe(false)
  expect(validCleanup({ action: 'voice', previous: ['music'] })).toBe(false)
  expect(validSteps(['arbitrary'])).toBe(false)
})

it('uses the original mix for music stems and only one shared copy of HQ3', () => {
  expect(mdxModels.instrumental).toBe(mdxModels.music)
  for (const step of stemSteps) {
    expect(validCleanup({ action: step, previous: [] })).toBe(true)
    expect(validCleanup({ action: step, previous: ['music'] })).toBe(false)
    expect(validCleanup({ action: 'music', previous: [step] })).toBe(false)
  }
})

it('rejects a bad cache and tries both domestic sources first without installing a partial download', async () => {
  const model = mdxModels.music
  const dir = path.join(root, 'audio-models', model.name + '-' + model.digest.slice(0, 12))
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, model.download), 'broken')
  vi.mocked(net.fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockImplementation(async () => new Response('invalid weights'))
  await expect(ensureAudioModel('music', new AbortController().signal, vi.fn())).rejects.toThrow('校验失败')
  expect(vi.mocked(net.fetch).mock.calls.map(([url]) => new URL(String(url)).hostname))
    .toEqual(['modelscope.cn', 'modelscope.cn', 'github.com', 'huggingface.co'])
  expect(fs.readdirSync(path.dirname(dir))).toEqual([path.basename(dir)])
  expect(fs.readFileSync(path.join(dir, model.download), 'utf8')).toBe('broken')
})

it('cancels a streaming download without trying another mirror or leaving temporary files', async () => {
  const controller = new AbortController()
  vi.mocked(net.fetch).mockResolvedValueOnce(new Response('incomplete'))
  const report = vi.fn()
  report.mockImplementation(() => { if (report.mock.calls.length === 2) controller.abort() })
  await expect(ensureAudioModel('noise', controller.signal, report)).rejects.toMatchObject({ name: 'AbortError' })
  expect(net.fetch).toHaveBeenCalledOnce()
  expect(String(vi.mocked(net.fetch).mock.calls[0][0])).toContain('https://modelscope.cn/')
  expect(fs.readdirSync(audioLocation().root)).toEqual([])
})

it('uses local Windows storage for the normal profile and isolates portable, test and Mac profiles', () => {
  const roaming = path.join(root, 'Roaming'), local = path.join(root, 'Local')
  expect(defaultAudioRoot(path.join(roaming, 'oxlyc'), roaming, local, 'win32')).toBe(audioModelFolder(local))
  expect(defaultAudioRoot(root, roaming, local, 'win32')).toBe(path.join(root, 'models', 'audio'))
  expect(defaultAudioRoot(root, roaming, local, 'darwin')).toBe(path.join(root, 'models', 'audio'))
})

async function withFixture(test: (file: string, content: string) => Promise<void>) {
  const model = mdxModels.music, name = model.download, content = 'verified audio model'
  const original = { ...model }
  const digest = createHash('sha256').update(content).digest('hex')
  Object.assign(model, { bytes: content.length, digest, files: { [name]: digest } })
  try { await test(name, content) }
  finally { Object.assign(model, original) }
}

it('migrates verified old files, shares the new folder across projects and leaves unrelated files intact', () =>
  withFixture(async (name, content) => {
    const old = path.join(root, 'audio-models')
    const dir = modelDirectory(old, mdxModels.music)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), content)
    fs.writeFileSync(path.join(dir, 'other.wav'), 'user data')
    const dest = path.join(root, '别的盘')
    expect(audioLocation()).toMatchObject({ root: old, legacy: true })
    await relocateModels(dest)
    const info = await manageAudioModels({ type: 'info' })
    expect(info.root).toBe(audioModelFolder(dest))
    expect(info.items.filter(i => i.ready)).toHaveLength(1)
    expect(fs.readdirSync(dir)).toEqual(['other.wav'])
    const moved = await ensureAudioModel('instrumental', new AbortController().signal, vi.fn())
    expect(moved).toBe(modelDirectory(info.root, mdxModels.music))
    expect(net.fetch).not.toHaveBeenCalled()
    await manageAudioModels({ type: 'reset' })
    expect(audioLocation().custom).toBe(false)
    expect(fs.existsSync(path.join(moved, name))).toBe(false)
    const cleared = await manageAudioModels({ type: 'remove', id: 'music' })
    expect(cleared.items.some(i => i.ready)).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'other.wav'), 'utf8')).toBe('user data')
  }))

it('falls back after a checksum mismatch, then protects a conflicting destination and the working original', () =>
  withFixture(async (name, content) => {
    vi.mocked(net.fetch).mockResolvedValueOnce(new Response('!'.repeat(content.length))).mockResolvedValueOnce(new Response(content))
    const source = await manageAudioModels({ type: 'download', id: 'music' })
    expect(net.fetch).toHaveBeenCalledTimes(2)
    const dest = path.join(root, 'other'), dir = modelDirectory(audioModelFolder(dest), mdxModels.music)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, name), 'unrelated')
    await expect(relocateModels(dest)).rejects.toThrow('同名文件')
    expect(audioLocation().root).toBe(source.root)
    expect(fs.readFileSync(path.join(dir, name), 'utf8')).toBe('unrelated')
    expect(fs.readFileSync(path.join(modelDirectory(source.root, mdxModels.music), name), 'utf8')).toBe(content)
  }))

it('blocks deletion and migration while a canvas job holds the model files', () =>
  withAudioModels(async () => {
    await expect(manageAudioModels({ type: 'remove', id: 'noise' })).rejects.toThrow('正在使用')
    await expect(manageAudioModels({ type: 'reset' })).rejects.toThrow('正在使用')
  }))
