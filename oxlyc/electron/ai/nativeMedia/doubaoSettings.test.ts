import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readCatalog } from '../../catalog/catalogStore'
import { isCatalogVendorConnected } from '../../shared/catalogVendorConnection'
import { doubaoMediaAccount, getNativeMediaStatus, registerNativeMediaIpc, setNativeMediaEnabled } from './service'
import { nativeParameterValues } from './parameters'
import { doubaoMediaPreview } from './doubaoModels'

const desktop = vi.hoisted(() => ({ discoverDoubaoLocation: vi.fn(), probeDoubaoMedia: vi.fn() }))
vi.mock('../doubaoAgent/runtime', () => desktop)
vi.mock('electron', () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR },
  ipcMain: { handle: vi.fn() },
  safeStorage: { isEncryptionAvailable: () => false },
}))

let root: string
const seedream = { id: 'seedream-5.5', name: 'Seedream 5.5', model: 'image-key', ratios: ['auto', '16:9'], backgrounds: ['enable', 'disable'] }
const seedance = { id: 'seedance-2.0-fast', name: 'Seedance 2.0 Fast', model: 'video-key', ratios: ['auto', '9:16'], durations: [4, 5, 15] }
const session = { account: 'a'.repeat(64), version: '2.39.20', options: { image: [seedream], video: [seedance] } }
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'doubao-media-settings-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  desktop.discoverDoubaoLocation.mockReset().mockResolvedValue({ executablePath: 'fixture.exe', dataDir: root })
  desktop.probeDoubaoMedia.mockReset().mockResolvedValue(session)
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

it('persists independent desktop switches and keeps the current account out of the catalog and renderer', async () => {
  const [initial] = await Promise.all([getNativeMediaStatus('doubao'), getNativeMediaStatus('doubao')])
  expect(desktop.probeDoubaoMedia).toHaveBeenCalledTimes(1)
  expect(initial.version).toBe(session.version)
  expect(initial.capabilities.map(cap => [cap.kind, cap.enabled, cap.available, cap.models[0].id])).toEqual([
    ['image', false, true, 'seedream-5.5'], ['video', false, true, 'seedance-2.0-fast'],
  ])
  expect(JSON.stringify(initial)).not.toContain(session.account)
  await setNativeMediaEnabled('doubao', 'image', true)
  expect(readCatalog().vendors.filter(isCatalogVendorConnected).map(v => v.key)).toEqual(['doubao-native-image'])
  await setNativeMediaEnabled('doubao', 'video', true)
  await setNativeMediaEnabled('doubao', 'image', false)
  const catalog = readCatalog()
  expect(catalog.vendors.map(v => [v.key, v.enabled])).toEqual([['doubao-native-image', false], ['doubao-native-video', true]])
  expect(catalog.mappings.map(m => m.taskKind).sort()).toEqual(['image_edit', 'image_to_video', 'text_to_image', 'text_to_video'])
  expect(JSON.stringify(catalog)).not.toContain(session.account)
})

it('queues one fresh menu after an older background probe when the account changes', async () => {
  let finish!: (value: typeof session) => void
  desktop.probeDoubaoMedia.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const background = getNativeMediaStatus('doubao')
  const switched = { ...session, account: 'b'.repeat(64), options: { image: [seedream], video: [] } }
  desktop.probeDoubaoMedia.mockResolvedValue(switched)
  const refresh = getNativeMediaStatus('doubao', true)
  const other = getNativeMediaStatus('doubao', true)
  await vi.waitFor(() => expect(desktop.probeDoubaoMedia).toHaveBeenCalledOnce())
  finish(session)
  expect(doubaoMediaAccount(await background)).toBe(session.account)
  expect(doubaoMediaAccount(await refresh)).toBe(switched.account)
  expect(await other).toBe(await refresh)
  expect(desktop.probeDoubaoMedia).toHaveBeenCalledTimes(2)
  expect(desktop.discoverDoubaoLocation.mock.calls).toEqual([[false], [true]])
  expect((await refresh).capabilities[1].available).toBe(false)
  expect(readCatalog().models.filter(model => model.kind === 'video' && model.enabled)).toHaveLength(0)
})

