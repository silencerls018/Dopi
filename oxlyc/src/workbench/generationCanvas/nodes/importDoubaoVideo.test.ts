import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../../../desktop/activeProject'
import * as duration from '../../../media/videoDurationProbe'
import * as feedback from '../../../ui/toast'
import * as assets from '../../api/assetUploadApi'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { clearPendingRetryImports, GENERATION_CANVAS_VIDEO_IMPORT_MAX_BYTES } from '../adapters/assetImportAdapter'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { importDoubaoVideo } from './importDoubaoVideo'

const source: GenerationCanvasNode = {
  id: 'v', kind: 'video', title: '原视频', position: { x: 10, y: 20 }, categoryId: 'shots',
  status: 'recoverable', runs: [{ id: 'r1', status: 'recoverable', taskId: 't1', startedAt: 1, updatedAt: 2 }],
}
const video = new File(['clip'], '片段.MP4')
const nodes = () => useGenerationCanvasStore.getState().nodes
const picker = () => ({ click: vi.fn(), files: [video], onchange: vi.fn(), oncancel: vi.fn() })
let input: ReturnType<typeof picker>

describe('importDoubaoVideo', () => {
  beforeEach(() => {
    input = picker()
    vi.stubGlobal('document', { createElement: () => input })
    vi.spyOn(feedback, 'toast').mockImplementation(() => {})
    vi.spyOn(duration, 'readVideoDurationSeconds').mockResolvedValue(4)
    vi.spyOn(assets, 'importWorkbenchLocalAssetFile').mockResolvedValue({
      id: 'asset', name: video.name, userId: 'local', createdAt: '', updatedAt: '',
      data: { url: 'oxlyc-local://asset/p/clip.mp4' },
    })
    setDesktopActiveProjectId('p')
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'c', canvases: [] })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [source], edges: [], groups: [] })
  })

  afterEach(() => {
    clearPendingRetryImports()
    setDesktopActiveProjectId('')
    useProjectCanvasStore.setState({ projectId: '', activeCanvasId: 'canvas-1-1', canvases: [] })
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens one video picker and imports a separate local asset while preserving the receipt', async () => {
    const original = structuredClone(nodes()[0])
    const pending = importDoubaoVideo(source)
    expect(input.click).toHaveBeenCalledOnce()
    expect(input).toMatchObject({ type: 'file', multiple: false, accept: expect.stringContaining('.mp4') })
    expect(assets.importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
    input.onchange()
    await pending
    expect(nodes()).toHaveLength(2)
    expect(nodes()[0]).toEqual(original)
    const created = nodes()[1]
    expect(assets.importWorkbenchLocalAssetFile).toHaveBeenCalledWith(video, video.name, { projectId: 'p', ownerNodeId: created.id })
    expect(created).toMatchObject({ kind: 'asset', categoryId: 'shots', status: 'success',
      result: { type: 'video', url: 'oxlyc-local://asset/p/clip.mp4' }, meta: { source: 'asset-upload', videoDuration: 4 } })
    expect(created.position.x).toBeGreaterThan(source.position.x)
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'success')
  })

  it('does nothing when cancelled', async () => {
    const pending = importDoubaoVideo(source)
    input.oncancel()
    await pending
    expect(feedback.toast).not.toHaveBeenCalled()
    expect(assets.importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
  })

  it('respects canvas categories that cannot receive videos', async () => {
    await importDoubaoVideo({ ...source, categoryId: 'cast' })
    expect(input.click).not.toHaveBeenCalled()
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'info')
  })

  it.each([
    ['canvas', () => useProjectCanvasStore.setState({ activeCanvasId: 'other' })],
    ['project', () => useProjectCanvasStore.setState({ projectId: 'other' })],
    ['desktop project', () => setDesktopActiveProjectId('other')],
    ['source', () => useGenerationCanvasStore.setState({ nodes: [] })],
    ['run', () => useGenerationCanvasStore.setState({ nodes: [{ ...source, runs: [] }] })],
  ] as const)('does not import when the %s changes during selection', async (_, change) => {
    const pending = importDoubaoVideo(source)
    change()
    input.onchange()
    await pending
    expect(assets.importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'info')
  })

  it.each([
    [new File(['image'], 'image.png', { type: 'video/mp4' })],
    [new File(['image'], 'image.mp4', { type: 'image/png' })],
    [new File([], 'empty.mp4')],
    [video, video],
  ])('rejects invalid selections even if the dialog filter was bypassed', async (...files) => {
    const pending = importDoubaoVideo(source)
    input.files = files
    input.onchange()
    await pending
    expect(assets.importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'warning')
  })

  it('uses the canvas size limit without allocating a large file', async () => {
    const pending = importDoubaoVideo(source)
    input.files = [Object.defineProperty(new File(['clip'], 'large.mp4'), 'size', { value: GENERATION_CANVAS_VIDEO_IMPORT_MAX_BYTES + 1 })]
    input.onchange()
    await pending
    expect(assets.importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'info')
  })

  it('reports copy failure once and leaves the original task recoverable', async () => {
    vi.mocked(assets.importWorkbenchLocalAssetFile).mockRejectedValue(new Error('copy failed'))
    const pending = importDoubaoVideo(source)
    input.onchange()
    await pending
    expect(nodes()[0].status).toBe('recoverable')
    expect(nodes()[1]).toMatchObject({ status: 'error', meta: { retryableImport: true } })
    expect(feedback.toast).toHaveBeenCalledOnce()
    expect(feedback.toast).toHaveBeenCalledWith(expect.any(String), 'error')
  })
})
