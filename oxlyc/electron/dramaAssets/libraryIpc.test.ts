import fs from 'node:fs'
import { EventEmitter, once } from 'node:events'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { embedDramaImages, registerDramaLibraryIpc } from './libraryIpc'
import { notifyAnalysisCardsPublished } from './analysisEvents'
import type { DramaImageRef } from './libraryStore'
import { setWritingDirectory } from './writingDirectory'
import * as network from '../hardenedFetch'
import { windowHasDramaDraft } from './draftLease'

type IpcHandler = (...args: unknown[]) => unknown

const mocks = vi.hoisted(() => ({
  windows: vi.fn(),
  handlers: new Map<string, IpcHandler>(), root: '', dialog: vi.fn(), openPath: vi.fn(), writeApi: vi.fn(),
}))
vi.mock('./executionApis', () => ({ listDramaExecutionApis: () => [], runPrivateDramaApi: mocks.writeApi }))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, fn: IpcHandler) => mocks.handlers.set(name, fn) },
  app: { getAppPath: () => process.cwd() },
  shell: { openPath: mocks.openPath },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: mocks.windows },
  dialog: { showSaveDialog: mocks.dialog, showOpenDialog: mocks.dialog },
}))
vi.mock('../projects/repository', () => ({
  projectDirById: (id: string) => id === 'P1' ? mocks.root : null,
  readProject: () => null,
}))
vi.mock('../assets/localAssetFile', () => ({
  absolutePathFromLocalAssetUrl: (url: string, id: string) => {
    const prefix = 'oxlyc-local://asset/' + id + '/'
    const file = url.startsWith(prefix) && path.join(mocks.root, url.slice(prefix.length))
    return file && fs.existsSync(file) ? file : null
  },
}))
beforeEach(() => {
  mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-ipc-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(mocks.root, 'settings'))
  registerDramaLibraryIpc()
  mocks.windows.mockReset().mockReturnValue([])
  mocks.openPath.mockReset().mockResolvedValue('')
})
afterEach(() => {
  mocks.handlers.clear()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  fs.rmSync(mocks.root, { recursive: true, force: true })
})
it('notifies only live windows of the published project even when one renderer closes mid-send', () => {
  const window = (id: string) => ({
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, getURL: () => 'file:///app#studio?projectId=' + id, send: vi.fn() },
  })
  const target = window('P1'), other = window('P2'), closed = window('P1'), closing = window('P1')
  closed.webContents.isDestroyed = () => true
  closing.webContents.send.mockImplementation(() => { throw new Error('gone') })
  mocks.windows.mockReturnValue([closing, closed, other, target])
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  notifyAnalysisCardsPublished('P1')
  expect(warn).toHaveBeenCalledTimes(1)
  expect(target.webContents.send).toHaveBeenCalledExactlyOnceWith('oxlyc:drama-assets:analysis-cards-published', 'P1')
  expect(other.webContents.send).not.toHaveBeenCalled()
  expect(closed.webContents.send).not.toHaveBeenCalled()
  mocks.windows.mockImplementationOnce(() => { throw new Error('Electron shutdown') })
  expect(() => notifyAnalysisCardsPublished('P1')).not.toThrow()
  expect(warn).toHaveBeenCalledTimes(2)
})