it('can switch off locally during a slow probe without affecting the other switch', async () => {
  await setNativeMediaEnabled('doubao', 'image', true)
  await setNativeMediaEnabled('doubao', 'video', true)
  let finish!: (value: typeof session) => void
  desktop.probeDoubaoMedia.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  const reading = getNativeMediaStatus('doubao')
  const off = setNativeMediaEnabled('doubao', 'video', false)
  const saved = readCatalog().vendors.find(v => v.key === 'doubao-native-video')?.enabled
  finish(session)
  for (const result of await Promise.all([reading, off])) expect(result.capabilities.map(cap => cap.enabled)).toEqual([true, false])
  expect(saved).toBe(false)
  await setNativeMediaEnabled('doubao', 'image', false)
  expect(desktop.probeDoubaoMedia).toHaveBeenCalledTimes(3)
})

it('keeps the last catalog on a failed menu read and reconciles confirmed changes without repeated writes', async () => {
  await setNativeMediaEnabled('doubao', 'video', true)
  const before = readCatalog()
  expect((await getNativeMediaStatus('doubao')).catalogChanged).toBe(false)
  desktop.probeDoubaoMedia.mockRejectedValueOnce(Object.assign(new Error('菜单读取失败'), { code: 'DOUBAO_MENU_UNAVAILABLE' }))
  expect(await getNativeMediaStatus('doubao')).toMatchObject({ menuUnavailable: true, catalogChanged: false })
  expect(readCatalog()).toEqual(before)
  const added = { ...seedance, id: 'seedance-2.7', name: 'Seedance 2.7', model: 'new-option', durations: [4, 20] }
  for (const video of [[added], [], [seedance, added]]) {
    desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { image: [seedream], video } })
    const next = await getNativeMediaStatus('doubao')
    expect(next.catalogChanged).toBe(true)
    expect(next.capabilities[1].models.map(m => m.id)).toEqual(video.map(m => m.id))
    expect(next.capabilities[1].enabled).toBe(true)
    expect(next.capabilities[0].enabled).toBe(false)
    expect((await getNativeMediaStatus('doubao')).catalogChanged).toBe(false)
  }
})

it('checks the live login, hides disconnected models, preserves preferences, and permits switching off offline', async () => {
  await setNativeMediaEnabled('doubao', 'image', true)
  desktop.probeDoubaoMedia.mockRejectedValue(new Error('豆包已退出'))
  await expect(setNativeMediaEnabled('doubao', 'video', true)).rejects.toThrow('豆包已退出')
  expect(readCatalog().vendors.filter(isCatalogVendorConnected)).toHaveLength(0)
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, version: '' })
  expect((await getNativeMediaStatus('doubao')).capabilities[0]).toMatchObject({ enabled: true, available: true })
  expect(readCatalog().models.find(m => m.kind === 'image')?.enabled).toBe(true)
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, account: '' })
  await expect(setNativeMediaEnabled('doubao', 'video', true)).rejects.toThrow('请登录')
  desktop.discoverDoubaoLocation.mockResolvedValue(null)
  await expect(setNativeMediaEnabled('doubao', 'video', true)).rejects.toThrow('安装')
  const disabled = await setNativeMediaEnabled('doubao', 'image', false)
  expect(disabled.capabilities.every(cap => !cap.enabled)).toBe(true)
})

it('refreshes the canvas after the startup probe restores an enabled Doubao model', async () => {
  await setNativeMediaEnabled('doubao', 'image', true)
  desktop.probeDoubaoMedia.mockRejectedValueOnce(new Error('豆包已退出'))
  await getNativeMediaStatus('doubao')
  const visibleVendors = () => readCatalog().vendors.filter(isCatalogVendorConnected).map(v => v.key)
  expect(visibleVendors()).toEqual([])

  const refresh = vi.fn(visibleVendors)
  registerNativeMediaIpc(refresh)
  expect(refresh).not.toHaveBeenCalled()
  await vi.waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  expect(refresh).toHaveReturnedWith(['doubao-native-image'])
})

