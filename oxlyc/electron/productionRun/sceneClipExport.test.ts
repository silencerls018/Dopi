import type { IpcMainInvokeEvent } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setUiTextLocale } from '../i18n/uiText'

const io = vi.hoisted(() => ({ save: vi.fn(), readProject: vi.fn(), write: vi.fn(), bytes: vi.fn(), download: vi.fn() }))
vi.mock('electron', () => ({ BrowserWindow: { fromWebContents: () => null }, dialog: { showSaveDialog: io.save } }))
vi.mock('../projects/repository', () => ({ readProject: io.readProject }))
vi.mock('../assets/downloadAsset', () => ({ sanitizeDownloadName: (name: string) => name }))
vi.mock('../assets/localAssetFile', () => ({ absolutePathFromLocalAssetUrl: io.bytes }))
vi.mock('../hardenedFetch', () => ({ hardenedFetch: io.download }))
vi.mock('./sceneClipArchive', async importOriginal => ({ ...await importOriginal<typeof import('./sceneClipArchive')>(), writeSceneClipArchive: io.write }))
import { exportSceneClips } from './sceneClipExport'

const event = (url: string, parent?: unknown) => ({ senderFrame: { parent }, sender: { getURL: () => url } }) as IpcMainInvokeEvent
const request = { projectId: 'p', canvasId: 'scene', clips: [{ nodeId: 'n', resultId: 'r' }] }
beforeEach(() => {
  vi.clearAllMocks()
  io.readProject.mockReturnValue({ payload: { generationCanvases: [{ id: 'scene', name: 'S1', snapshot: { nodes: [
    { id: 'n', kind: 'video', result: { id: 'r', type: 'video', url: 'oxlyc-local://asset/p/v.mp4' } }] } }] } })
})
afterEach(() => setUiTextLocale('zh-CN'))

it('localizes the save name and errors without translating scene names or changing the project boundary', async () => {
  const project = io.readProject().payload
  project.generationCanvases[0].name = '第一场 $&'
  io.save.mockResolvedValue({ canceled: true })
  await exportSceneClips(event('app://work/?projectId=p'), request)
  expect(io.save).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: '第一场 $&-视频片段.zip' }))
  setUiTextLocale('en')
  await exportSceneClips(event('app://work/?projectId=p'), request)
  expect(io.save).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: '第一场 $&-video-clips.zip' }))
  await expect(exportSceneClips(event('app://work/?projectId=p'), { ...request, canvasId: 'missing' })).rejects.toThrow('saved scene')
  await expect(exportSceneClips(event('app://work/?projectId=other'), request)).rejects.toThrow('project in this window')
  expect(io.write).not.toHaveBeenCalled()
  expect(io.download).not.toHaveBeenCalled()
})
it('rejects another project or child frame before looking up media or opening a dialog', async () => {
  await expect(exportSceneClips(event('app://work/?projectId=other'), request)).rejects.toThrow('当前窗口项目')
  await expect(exportSceneClips(event('app://work/?projectId=p', {}), request)).rejects.toThrow('当前窗口项目')
  expect(io.save).not.toHaveBeenCalled()
  expect(io.readProject).not.toHaveBeenCalled()
})
it('canceling the save dialog never starts reading clips', async () => {
  io.save.mockResolvedValue({ canceled: true })
  await expect(exportSceneClips(event('app://work/?projectId=p'), request)).resolves.toEqual({ canceled: true })
  expect(io.write).not.toHaveBeenCalled()
  expect(io.download).not.toHaveBeenCalled()
})
it('uses the saved video take even if the caller supplies a different media URL', async () => {
  io.save.mockResolvedValue({ canceled: false, filePath: 'scene.zip' })
  await exportSceneClips(event('app://work/?projectId=p'), { ...request, clips: [{ ...request.clips[0], url: 'https://other.invalid' }] })
  expect(io.write.mock.calls[0][1].clips[0].result.url).toBe('oxlyc-local://asset/p/v.mp4')
})