it('returns the relative path of the named original from the requested project', async () => {
  const image = mocks.handlers.get('oxlyc:drama-assets:image')!
  const prepare = mocks.handlers.get('oxlyc:drama-assets:prepare-named-image')!
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
  const stored = await image({}, 'P1', 'upload.png', png) as DramaImageRef
  const relative = await prepare({}, 'P1', stored.mediaKey, '钟楼 夜景') as string
  expect(relative).toBe('全剧资产原图/钟楼 夜景.png')
  expect(fs.readFileSync(path.join(mocks.root, relative))).toEqual(png)
  expect(() => prepare({}, 'P2', stored.mediaKey, '钟楼')).toThrow('项目目录')
})
it('keeps a background draft bound to its original project across navigation and revokes it on reload', async () => {
  const invoke = (name: string, event: unknown, ...args: unknown[]) => mocks.handlers.get('oxlyc:drama-assets:' + name)!(event, ...args)
  let url = 'file:///app#studio?projectId=P1'
  const sender = Object.assign(new EventEmitter(), { id: 41, getURL: () => url })
  const event = { sender }
  const token = invoke('begin-draft', event, 'P1', 0)
  try {
    url = 'file:///app#studio?projectId=P2'
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url })
    expect(windowHasDramaDraft(sender.id)).toBe(true)
    expect(invoke('execution-apis', event, 'P1', token)).toEqual([])
    expect(() => invoke('execution-apis', event, 'P1')).toThrow('当前窗口')
    expect(() => invoke('execution-apis', event, 'P2', token)).toThrow('失效')
    expect(() => invoke('begin-draft', event, 'P1', 0)).toThrow('当前窗口')
    await expect(invoke('run-api', { sender: { id: 42 } }, 'P1', token, 'private', 'segment')).rejects.toThrow('失效')
    await expect(invoke('run-api', { sender, senderFrame: { parent: {} } }, 'P1', token, 'private', 'segment')).rejects.toThrow('当前窗口')
    mocks.writeApi.mockResolvedValueOnce('finished')
    await expect(invoke('run-api', event, 'P1', token, 'private', 'segment')).resolves.toBe('finished')
    const signal = mocks.writeApi.mock.lastCall?.[5] as AbortSignal
    expect(signal.aborted).toBe(false)
    sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
    expect(signal.aborted).toBe(true)
    expect(windowHasDramaDraft(sender.id)).toBe(false)
    await expect(invoke('run-api', event, 'P1', token, 'private', 'segment')).rejects.toThrow('失效')
  } finally { invoke('end-draft', event, 'P1', token) }
})
it('scopes an independent writing API request to its project and owner and cancels only that request', async () => {
  const run = mocks.handlers.get('oxlyc:drama-assets:write-with-api')!
  const cancel = mocks.handlers.get('oxlyc:drama-assets:cancel-writing-api')!
  const event = { sender: Object.assign(new EventEmitter(), { id: 41, getURL: () => 'file:///app#studio?projectId=P1' }) }
  const requestId = crypto.randomUUID()
  mocks.writeApi.mockImplementationOnce(async (_id, _root, _api, _prompt, _attachments, signal: AbortSignal) => {
    await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
    signal.throwIfAborted()
  })
  await expect(run(event, 'P2', requestId, 'private-a', 'test')).rejects.toThrow('当前窗口')
  const writing = run(event, 'P1', requestId, 'private-a', 'test')
  await expect(run(event, 'P1', requestId, 'private-a', 'test')).rejects.toThrow('正在执行')
  cancel({ sender: { ...event.sender, id: 42 } }, 'P1', requestId)
  expect(mocks.writeApi.mock.lastCall?.[5].aborted).toBe(false)
  cancel(event, 'P1', requestId)
  await expect(writing).rejects.toThrow()
  expect(event.sender.listenerCount('destroyed')).toBe(0)
})
it('chooses a local collection, resolves each same-named package independently and rereads replaced writing rules', async () => {
  const sender = Object.assign(new EventEmitter(), {
    getURL: () => 'file:///app#studio?projectId=P1', isDestroyed: () => false,
    send: (channel: string) => sender.emit(channel),
  })
  const fromProject = { sender }
  const invoke = (name: string, ...args: unknown[]) => mocks.handlers.get('oxlyc:drama-assets:' + name)!(fromProject, 'P1', ...args)
  const dir = path.join(mocks.root, 'collection')
  const folder = path.join(dir, 'cinematic-director')
  fs.mkdirSync(folder, { recursive: true })
  const entry = '---\nname: cinematic-director\ndescription: 摄影写词\n---\n'
  fs.writeFileSync(path.join(folder, 'SKILL.md'), entry + '使用窗光')
  for (const ext of ['zip', 'skill']) fs.writeFileSync(path.join(dir, '副本.' + ext), zipSync({ 'SKILL.md': strToU8(entry + ext) }))
  mocks.dialog.mockResolvedValueOnce({ filePaths: [dir], canceled: false })
  const inventory = await invoke('choose-writing-directory') as import('../shared/dramaSkill').DramaWritingSkillInventory
  expect(inventory.directory).toBe(dir)
  expect(inventory.entries.map(row => row.sourceType).sort()).toEqual(['folder', 'skill', 'zip'])
  expect(new Set(inventory.entries.map(row => row.id)).size).toBe(3)
  const local = inventory.entries.find(row => row.sourceType === 'folder')!.id
  expect(inventory.projectDefault).toBe('')
  expect(inventory.hasWritingSelection).toBe(false)
  const read = async () => await invoke('prompt-skill', local) as import('../shared/dramaSkill').DramaPromptSkill
  const first = await read()
  fs.appendFileSync(path.join(folder, 'SKILL.md'), '\n加入反光板')
  const second = await read()
  expect(second.fingerprint).not.toBe(first.fingerprint)
  expect(second.rules).toContain('加入反光板')
  await invoke('set-writing-default', local)
  fs.renameSync(folder, path.join(dir, '已改名'))
  expect(await invoke('writing-default')).toBe(local)
  expect(() => invoke('prompt-skill', local)).toThrow()
  await invoke('set-writing-default', '')
  expect(await invoke('writing-default')).toBe('')
  mocks.dialog.mockResolvedValueOnce({ filePaths: [], canceled: true })
  expect(await invoke('choose-writing-directory')).toBeNull()
  expect(await invoke('list-writing-skills')).toMatchObject({ directory: dir, projectDefault: '' })
  const notice = once(sender, 'oxlyc:drama-assets:writing-skills-changed', { signal: AbortSignal.timeout(4000) })
  try {
    fs.writeFileSync(path.join(dir, '新镜头.skill'), zipSync({ 'SKILL.md': strToU8(entry) }))
    expect(await notice).toEqual([])
    expect(await invoke('list-writing-skills')).toMatchObject({ entries: expect.arrayContaining([expect.objectContaining({ fileName: '新镜头.skill' })]) })
    const selection = once(sender, 'oxlyc:drama-assets:writing-skills-changed', { signal: AbortSignal.timeout(4000) })
    const { entries } = await invoke('list-writing-skills') as import('../shared/dramaSkill').DramaWritingSkillInventory
    const added = entries.find(row => row.fileName === '新镜头.skill')!.id
    await invoke('set-writing-default', added)
    expect(await selection).toEqual([])
    expect(await invoke('list-writing-skills')).toMatchObject({ projectDefault: added })
  } finally { sender.emit('destroyed') }
})
it('opens the active writing directory from the project window and reports an unavailable folder', async () => {
  const open = mocks.handlers.get('oxlyc:drama-assets:open-writing-directory')!
  const event = { sender: { getURL: () => 'file:///app#studio?projectId=P1' } }
  const dir = path.join(mocks.root, '自选目录')
  fs.mkdirSync(dir)
  setWritingDirectory(dir)
  await expect(open(event, 'P1')).resolves.toBeUndefined()
  expect(mocks.openPath).toHaveBeenCalledExactlyOnceWith(dir)
  await expect(open(event, 'P2')).rejects.toThrow('当前窗口')
  expect(mocks.openPath).toHaveBeenCalledTimes(1)
  mocks.openPath.mockResolvedValueOnce('test file manager error')
  await expect(open(event, 'P1')).rejects.toThrow('打开写词目录失败')
  fs.rmdirSync(dir)
  await expect(open(event, 'P1')).rejects.toThrow('请更换目录')
  expect(mocks.openPath).toHaveBeenCalledTimes(2)
})
it('adds and removes a single writing item through the project-scoped bridge without losing its bound resources', async () => {
  const add = mocks.handlers.get('oxlyc:drama-assets:import-writing-skill')!
  const remove = mocks.handlers.get('oxlyc:drama-assets:delete-writing-skill')!
  const event = { sender: { getURL: () => 'file:///app#studio?projectId=P1' } }
  const root = path.join(mocks.root, 'collection')
  fs.mkdirSync(root)
  setWritingDirectory(root)
  const source = path.join(mocks.root, '灯光.md')
  fs.writeFileSync(source, '# 灯光\n使用轮廓光。')
  await expect(add(event, 'P2', 'file')).rejects.toThrow('当前窗口')
  await expect(add(event, 'P1', 'unsupported')).rejects.toThrow('类型')
  mocks.dialog.mockResolvedValueOnce({ filePaths: [], canceled: true })
  await expect(add(event, 'P1', 'file')).resolves.toBeNull()
  mocks.dialog.mockResolvedValueOnce({ filePaths: [source], canceled: false })
  const result = await add(event, 'P1', 'file') as {id: string}
  expect(result).toMatchObject({ inventory: { entries: [{ id: result.id, name: '灯光', sourceType: 'markdown' }] } })
  const pinned = mocks.handlers.get('oxlyc:drama-assets:bind-writing-skill')!(event, 'P1', result.id) as {id: string}
  expect(() => remove(event, 'P2', result.id)).toThrow('当前窗口')
  expect(remove(event, 'P1', result.id)).toMatchObject({ entries: [] })
  expect(mocks.handlers.get('oxlyc:drama-assets:read-writing-file')!(event, 'P1', pinned.id, 'SKILL.md')).toMatchObject({ text: '# 灯光\n使用轮廓光。' })
  expect(fs.existsSync(source)).toBe(true)
})
it('reads the project-scoped video reference directory without returning library documents', () => {
  const read = mocks.handlers.get('oxlyc:drama-assets:video-directory')!
  expect(read(null, 'P1')).toEqual([])
  expect(() => read(null, 'P2')).toThrow('找不到项目')
})