it('limits canvas controls to the live account menu and selects valid fallback defaults', async () => {
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: {
    image: [{ ...seedream, ratios: ['9:16', '16:9', '5:4'], backgrounds: ['enable', 'other'] }],
    video: [{ ...seedance, ratios: ['3:4', '9:21'], durations: [3, 6, 8, 8.5, 18] }],
  } })
  const [image, video] = (await getNativeMediaStatus('doubao')).capabilities
  const imageControls = image.models[0].parameters!.text_to_image!
  const videoControls = video.models[0].parameters!.text_to_video!
  expect(imageControls.map(control => control.options.map(option => option.value))).toEqual([['9:16', '16:9'], ['transparent']])
  expect(videoControls.map(control => control.options.map(option => option.value))).toEqual([['3:4'], [6, 8], ['', '480p', '720p', '1080p']])
  expect(nativeParameterValues(imageControls)).toEqual({ aspect_ratio: '9:16', background: 'transparent' })
  expect(nativeParameterValues(videoControls)).toEqual({ aspect_ratio: '3:4', duration: 6 })
  expect(() => nativeParameterValues(imageControls, { native_background: 'keep' })).toThrow('背景')
  expect(() => nativeParameterValues(videoControls, { native_duration: 15 })).toThrow('时长')
  const catalog = readCatalog()
  expect(catalog.models.find(m => m.kind === 'video')?.meta).toMatchObject({ nativeMedia: { parameters: { text_to_video: videoControls } } })
  expect(JSON.stringify(catalog)).not.toContain('video-key')
})

it('requires a confirmed model with usable options for each kind and restores each switch independently', async () => {
  await setNativeMediaEnabled('doubao', 'image', true)
  await setNativeMediaEnabled('doubao', 'video', true)
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { ...session.options, video: [] } })
  await expect(setNativeMediaEnabled('doubao', 'video', true)).rejects.toThrow('视频生成选项')
  expect(readCatalog().vendors.filter(isCatalogVendorConnected).map(v => v.key)).toEqual(['doubao-native-image'])
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { ...session.options, image: [] } })
  const [image, video] = (await getNativeMediaStatus('doubao')).capabilities
  expect(image).toMatchObject({ available: false, enabled: true, models: [] })
  expect(video).toMatchObject({ available: true, enabled: true })
  expect(readCatalog().vendors.filter(isCatalogVendorConnected).map(v => v.key)).toEqual(['doubao-native-video'])
  for (const options of [
    undefined,
    { image: [{ ...seedream, backgrounds: ['unknown'] }], video: [{ ...seedance, durations: [2] }] },
    { image: [{ ...seedream, model: '' }], video: [{ ...seedance, ratios: ['5:4'] }] },
  ]) {
    desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options })
    expect((await getNativeMediaStatus('doubao')).capabilities.every(cap => !cap.available && !cap.models.length)).toBe(true)
  }
})

it('upgrades an existing text-only video menu, preserving the switch and respecting the current account limits', async () => {
  const initial = await setNativeMediaEnabled('doubao', 'video', true)
  expect(initial.capabilities[1].models[0]).not.toHaveProperty('maxReferences')
  const mixed = { ...seedance, id: 'seedance-2.5', name: 'Seedance 2.5', maxReferences: 30, maxVideoReferences: 10,
    maxAudioReferences: 10, maxVideoSeconds: 30, maxMediaReferences: 12, maxMediaSeconds: 40 }
  const flash = { ...mixed, id: 'seedance-2.5-flash', name: 'Seedance 2.5 Flash', maxReferences: 10,
    maxAudioReferences: 5, maxVideoReferences: 5 }
  const current = { ...seedance, maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 }
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { image: [], video: [mixed, flash, current] } })
  const upgraded = (await getNativeMediaStatus('doubao')).capabilities[1]
  expect(upgraded.enabled).toBe(true)
  expect(upgraded.models.map(row => [row.maxReferences, row.maxVideoReferences, row.maxAudioReferences]))
    .toEqual([[30, 10, 10], [10, 5, 5], [10, 1, undefined]])
  expect(upgraded.models[0]).toMatchObject({ maxMediaReferences: 12, maxMediaSeconds: 40, maxVideoSeconds: 30 })
  for (const row of upgraded.models) {
    expect(row.modes).toEqual(['text_to_video', 'image_to_video'])
    expect(row.parameters?.image_to_video).toEqual(row.parameters?.text_to_video)
    expect(row.parameterNotice).toContain('参考图片')
  }
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { image: [], video: [
    { ...mixed, locked: true }, { ...flash, locked: true }, seedance,
  ] } })
  const restored = (await getNativeMediaStatus('doubao')).capabilities[1]
  expect(restored.models).toHaveLength(1)
  expect(restored.models[0].modes).toEqual(['text_to_video'])
  expect(restored.models[0]).not.toHaveProperty('maxReferences')
  const currentMeta = readCatalog().models.find(item => item.enabled && item.kind === 'video')!.meta
  expect(currentMeta).toMatchObject({ nativeMedia: { modes: ['text_to_video'] } })
  expect(currentMeta).not.toHaveProperty('nativeMedia.maxVideoReferences')
})

