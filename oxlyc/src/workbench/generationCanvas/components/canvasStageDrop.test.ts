import type { DragEvent } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag } from '../../assets/assetLibraryDrag'
import { WORKSPACE_FILE_DRAG_MIME } from '../../explorer/workspaceFileDrag'
import { getGenerationNodeDefaultSize, NODE_RENDER_SAFETY } from '../model/generationNodeKinds'
import { resolveNodeFootprintSize } from '../nodes/nodeSizing'
import { MAX_NODE_HEIGHT, MAX_NODE_WIDTH } from '../nodes/mediaPreviewSize'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { planTidyCategory } from '../store/tidyCanvasLayout'
import {
  importMarkdownDocumentsToGenerationCanvas,
  handleCanvasStageDrop,
  isMarkdownCanvasFile,
  resolveAssetLibraryDropPosition,
} from './canvasStageDrop'

describe('Markdown canvas files', () => {
  it('recognizes Markdown by MIME or extension', () => {
    expect(isMarkdownCanvasFile({ name: 'notes.md', type: '' })).toBe(true)
    expect(isMarkdownCanvasFile({ name: 'README.MARKDOWN', type: 'text/plain' })).toBe(true)
    expect(isMarkdownCanvasFile({ name: 'draft', type: 'text/markdown' })).toBe(true)
    expect(isMarkdownCanvasFile({ name: 'notes.txt', type: 'text/plain' })).toBe(false)
  })

  it('creates an editable rich-text node and preserves Markdown structure', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    const nodeIds = importMarkdownDocumentsToGenerationCanvas(
      [{ name: 'outline.md', markdown: '# 标题\n\n- 第一项\n- 第二项\n\n**重点**' }],
      { basePosition: { x: 120, y: 160 }, categoryId: 'writing' },
    )

    const node = useGenerationCanvasStore.getState().nodes[0]
    expect(nodeIds).toEqual([node?.id])
    expect(node).toMatchObject({
      kind: 'text',
      title: 'outline',
      prompt: '# 标题\n\n- 第一项\n- 第二项\n\n**重点**',
      categoryId: 'writing',
      meta: { source: 'markdown-file', fileName: 'outline.md' },
    })
    expect(node?.contentJson?.content?.map((block) => (block as { type?: string }).type)).toEqual([
      'heading',
      'bulletList',
      'paragraph',
    ])
  })
})

describe('canvas drop placement', () => {
  it('uses the same geometry as Tidy for imported Markdown editors, anchored at the drop', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    const basePosition = { x: 120, y: 180 }
    const docs = Array.from({ length: 8 }, (_, i) => ({ name: `场次${i}.md`, markdown: `# 场次 ${i}` }))
    importMarkdownDocumentsToGenerationCanvas(docs, { basePosition, categoryId: 'writing' })
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(docs.length)
    expect(state.nodes[0].position).toEqual(basePosition)
    const { positions, summary } = planTidyCategory(state, { mode: 'flow', targetAspect: 1.6 })
    const first = positions.get(state.nodes[0].id)!
    expect(summary.beforeOverlapCount).toBe(0)
    expect(new Set(state.nodes.map(n => n.position.x)).size).toBeGreaterThan(1)
    expect(new Set(state.nodes.map(n => n.position.y)).size).toBeGreaterThan(1)
    for (const node of state.nodes) {
      const tidy = positions.get(node.id)!
      expect(node.position).toEqual({ x: basePosition.x + tidy.x - first.x, y: basePosition.y + tidy.y - first.y })
    }
  })

  it('keeps the grabbed point under the mouse cursor', () => {
    const size = getGenerationNodeDefaultSize('asset')
    const cursor = { x: 640, y: 480 }
    const anchor = { xRatio: 0.25, yRatio: 0.75 }
    const position = resolveAssetLibraryDropPosition(cursor, anchor)

    expect(position.x + size.width * anchor.xRatio).toBe(cursor.x)
    expect(position.y + size.height * anchor.yRatio).toBe(cursor.y)
  })
})