it('binds a generated data image, rebinds its local result, then exports an offline HTML file', async () => {
  const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
  const image = mocks.handlers.get('oxlyc:drama-assets:image')! as (...args: unknown[]) => Promise<DramaImageRef>
  const ref = await image(null, 'P1', '张三', data)
  expect((await image(null, 'P1', '张三', ref.url)).mediaKey).toBe(ref.mediaKey)
  const markup = '<img alt="名" src="' + ref.url + '">'
  expect(() => embedDramaImages(markup, 'P2')).toThrow()
  const filePath = path.join(mocks.root, '成片.html')
  mocks.dialog.mockResolvedValueOnce({ filePath, canceled: false })
  expect(await mocks.handlers.get('oxlyc:drama-assets:export')!(null, 'P1', '成片.html', markup)).toEqual({ canceled: false, path: filePath })
  expect(fs.readFileSync(filePath, 'utf8')).toBe('<img alt="名" src="' + data + '">')
})

it('recovers an exact provider URL from the current project before contacting the CDN', async () => {
  const download = vi.spyOn(network, 'hardenedFetch')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
  const url = 'https://media.example/scene.png?version=1'
  const folder = path.join(mocks.root, 'assets')
  fs.mkdirSync(folder)
  const file = path.join(folder, 'existing.png')
  fs.writeFileSync(file, png)
  fs.writeFileSync(file + '.meta', JSON.stringify({ originalUrl: url }))
  const image = mocks.handlers.get('oxlyc:drama-assets:image')!
  const result = await image(null, 'P1', '候选', url) as DramaImageRef
  expect(fs.readFileSync(path.join(mocks.root, result.mediaKey))).toEqual(png)
  expect(download).not.toHaveBeenCalled()
  download.mockRejectedValueOnce(new Error('Fetch failed: HTTP 403'))
  await expect(image(null, 'P1', '不同版本', url + '1')).rejects.toThrow('HTTP 403')
  expect(download).toHaveBeenCalledTimes(1)
})

it('retries a stalled image GET once while keeping the original size and time limits', async () => {
  const error = new network.FetchIdleTimeout(60_000)
  const download = vi.spyOn(network, 'hardenedFetch').mockRejectedValue(error)
  const url = 'https://media.example/large.png'
  await expect(mocks.handlers.get('oxlyc:drama-assets:image')!(null, 'P1', '原图', url)).rejects.toBe(error)
  expect(download).toHaveBeenCalledTimes(2)
  const [[, first], [retryUrl, retry]] = download.mock.calls
  expect(first).toEqual({ maxBytes: 64 * 1024 * 1024, idleTimeoutMs: 60_000, timeoutMs: 900_000 })
  expect(retryUrl).toBe(url)
  expect(retry!.timeoutMs).toBeLessThanOrEqual(first!.timeoutMs!)
  expect(retry!.maxBytes).toBe(first!.maxBytes)
})
