import { describe, expect, it } from 'vitest'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveNodeRenderKind } from '../nodes/resolveRenderKind'
import { independentNodeCopy } from './independentNodeCopy'

const url = 'oxlyc-local://asset/film/cast/a.png'
const image: GenerationCanvasNode = {
  id: 'hero', kind: 'image', categoryId: 'cast', title: '演员', prompt: '夕阳下的背影',
  renderKind: 'character-card', position: { x: 2, y: 3 }, size: { width: 384, height: 216 },
  result: { id: 'r', type: 'image', url, createdAt: 12, taskId: 'task', assetId: 'card', raw: { providerTaskId: 'job' } },
  history: [{ id: 'old', type: 'image', url: 'https://test/old.png', createdAt: 6 }],
  status: 'running', runs: [{ id: 'run', status: 'running', startedAt: 20, updatedAt: 21 }],
  progress: { taskId: 'task', runId: 'run', updatedAt: 21 }, locked: true, groupId: 'group', shotIndex: 8,
  derivedFrom: 'first', regeneratedFrom: 'second', references: ['parent', 'other:r', url],
  meta: { modelKey: 'fixture', seed: 42, aspect_ratio: '16:9', visualTag: 'character',
    assetId: 'card', dramaAssetId: 'card', dramaFollowCardId: 'card', dramaCategoryImage: url,
    classificationMirrorOf: 'mirror', projectReferenceProxy: true, storyboardOrigin: { id: 'hero' },
    storyboardKeyframe: true, sourceNodeId: 'parent', markdownPromptSourceNodeId: 'text', capabilityGenerationId: 'job',
    firstFrameRef: 'parent', referenceImageUrls: [url], videoAssetBindings: [{ id: 'card' }] },
}

describe('independent canvas paste', () => {
  it('keeps the visible result and model settings, with no live tasks, references, original location or history', () => {
    const before = structuredClone(image)
    const copy = independentNodeCopy(image, 'new', 'shots')
    expect(copy).toMatchObject({ id: 'new', kind: 'image', categoryId: 'shots', position: image.position, size: image.size,
      title: image.title, prompt: image.prompt, status: 'success', references: [], history: [], runs: [] })
    expect(copy.result).toEqual({ id: 'r', type: 'image', url, createdAt: 12 })
    expect(copy.meta).toEqual({ modelKey: 'fixture', seed: 42, aspect_ratio: '16:9',
      visualTagSource: 'manual', canvasVisualTagOverride: true })
    for (const key of ['derivedFrom', 'regeneratedFrom', 'shotIndex', 'groupId', 'locked', 'progress'] as const)
      expect(copy[key]).toBeUndefined()
    copy.result!.url = 'changed'
    copy.size!.height++
    expect(image).toEqual(before)
  })

  it('reclassifies only eligible image cards and never transfers an unfinished job', () => {
    const copy = independentNodeCopy({ ...image, result: undefined }, 'new', 'scene')
    expect(copy.status).toBe('idle')
    expect(copy.result).toBeUndefined()
    expect(copy.meta?.visualTag).toBe('scene')
    expect(resolveNodeRenderKind(copy)).toBe('scene-card')
  })

  it('keeps only the current legacy preview and never revives a cleared result', () => {
    const legacy = { ...image, result: undefined, status: 'success' as const }
    const copy = independentNodeCopy(legacy, 'new', 'shots')
    expect(copy.result).toEqual(image.history![0])
    expect(copy.history).toEqual([])
    expect(independentNodeCopy({ ...legacy, status: 'idle' }, 'empty', 'shots').result).toBeUndefined()
  })

  it('provides only the one-time workflow clone scope and only on workflow nodes', () => {
    const scope = { projectId: 'film', canvasId: 'c', nodeId: 'work' }
    const meta = { comfyuiDraftRef: { ...scope, runs: ['old'] }, comfyuiDeliveredIds: ['old'] }
    const work: GenerationCanvasNode = { id: 'work', kind: 'comfyui', title: '工作流', position: image.position, meta }
    expect(independentNodeCopy(work, 'new', 'shots').meta).toEqual({ comfyuiDraftRef: scope })
    expect(independentNodeCopy({ ...work, kind: 'text' }, 'new', 'shots').meta).toEqual({})
  })

  it('turns bound mentions into plain names, keeping authored text and ordinary links intact', () => {
    const card = buildDramaCardReference('film', 'card', '客厅')
    const prompt = encodeMention(card) + '，' + encodeMention(url) + '主角走进房间\nhttps://example.org/shot'
    const copy = independentNodeCopy({ ...image, kind: 'video', prompt, categoryId: 'shots', renderKind: undefined,
      meta: { magicReferenceBindings: [{ name: '主角', url, nodeId: 'hero' }], videoDuration: 5, firstFrameUrl: url },
      result: { id: 'v', type: 'video', url: 'https://test/movie.mp4', durationSeconds: 5, createdAt: 9 } }, 'new', 'prop')
    expect(copy.prompt).toBe('客厅，主角走进房间\nhttps://example.org/shot')
    expect(copy.meta).toEqual({ videoDuration: 5 })
    expect(copy.result?.url).toBe('https://test/movie.mp4')
    expect(resolveNodeRenderKind(copy)).toBe('shot-frame')
  })

  it('retains inline document images and script files without bringing over reference chips', () => {
    const picture = { type: 'image', attrs: { src: url } }
    const chip = { type: 'assetMention', attrs: { url, referenceCaption: '主角' } }
    const body = { type: 'doc' as const, content: [picture, { type: 'paragraph', content: [chip] }] }
    const text: GenerationCanvasNode = { id: 'text', kind: 'text', title: '剧本', position: image.position, contentJson: body }
    const copy = independentNodeCopy(text, 'new', 'cast')
    expect(copy.contentJson?.content).toEqual([picture, { type: 'paragraph', content: [{ type: 'text', text: '主角' }] }])
    expect(body.content[1]).toEqual({ type: 'paragraph', content: [chip] })
    const meta = { source: 'script-file', scriptFormat: 'TXT', scriptSizeBytes: 7, scriptUrl: 'oxlyc-local://asset/film/story.txt' }
    expect(independentNodeCopy({ ...text, meta }, 'file', 'shots').meta).toEqual(meta)
  })

  it('keeps a whiteboard editable without sharing its layers or the original job', () => {
    const whiteboardState = { layers: [{ id: 'layer', name: '底图' }], canvasAssets: [{ url }], strokes: [] }
    const board: GenerationCanvasNode = { id: 'b', kind: 'whiteboard', title: '画板', position: image.position,
      meta: { whiteboardState, sourceNodeId: 'hero', cthinkRun: { runId: 'job' } } }
    const copy = independentNodeCopy(board, 'new', 'cast')
    expect(copy.meta).toEqual({ whiteboardState })
    expect(resolveNodeRenderKind(copy)).toBe('whiteboard-card')
    const layers = (copy.meta?.whiteboardState as typeof whiteboardState).layers
    layers[0].name = '新底图'
    expect(whiteboardState.layers[0].name).toBe('底图')
  })
})