describe('asset library canvas drop', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  })

  it('creates a playable audio node when an audio asset is dragged onto the canvas', () => {
    const raw = serializeAssetLibraryDrag({
      kind: 'audio',
      name: 'voice.wav',
      renderUrl: 'oxlyc-local://asset/project-1/assets/voice.wav',
      origin: { source: 'project', projectId: 'project-1', relativePath: 'assets/voice.wav' },
      audioTag: 'voice',
      dragAnchor: { xRatio: 0.5, yRatio: 0.5 },
    })
    const event = {
      clientX: 510,
      clientY: 220,
      currentTarget: { getBoundingClientRect: () => ({ left: 10, top: 20 }) },
      dataTransfer: {
        getData: (type: string) => type === ASSET_LIBRARY_DRAG_MIME ? raw : '',
        files: [],
      },
      preventDefault: () => undefined,
      stopPropagation: () => undefined,
    } as unknown as DragEvent<HTMLDivElement>

    handleCanvasStageDrop(event, {
      readOnly: false,
      offset: { x: 0, y: 0 },
      zoom: 1,
      activeCategoryId: 'audio',
    })

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(1)
    expect(state.nodes[0]).toMatchObject({
      kind: 'audio',
      title: 'voice',
      position: resolveAssetLibraryDropPosition({ x: 500, y: 200 }, { xRatio: 0.5, yRatio: 0.5 }, 'audio'),
      categoryId: 'audio',
      status: 'success',
      result: { type: 'audio', url: 'oxlyc-local://asset/project-1/assets/voice.wav' },
      meta: { audioTag: 'voice', workspaceRelativePath: 'assets/voice.wav' },
    })
    expect(state.selectedNodeIds).toEqual([state.nodes[0]?.id])
  })

  it('anchors a workspace drop at the pointer and reserves room for the preview before it decodes', () => {
    const store = useGenerationCanvasStore.getState()
    const anchor = { x: 100, y: 100 }
    const blocker = store.addNode({ kind: 'asset', categoryId: 'shots', position: { x: 550, y: 100 }, exactPosition: true })
    const raw = JSON.stringify({ projectId: 'p', relativePath: 'photo.png', name: 'photo.png', kind: 'image' })
    const drop = (clientX: number) => handleCanvasStageDrop({
      clientX, clientY: anchor.y,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
      dataTransfer: { getData: (type: string) => type === WORKSPACE_FILE_DRAG_MIME ? raw : '', files: [] },
      preventDefault: () => undefined, stopPropagation: () => undefined,
    } as unknown as DragEvent<HTMLDivElement>, {
      readOnly: false, offset: { x: 0, y: 0 }, zoom: 1, activeCategoryId: 'shots',
    })
    drop(anchor.x)
    drop(-1000)
    const [, shifted, free] = useGenerationCanvasStore.getState().nodes
    expect(free.position).toEqual({ x: -1000, y: anchor.y })
    const size = resolveNodeFootprintSize(blocker)
    expect(shifted.position.x + MAX_NODE_WIDTH <= blocker.position.x || shifted.position.x >= blocker.position.x + size.width
      || shifted.position.y + MAX_NODE_HEIGHT <= blocker.position.y || shifted.position.y >= blocker.position.y + size.height).toBe(true)
  })

  it('places mixed media in their workflow lanes and avoids the existing canvas', () => {
    const store = useGenerationCanvasStore.getState()
    const anchor = { x: 100, y: 100 }
    const original = store.addNode({ kind: 'asset', categoryId: 'shots', position: anchor, exactPosition: true })
    const raw = serializeAssetLibraryDrag([
      { kind: 'audio', name: 'b.wav', renderUrl: 'asset://b', origin: { source: 'canvas', nodeId: 'b' } },
      { kind: 'video', name: 'c.mp4', renderUrl: 'asset://c', origin: { source: 'canvas', nodeId: 'c' } },
      { kind: 'image', name: 'a.png', renderUrl: 'asset://a', origin: { source: 'canvas', nodeId: 'a' } },
    ])
    handleCanvasStageDrop({
      clientX: anchor.x, clientY: anchor.y,
      currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
      dataTransfer: { getData: (type: string) => type === ASSET_LIBRARY_DRAG_MIME ? raw : '', files: [] },
      preventDefault: () => undefined, stopPropagation: () => undefined,
    } as unknown as DragEvent<HTMLDivElement>, {
      readOnly: false, offset: { x: 0, y: 0 }, zoom: 1, activeCategoryId: 'shots',
    })
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes[0]).toMatchObject({ id: original.id, position: anchor })
    const [, audio, video, image] = state.nodes
    expect(video.position.y - image.position.y).toBeGreaterThanOrEqual(resolveNodeFootprintSize(image).height + NODE_RENDER_SAFETY)
    expect(audio.position.y - video.position.y).toBeGreaterThanOrEqual(resolveNodeFootprintSize(video).height + NODE_RENDER_SAFETY)
    expect(planTidyCategory(state, { mode: 'flow', targetAspect: 1.6 }).summary.beforeOverlapCount).toBe(0)
  })
})
