import type { WorkbenchAssetDto } from '../../api/assetUploadApi'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPendingRetryImports, filterImportableMediaFiles, importLocalMediaFilesToGenerationCanvas } from './assetImportAdapter'
import { useGenerationCanvasStore, __resetGenerationCanvasHistoryForTests } from '../store/generationCanvasStore'
import { createProjectCanvas, hydrateProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { setDesktopActiveProjectId } from '../../../desktop/activeProject'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { CanvasNodeTitle } from '../nodes/CanvasNodeTitle'
import { planTidyCategory } from '../store/tidyCanvasLayout'
import { defaultMediaSize } from '../nodes/mediaPreviewSize'

function makeImageFile(name = 'image.png', size = 1024): File {
  return new File([new Uint8Array(size)], name, {
    type: 'image/png',
    lastModified: 1,
  })
}

function makeVideoFile(name = 'clip.mp4', size = 4096): File {
  return new File([new Uint8Array(size)], name, {
    type: 'video/mp4',
    lastModified: 1,
  })
}

function makeAudioFile(name = 'voice.mp3', size = 2048): File {
  return new File([new Uint8Array(size)], name, { type: 'audio/mpeg', lastModified: 1 })
}

function importedAsset(file: File) {
  return {
    id: file.name, name: file.name, userId: 'local', createdAt: '', updatedAt: '',
    data: { url: `oxlyc-local://asset/project-1/${encodeURIComponent(file.name)}` },
  }
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

describe('importLocalMediaFilesToGenerationCanvas', () => {
  beforeEach(() => {
    clearPendingRetryImports()
    setDesktopActiveProjectId('project-1')
    useProjectCanvasStore.setState({ projectId: 'project-1', activeCanvasId: 'canvas-1', canvases: [] })
    __resetGenerationCanvasHistoryForTests()
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
  })

  afterEach(() => {
    clearPendingRetryImports()
    setDesktopActiveProjectId('')
    useProjectCanvasStore.setState({ projectId: '', activeCanvasId: 'canvas-1-1', canvases: [] })
  })

  it('removes only the last filename suffix and preserves the saved title in editable and read-only views', async () => {
    const file = makeVideoFile('海边.png.mp4')
    const result = await importLocalMediaFilesToGenerationCanvas([file], {
      basePosition: { x: 10, y: 20 },
      readVideoDuration: async () => 1,
      uploadFile: async () => importedAsset(file),
      recoverFile: async () => null,
    })
    expect(result.failedCount).toBe(0)
    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(node.title).toBe('海边.png')
    for (const editable of [true, false]) {
      const html = renderToStaticMarkup(createElement(CanvasNodeTitle, { nodeId: node.id, value: node.title, editable }))
      expect(html).toContain('>海边.png</span>')
    }
    expect(useGenerationCanvasStore.getState().nodes[0].title).toBe('海边.png')
    expect(node.meta?.fileName).toBe('海边.png.mp4')
  })

  it('does not persist a data URL before the local asset import finishes', async () => {
    let resolveUpload!: (asset: WorkbenchAssetDto) => void
    const uploadFile = vi.fn(() => new Promise<WorkbenchAssetDto>((resolve) => {
      resolveUpload = resolve
    }))
    const promise = importLocalMediaFilesToGenerationCanvas([makeImageFile()], {
      basePosition: { x: 10, y: 20 },
      createObjectUrl: () => 'blob:preview',
      revokeObjectUrl: vi.fn(),
      readImageDimensions: async () => ({ width: 1080, height: 1920 }),
      uploadFile,
      recoverFile: async () => null,
    })

    await vi.waitFor(() => {
      expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
      expect(uploadFile).toHaveBeenCalledTimes(1)
    })

    const uploadingNode = useGenerationCanvasStore.getState().nodes[0]
    expect(uploadingNode.size).toEqual({ width: 292.5, height: 520 })
    expect(uploadingNode.result?.url).toBeUndefined()
    expect(uploadingNode.history).toEqual([])
    expect(uploadingNode.meta?.uploadStatus).toBe('uploading')

    resolveUpload({
      id: 'asset-1',
      name: 'image',
      userId: 'local',
      createdAt: '',
      updatedAt: '',
      data: { url: 'oxlyc-local://asset/project-1/image.png' },
    })
    await promise

    const uploadedNode = useGenerationCanvasStore.getState().nodes[0]
    expect(uploadedNode.size).toEqual(uploadingNode.size)
    expect(uploadedNode.meta).toMatchObject({ imageWidth: 1080, imageHeight: 1920, previewHeight: 520 })
    expect(uploadedNode.result?.url).toBe('oxlyc-local://asset/project-1/image.png')
    expect(uploadedNode.result?.url?.startsWith('data:')).toBe(false)
  })

  it('imports a video file as a video asset node and records real duration', async () => {
    const uploadFile = vi.fn(async () => ({
      id: 'asset-v',
      name: 'clip',
      userId: 'local',
      createdAt: '',
      updatedAt: '',
      data: { url: 'oxlyc-local://asset/project-1/clip.mp4' },
    }))
    await importLocalMediaFilesToGenerationCanvas([makeVideoFile()], {
      basePosition: { x: 10, y: 20 },
      createObjectUrl: () => 'blob:preview',
      revokeObjectUrl: vi.fn(),
      readImageDimensions: async () => null,
      readVideoDuration: async () => 12.5,
      uploadFile,
      recoverFile: async () => null,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(node.result?.type).toBe('video')
    expect(node.result?.url).toBe('oxlyc-local://asset/project-1/clip.mp4')
    expect(node.meta?.videoDuration).toBe(12.5)
  })

  it('tags uploads on the chosen sound tab and only reveals successfully copied files', async () => {
    const onMediaImported = vi.fn()
    const files = [makeAudioFile('first.mp3'), makeAudioFile('failed.mp3'), makeAudioFile('last.mp3')]
    const result = await importLocalMediaFilesToGenerationCanvas(files, {
      basePosition: { x: 25, y: 40 }, categoryId: 'audio', audioTag: 'voice', onMediaImported,
      uploadFile: async file => {
        if (file === files[1]) throw new Error('copy failed')
        return importedAsset(file)
      },
      recoverFile: async () => null,
    })
    expect(result.failedCount).toBe(1)
    expect(onMediaImported).toHaveBeenCalledExactlyOnceWith([result.created[0].node.id, result.created[2].node.id])
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes.every(node => node.categoryId === 'audio' && node.meta?.audioTag === 'voice')).toBe(true)
    expect(nodes[1].status).toBe('error')
  })

  it('imports an audio file as a playable audio node', async () => {
    const uploadFile = vi.fn(async () => ({
      id: 'asset-a', name: 'voice', userId: 'local', createdAt: '', updatedAt: '',
      data: { url: 'oxlyc-local://asset/project-1/voice.mp3' },
    }))
    await importLocalMediaFilesToGenerationCanvas([makeAudioFile()], {
      basePosition: { x: 10, y: 20 }, uploadFile, recoverFile: async () => null,
    })

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(node.kind).toBe('audio')
    expect(node.result?.type).toBe('audio')
    expect(node.result?.url).toBe('oxlyc-local://asset/project-1/voice.mp3')
    expect(node.meta?.audioFilename).toBe('voice.mp3')
  })

  it('imports every file in a large mixed drop with bounded decoding and copying', async () => {
    const files = Array.from({ length: 25 }, (_, index) => index % 3 === 0
      ? makeImageFile(`照片.${index}.PNG`) : index % 3 === 1
        ? makeVideoFile(`片段.${index}.MP4`) : makeAudioFile(`声音.${index}.mp3`))
    let probes = 0, copies = 0, maxProbes = 0, maxCopies = 0
    const revoked = vi.fn()
    const uploaded = vi.fn(async (file: File) => {
      maxCopies = Math.max(maxCopies, ++copies)
      await nextTask()
      copies--
      return importedAsset(file)
    })
    const result = await importLocalMediaFilesToGenerationCanvas(files, {
      basePosition: { x: 10, y: 20 }, categoryId: 'shots',
      createObjectUrl: file => `blob:${file.name}`,
      revokeObjectUrl: revoked,
      readImageDimensions: async () => {
        maxProbes = Math.max(maxProbes, ++probes)
        await nextTask()
        probes--
        return { width: 600, height: 400 }
      },
      readVideoDuration: async () => 12.5,
      uploadFile: uploaded, recoverFile: async () => null,
    })

    expect(result.created).toHaveLength(25)
    expect(result.failedCount).toBe(0)
    expect(uploaded).toHaveBeenCalledTimes(25)
    expect(maxCopies).toBeGreaterThan(1)
    expect(maxCopies).toBeLessThanOrEqual(4)
    expect(maxProbes).toBeLessThanOrEqual(4)
    expect(revoked).toHaveBeenCalledTimes(9)
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes).toHaveLength(25)
    expect(new Set(nodes.map(node => `${node.position.x},${node.position.y}`)).size).toBe(25)
    expect(planTidyCategory(useGenerationCanvasStore.getState(), { mode: 'flow', targetAspect: 1.6 }).summary.beforeOverlapCount).toBe(0)
    nodes.forEach((node, index) => {
      expect(node.title).toBe(files[index].name.replace(/\.[^.]+$/, ''))
      expect(node.meta?.fileName).toBe(files[index].name)
      expect(node.result?.url).toBe(importedAsset(files[index]).data.url)
      expect(uploaded.mock.calls[index][0]).toBe(files[index])
    })
  })

  it('accepts distinct files with the same name, size and timestamp from one drop', () => {
    const first = makeImageFile('123.png')
    const second = makeImageFile('123.png')
    expect(filterImportableMediaFiles([first, second, first])).toEqual({
      files: [first, second], skippedDuplicateCount: 1, skippedTooLargeCount: 0,
    })
  })

  it('keeps decoded portrait and ultrawide videos clear even when size arrives after creation', async () => {
    const videos = Array.from({ length: 9 }, (_, i) => makeVideoFile(`clip-${i}.mp4`))
    const basePosition = { x: 120, y: 60 }
    await importLocalMediaFilesToGenerationCanvas([...videos, makeAudioFile()], {
      basePosition, uploadFile: async file => importedAsset(file), readVideoDuration: async () => 4,
    })
    const state = useGenerationCanvasStore.getState()
    const audio = state.nodes.find(n => n.kind === 'audio')
    const media = state.nodes.filter(n => n.categoryId === 'shots')
    expect(audio).toMatchObject({ categoryId: 'audio', position: basePosition })
    expect(media).toHaveLength(videos.length)
    expect(media[0].position).toEqual(basePosition)
    for (const [width, height] of [[900, 1600], [2560, 900]]) {
      const nodes = media.map(n => ({
        ...n, size: defaultMediaSize(width / height), result: { ...n.result!, width, height },
      }))
      expect(planTidyCategory({ ...state, nodes }, { mode: 'flow', targetAspect: 1.6 }).summary.beforeOverlapCount).toBe(0)
    }
  })

  it('keeps file validation and imports later files when one copy or metadata probe fails', async () => {
    const files = Array.from({ length: 10 }, (_, index) => makeVideoFile(`clip-${index}.mp4`))
    const tooLarge = makeVideoFile('too-large.mp4')
    Object.defineProperty(tooLarge, 'size', { value: 601 * 1024 * 1024 })
    const result = await importLocalMediaFilesToGenerationCanvas([...files, files[0], tooLarge], {
      basePosition: { x: 10, y: 20 },
      uploadFile: async file => {
        if (file.name === 'clip-1.mp4') throw new Error('copy failed')
        return importedAsset(file)
      },
      recoverFile: async () => { throw new Error('recovery failed') },
      readVideoDuration: async () => { throw new Error('metadata unavailable') },
    })
    expect(result.created).toHaveLength(10)
    expect(result.skippedDuplicateCount).toBe(1)
    expect(result.skippedTooLargeCount).toBe(1)
    expect(result.failedCount).toBe(1)
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes[1]).toMatchObject({ status: 'error', meta: { retryableImport: true } })
    expect(nodes[9]).toMatchObject({ title: 'clip-9', status: 'success' })
  })

  it('revokes failed image previews and still imports the original files', async () => {
    const revokeObjectUrl = vi.fn()
    const result = await importLocalMediaFilesToGenerationCanvas([makeImageFile('图.png')], {
      basePosition: { x: 0, y: 0 }, createObjectUrl: () => 'blob:failed', revokeObjectUrl,
      readImageDimensions: async () => { throw new Error('decode failed') },
      uploadFile: async file => importedAsset(file), recoverFile: async () => null,
    })
    expect(result.failedCount).toBe(0)
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:failed')
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ title: '图', status: 'success' })
  })

  it('does not create nodes in another canvas when image preparation finishes after switching', async () => {
    let finishProbe!: (value: null) => void
    const probe = vi.fn(() => new Promise<null>(resolve => { finishProbe = resolve }))
    const uploadFile = vi.fn(async (file: File) => importedAsset(file))
    const importing = importLocalMediaFilesToGenerationCanvas([makeImageFile()], {
      basePosition: { x: 0, y: 0 }, createObjectUrl: () => 'blob:preview', revokeObjectUrl: vi.fn(),
      readImageDimensions: probe, uploadFile,
    })
    await vi.waitFor(() => expect(probe).toHaveBeenCalledOnce())
    useProjectCanvasStore.setState({ activeCanvasId: 'canvas-2' })
    finishProbe(null)
    expect((await importing).created).toHaveLength(0)
    expect(uploadFile).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it('pins in-flight copies to their original project and stops queued files after a project switch', async () => {
    const releases: Array<() => void> = []
    const uploadFile = vi.fn((file: File, _name?: string, _meta?: { projectId?: string | null }) => new Promise<ReturnType<typeof importedAsset>>(resolve => {
      releases.push(() => resolve(importedAsset(file)))
    }))
    const importing = importLocalMediaFilesToGenerationCanvas(
      Array.from({ length: 12 }, (_, index) => makeVideoFile(`clip-${index}.mp4`)),
      { basePosition: { x: 0, y: 0 }, uploadFile, readVideoDuration: async () => null },
    )
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(4))
    for (const call of uploadFile.mock.calls) {
      expect(call[2]).toMatchObject({ projectId: 'project-1', ownerNodeId: expect.any(String) })
    }
    setDesktopActiveProjectId('project-2')
    useProjectCanvasStore.setState({ projectId: 'project-2', activeCanvasId: 'canvas-2' })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    releases.forEach(release => release())
    await importing
    expect(uploadFile).toHaveBeenCalledTimes(4)
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
  })

  it('keeps completed in-flight copies in their original scene after switching away and back', async () => {
    useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases('project-1', createDefaultWorkbenchProjectPayload()))
    const originalCanvas = useProjectCanvasStore.getState().activeCanvasId
    const releases: Array<() => void> = []
    const uploadFile = vi.fn((file: File) => new Promise<ReturnType<typeof importedAsset>>(resolve => {
      releases.push(() => resolve(importedAsset(file)))
    }))
    const onMediaImported = vi.fn()
    const importing = importLocalMediaFilesToGenerationCanvas([makeVideoFile('场景.mp4')], {
      basePosition: { x: 0, y: 0 }, uploadFile, readVideoDuration: async () => 10, onMediaImported,
    })
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledOnce())
    createProjectCanvas('另一画布')
    releases.forEach(release => release())
    expect((await importing).failedCount).toBe(0)
    expect(onMediaImported).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
    expect(switchProjectCanvas(originalCanvas)).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({
      title: '场景', status: 'success', result: { type: 'video', url: importedAsset(makeVideoFile('场景.mp4')).data.url },
      meta: { fileName: '场景.mp4', videoDuration: 10, uploadStatus: 'uploaded' },
    })
  })
})
