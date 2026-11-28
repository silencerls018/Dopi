import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { createMediaKey, indexMedia, organizeMedia, resolveMediaPath } from '../../../electron/assets/managedMedia'
import { getDesktopBridge } from '../../desktop/bridge'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { initManagedMediaSync } from './managedMediaSync'
import { applyMagicReferences } from './nodes/applyMagicReferences'
import { reconcileCanvasMagicReferences } from './nodes/automaticMagicReferences'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from './nodes/magicReferenceLinks'
import { useCanvasComposerPreference } from './store/canvasComposerPreference'
import { useGenerationCanvasStore } from './store/generationCanvasStore'

vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: vi.fn(), requireDesktopRuntime: vi.fn() }))

it('keeps a renamed project image after removing both nodes, then reconnects it by its saved name', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-managed-'))
  const file = path.join(root, '素材/未分类/123.png')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'local image')
  const key = createMediaKey(file)
  fs.writeFileSync(file + '.meta', JSON.stringify({ kind: 'upload', mediaKey: key }))
  indexMedia(root, key, file)
  const url = 'oxlyc-local://asset/p/' + key
  const organize = vi.fn(async ({ relativePath, title, tag }) => organizeMedia(root, relativePath, title, tag))
  vi.mocked(getDesktopBridge).mockReturnValue({ assets: { organize } } as unknown as ReturnType<typeof getDesktopBridge>)
  const graph = useGenerationCanvasStore.getState
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: '1-1', canvases: [], audioAssetNames: {} })
  graph().restoreSnapshot({ edges: [], groups: [], nodes: [
    { id: 'source', title: '123', kind: 'asset', position: { x: 0, y: 0 },
      result: { id: 'file', type: 'image', url, createdAt: 1 } },
    { id: 'video', title: '镜头', kind: 'video', position: { x: 0, y: 0 },
      prompt: '@老街', meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } },
  ] })
  const stop = initManagedMediaSync()
  try {
    const [mirror] = graph().applyVisualTagWithCategoryMirrors(['source'], 'character', 'cast')
    await vi.waitFor(() => expect(fs.existsSync(path.join(root, '素材/角色/123.png'))).toBe(true))
    graph().updateNode(mirror, { title: '老街' })
    await vi.waitFor(() => expect(graph().nodes.find(n => n.id === 'source')?.title).toBe('老街'))
    expect(fs.readFileSync(resolveMediaPath(root, key), 'utf8')).toBe('local image')
    graph().deleteNode('source')
    graph().deleteNode(mirror)
    useCanvasComposerPreference.getState().setAutomaticReferences(true)
    reconcileCanvasMagicReferences([{ id: key, name: '老街.png', kind: 'image', source: 'project', renderUrl: url,
      origin: { source: 'project', projectId: 'p', relativePath: '素材/角色/老街.png' } }], true)
    expect(graph().nodes.map(n => n.id)).toEqual(['video'])
    const fileName = path.basename(resolveMediaPath(root, key))
    const choices = buildProjectReferenceCandidates({ activeCanvasId: '1-1', currentNodes: graph().nodes, canvases: [],
      targetNodeId: 'video', projectAssets: [{ id: key, kind: 'image', name: fileName, semanticTag: 'character', url }] })
    const intents = findMagicReferenceIntents('@老街', choices)
    expect(applyMagicReferences('video', intents).connected).toBe(1)
    expect(graph().nodes.find(n => n.id !== 'video')).toMatchObject({ title: '老街', result: { url } })
    expect(graph().edges).toHaveLength(1)
  } finally {
    stop()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
