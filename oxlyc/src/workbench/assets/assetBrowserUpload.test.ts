import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { AssetRef } from './assetTypes'
import { filterBrowserUploadFiles, findReusableProjectAsset, uploadAssetsForBrowserTab } from './assetBrowserUpload'
import { saveAudioClassifications } from './audioClassifications'
vi.mock('./audioClassifications', () => ({ saveAudioClassifications: vi.fn().mockResolvedValue(undefined) }))

function projectAsset(overrides: Partial<AssetRef> = {}): AssetRef {
  return {
    id: 'project/role.png',
    kind: 'image',
    name: 'role.png',
    size: 3,
    renderUrl: 'oxlyc-local://asset/project-1/assets/imported/role.png',
    source: 'project',
    origin: { source: 'project', projectId: 'project-1', relativePath: 'assets/imported/role.png' },
    ...overrides,
  }
}

describe('asset browser uploads', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
  })

  it('limits uploads to the active category and removes duplicates in one selection', async () => {
    const image = new File([new Uint8Array([1, 2, 3])], 'role.png', { type: 'image/png' })
    const duplicate = new File([new Uint8Array([1, 2, 3])], 'role.png', { type: 'image/png' })
    const video = new File([new Uint8Array([1])], 'clip.mp4', { type: 'video/mp4' })
    const sameName = new File([new Uint8Array([3, 2, 1])], 'role.png', { type: 'image/png' })
    const result = await filterBrowserUploadFiles([image, duplicate, sameName, video], 'character')
    expect(result.files.map((item) => item.file)).toEqual([image, sameName])
    expect(result.skippedDuplicateCount).toBe(1)
    expect(result.skippedTypeCount).toBe(1)
  })

  it('finds a reusable project file by kind, normalized name, and size', () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'ROLE.PNG', { type: 'image/png' })
    expect(findReusableProjectAsset(file, 'image', [projectAsset()])?.id).toBe('project/role.png')
    expect(findReusableProjectAsset(file, 'video', [projectAsset()])).toBeNull()
  })

  it('reuses one physical file and creates at most one character-canvas reference', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'role.png', { type: 'image/png' })
    const options = { tab: 'character' as const, projectId: 'project-1', projectAssets: [projectAsset()] }
    const first = await uploadAssetsForBrowserTab([file], options)
    const second = await uploadAssetsForBrowserTab([file], options)

    expect(first).toMatchObject({ uploadedCount: 0, reusedCount: 1, createdReferenceCount: 1 })
    expect(second).toMatchObject({ uploadedCount: 0, reusedCount: 1, createdReferenceCount: 0 })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({
      categoryId: 'cast',
      meta: { visualTag: 'character' },
      result: { type: 'image', url: projectAsset().renderUrl },
    })
  })

  it('retags an existing reference instead of creating a duplicate category node', async () => {
    const asset = projectAsset()
    const existingNode = useGenerationCanvasStore.getState().addNode({
      kind: 'asset',
      categoryId: 'cast',
      meta: { visualTag: 'prop' },
      select: false,
    })
    useGenerationCanvasStore.getState().updateNode(existingNode.id, {
      result: {
        id: 'existing-role',
        type: 'image',
        url: asset.renderUrl,
        createdAt: Date.now(),
      },
    })

    const file = new File([new Uint8Array([1, 2, 3])], 'role.png', { type: 'image/png' })
    const result = await uploadAssetsForBrowserTab([file], {
      tab: 'character',
      projectId: 'project-1',
      projectAssets: [asset],
    })

    expect(result).toMatchObject({ uploadedCount: 0, reusedCount: 1, createdReferenceCount: 0 })
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({
      categoryId: 'cast',
      meta: { visualTag: 'character' },
      result: { url: asset.renderUrl },
    })
  })

  it('reuses one audio file and classifies it as character voice', async () => {
    const audio = projectAsset({
      id: 'voice.wav', kind: 'audio', name: 'voice.wav', size: 3, renderUrl: 'oxlyc-local://asset/project-1/voice.wav',
      origin: { source: 'project', projectId: 'project-1', relativePath: 'voice.wav' },
    })
    const file = new File([new Uint8Array([1, 2, 3])], 'voice.wav', { type: 'audio/wav' })
    const result = await uploadAssetsForBrowserTab([file], { tab: 'voice', projectId: 'project-1', projectAssets: [audio] })
    expect(result).toMatchObject({ uploadedCount: 0, reusedCount: 1, createdReferenceCount: 1 })
    expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ categoryId: 'audio', meta: { audioTag: 'voice' } })
    expect(saveAudioClassifications).toHaveBeenCalledWith('project-1', [audio], 'voice')
  })
})
