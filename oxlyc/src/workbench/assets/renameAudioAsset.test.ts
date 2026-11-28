import { beforeEach, expect, it } from 'vitest'
import { createProjectCanvas, hydrateProjectCanvases, serializeProjectCanvases, switchProjectCanvas } from '../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { canvasNodeToAssetRefs, type AssetRef } from './assetTypes'
import { renameAudioAsset } from './renameAudioAsset'

const url = 'oxlyc-local://asset/p/original.wav'
const source: GenerationCanvasNode = { id: 'sound', kind: 'audio', title: 'original.wav', position: { x: 1, y: 2 },
  result: { id: 'a', type: 'audio', url, createdAt: 1 } }
beforeEach(() => {
  const current = hydrateProjectCanvases('p', { ...createDefaultWorkbenchProjectPayload(), generationCanvas: { nodes: [source], edges: [], groups: [] } })
  useGenerationCanvasStore.getState().restoreSnapshot(current)
})
it('renames audio from another scene, keeps its file URL, and persists the extensionless name after reload', () => {
  const ref = canvasNodeToAssetRefs(source)[0]
  expect(ref.name).toBe('original')
  createProjectCanvas('1-2')
  renameAudioAsset('p', 'canvas-1-1', ref, ' 风声.v2.wav ')
  switchProjectCanvas('canvas-1-1')
  expect(useGenerationCanvasStore.getState().nodes[0]).toMatchObject({ title: '风声.v2', result: { url } })
  expect(serializeProjectCanvases().audioAssetNames).toEqual({ [url]: '风声.v2' })
})
it('allows a file-only audio asset to be named without adding a canvas node', () => {
  const ref: AssetRef = { id: 'project-file', source: 'project', kind: 'audio', name: '哦', renderUrl: url,
    origin: { source: 'project', projectId: 'p', relativePath: 'original.wav' } }
  renameAudioAsset('p', 'canvas-1-1', ref, '旁白.mp3')
  expect(serializeProjectCanvases().audioAssetNames?.[url]).toBe('旁白')
  expect(useGenerationCanvasStore.getState().nodes.map(node => node.title)).toEqual(['original.wav'])
})

it('renames a historical recording independently of the current node title', () => {
  const previous = { ...source.result!, id: 'previous', url: url + '?take=1' }
  const store = useGenerationCanvasStore.getState()
  store.updateNode(source.id, { history: [previous] })
  const ref = canvasNodeToAssetRefs(useGenerationCanvasStore.getState().nodes[0]).find(asset => asset.renderUrl === previous.url)!
  renameAudioAsset('p', 'canvas-1-1', ref, '第一版')
  expect(serializeProjectCanvases().audioAssetNames?.[previous.url]).toBe('第一版')
  expect(useGenerationCanvasStore.getState().nodes[0].title).toBe(source.title)
})