it('lists each available model with its own controls and keeps upgrade-only models out of the canvas', async () => {
  const pro = { ...seedream, id: 'seedream-5.0-pro', name: 'Seedream 5.0 Pro', backgrounds: [], locked: true }
  const older = { ...seedream, backgrounds: [], ratios: ['3:4', '4:3'] }
  const options = {
    image: [seedream, pro,
      { ...older, id: 'seedream-5.0-flash', name: 'Seedream 5.0 Flash' },
      { ...older, id: 'seedream-4.5', name: 'Seedream 4.5' },
      { ...older, id: 'seedream-4.0', name: 'Seedream 4.0' }, seedream],
    video: [{ ...seedance, id: 'seedance-2.5', name: 'Seedance 2.5', locked: true }, seedance,
      { ...seedance, id: 'seedance-2.0-mini', name: 'Seedance 2.0 Mini', durations: [5, 10] }],
  }
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options })
  const status = await setNativeMediaEnabled('doubao', 'image', true)
  const [image, video] = status.capabilities
  expect(image.models.map(m => m.name)).toEqual(['Seedream 5.5', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0'])
  expect(image.lockedModels).toEqual(['Seedream 5.0 Pro'])
  expect(video.models.map(m => m.name)).toEqual(['Seedance 2.0 Fast', 'Seedance 2.0 Mini'])
  expect(video.lockedModels).toEqual(['Seedance 2.5'])
  expect(video.models.map(m => nativeParameterValues(m.parameters!.text_to_video!).duration)).toEqual([15, 5])
  for (const model of image.models) {
    expect(model.modes).toEqual(['text_to_image', 'image_edit'])
    expect(model.maxReferences).toBe(6)
    expect(model.parameters?.image_edit).toEqual(model.parameters?.text_to_image)
    expect(nativeParameterValues(model.parameters!.image_edit!)).toEqual(model.id === 'seedream-5.5'
      ? { aspect_ratio: 'auto', background: 'keep' } : { aspect_ratio: '3:4' })
  }
  const catalog = readCatalog()
  expect(catalog.models.filter(model => model.enabled)).toHaveLength(6)
  expect(JSON.stringify(catalog)).not.toContain('Seedream 5.0 Pro')
  expect(JSON.stringify([catalog, status])).not.toMatch(/image-key|video-key/)
})

it('removes a version if it starts requiring an upgrade and restores its new menu on unlock', async () => {
  const model = { ...seedance, id: 'seedance-2.5-flash', name: 'Seedance 2.5 Flash', durations: [4, 15, 30] }
  const menu = (locked: boolean, durations = model.durations) =>
    desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { image: [], video: [{ ...model, durations, locked }] } })
  menu(false)
  const initial = await setNativeMediaEnabled('doubao', 'video', true)
  expect(nativeParameterValues(initial.capabilities[1].models[0].parameters!.text_to_video!, { native_duration: 30 }).duration).toBe(30)
  menu(true)
  const locked = await getNativeMediaStatus('doubao')
  expect(locked.capabilities[1]).toMatchObject({ enabled: true, available: false, models: [], lockedModels: [model.name] })
  expect(readCatalog().models[0].enabled).toBe(false)
  menu(false, [5, 10])
  const restored = await getNativeMediaStatus('doubao')
  expect(restored.capabilities[1].lockedModels).toBeUndefined()
  expect(nativeParameterValues(restored.capabilities[1].models[0].parameters!.text_to_video!).duration).toBe(5)
  expect(readCatalog().models[0].enabled).toBe(true)
})

it('can render known saved models without adding preview models to an empty account', async () => {
  expect(doubaoMediaPreview('image', 'seedream-4.5')?.parameters?.image_edit?.map(control => control.key)).toEqual(['native_aspect_ratio'])
  expect(doubaoMediaPreview('video', 'seedance-2.0-mini')).toMatchObject({ modes: ['text_to_video', 'image_to_video'], maxReferences: 1 })
  expect(doubaoMediaPreview('image', 'seedance-2.0-mini')).toBeUndefined()
  desktop.probeDoubaoMedia.mockResolvedValue({ ...session, options: { image: [], video: [] } })
  expect((await getNativeMediaStatus('doubao')).capabilities.every(cap => !cap.available && !cap.models.length)).toBe(true)
  expect(readCatalog().models).toEqual([])
})
