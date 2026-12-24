import type { DragEvent } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag } from '../../assets/assetLibraryDrag'
import { WORKSPACE_FILE_DRAG_MIME } from '../../explorer/workspaceFileDrag'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { importLocalMediaFilesToGenerationCanvas } from '../adapters/assetImportAdapter'
import { importWorkbenchLocalAssetFile } from '../../api/assetUploadApi'
import { toast } from '../../../ui/toast'
import { handleCanvasStageDrop } from './canvasStageDrop'

vi.mock('../../../ui/toast', () => ({ toast: vi.fn() }))
vi.mock('../adapters/assetImportAdapter', async (original) => ({ ...await original<typeof import('../adapters/assetImportAdapter')>(), importLocalMediaFilesToGenerationCanvas: vi.fn().mockResolvedValue({ created: [] }) }))
vi.mock('../../api/assetUploadApi', () => ({ importWorkbenchLocalAssetFile: vi.fn(), hostedAssetUrl: vi.fn() }))

function drop(category: string, data: Record<string, string> = {}, files: File[] = [], onMediaImported?: (ids: string[]) => void) {
  handleCanvasStageDrop({
    clientX: 240, clientY: 260,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    dataTransfer: { getData: (type: string) => data[type] || '', files },
    preventDefault: vi.fn(), stopPropagation: vi.fn(),
  } as unknown as DragEvent<HTMLDivElement>, {
    readOnly: false, offset: { x: 0, y: 0 }, zoom: 1, activeCategoryId: category,
    mediaImport: onMediaImported ? { onMediaImported } : undefined,
  })
}

describe('category-aware canvas drops', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  })

  it.each([
    ['audio', ['audio']], ['cast', ['image']], ['scene', ['image']], ['prop', ['image']], ['cat-6', ['image', 'video', 'audio']],
  ] as const)('filters a mixed asset batch in %s without dropping compatible assets', (category, expected) => {
    drop(category, { [ASSET_LIBRARY_DRAG_MIME]: serializeAssetLibraryDrag(['image', 'video', 'audio'].map((kind) => ({
      kind: kind as 'image' | 'video' | 'audio', name: kind, renderUrl: `asset://${kind}`, origin: { source: 'canvas', nodeId: kind },
    }))) })
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes.map((node) => node.result?.type)).toEqual(expected)
    expect(nodes.every((node) => node.categoryId === category)).toBe(true)
    expect(toast).toHaveBeenCalledTimes(category === 'cat-6' ? 0 : 1)
  })

  it.each(['audio', 'cast', 'scene', 'prop'])('rejects workspace video and Markdown before reading or creating in %s', (category) => {
    for (const [kind, name] of [['video', 'clip.mp4'], ['text', 'notes.md']]) {
      drop(category, { [WORKSPACE_FILE_DRAG_MIME]: JSON.stringify({ projectId: 'project', relativePath: name, name, kind }) })
    }
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
    expect(toast).toHaveBeenCalledTimes(2)
  })

  it.each([['audio', 'audio'], ['cast', 'image'], ['scene', 'image'], ['prop', 'image']] as const)('accepts a matching workspace file in %s', (category, kind) => {
    drop(category, { [WORKSPACE_FILE_DRAG_MIME]: JSON.stringify({ projectId: 'project', relativePath: 'asset', name: 'asset', kind }) })
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.type).toBe(kind)
    expect(toast).not.toHaveBeenCalled()
  })

  it.each([['audio', 'voice.wav'], ['cast', 'photo.png'], ['scene', 'photo.png'], ['prop', 'photo.png']] as const)('filters OS files before upload in %s', (category, acceptedName) => {
    const files = [new File(['x'], 'photo.png', { type: 'image/png' }), new File(['x'], 'voice.wav', { type: 'audio/wav' }), new File(['x'], 'clip.mp4', { type: 'video/mp4' }), new File(['# note'], 'note.md', { type: 'text/markdown' })]
    drop(category, {}, files)
    expect(importLocalMediaFilesToGenerationCanvas).toHaveBeenCalledExactlyOnceWith(
      [files.find((file) => file.name === acceptedName)], { basePosition: { x: 240, y: 260 }, categoryId: category },
    )
    expect(importWorkbenchLocalAssetFile).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledOnce()
  })

  it('rejects an entirely incompatible file batch without uploading', () => {
    drop('audio', {}, [new File(['x'], 'photo.png', { type: 'image/png' })])
    expect(importLocalMediaFilesToGenerationCanvas).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })

  it('reveals internal references from the project tree and library after attaching the audio', async () => {
    const onMediaImported = vi.fn()
    drop('audio', { [WORKSPACE_FILE_DRAG_MIME]: JSON.stringify({
      projectId: 'project', relativePath: 'sample.wav', name: 'sample.wav', kind: 'audio',
    }) }, [], onMediaImported)
    drop('audio', { [ASSET_LIBRARY_DRAG_MIME]: serializeAssetLibraryDrag([
      { kind: 'audio', name: 'a', renderUrl: 'asset://a', origin: { source: 'canvas', nodeId: 'a' } },
      { kind: 'image', name: 'b', renderUrl: 'asset://b', origin: { source: 'canvas', nodeId: 'b' } },
      { kind: 'audio', name: 'c', renderUrl: 'asset://c', origin: { source: 'canvas', nodeId: 'c' } },
    ]) }, [], onMediaImported)
    await vi.waitFor(() => expect(onMediaImported).toHaveBeenCalledTimes(2))
    const [tree, a, c] = useGenerationCanvasStore.getState().nodes
    expect(onMediaImported).toHaveBeenNthCalledWith(1, [tree.id])
    expect(onMediaImported).toHaveBeenNthCalledWith(2, [a.id, c.id])
    expect(importLocalMediaFilesToGenerationCanvas).not.toHaveBeenCalled()
  })
})
