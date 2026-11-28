import type { DragEvent } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag } from '../../assets/assetLibraryDrag'
import { getGenerationNodeDefaultSize, getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  importMarkdownDocumentsToGenerationCanvas,
  handleCanvasStageDrop,
  isMarkdownCanvasFile,
  layoutAssetLibraryDropPositions,
  layoutDocumentDropPositions,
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

describe('layoutDocumentDropPositions', () => {
  it('lays multiple document drop positions into a non-overlapping grid', () => {
    const positions = layoutDocumentDropPositions({ x: 120, y: 180 }, 5)
    const footprint = getGenerationNodeFootprintSize('asset')

    expect(positions).toHaveLength(5)
    expect(positions[0]).toEqual({ x: 120, y: 180 })
    expect(positions[1].x - positions[0].x).toBeGreaterThanOrEqual(footprint.width)
    expect(positions[3].y - positions[0].y).toBeGreaterThanOrEqual(footprint.height)

    for (let i = 0; i < positions.length; i += 1) {
      for (let j = i + 1; j < positions.length; j += 1) {
        const separatedX =
          positions[i].x + footprint.width <= positions[j].x ||
          positions[j].x + footprint.width <= positions[i].x
        const separatedY =
          positions[i].y + footprint.height <= positions[j].y ||
          positions[j].y + footprint.height <= positions[i].y
        expect(separatedX || separatedY).toBe(true)
      }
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
      position: { x: 240, y: 156 },
      categoryId: 'audio',
      status: 'success',
      result: { type: 'audio', url: 'oxlyc-local://asset/project-1/assets/voice.wav' },
      meta: { audioTag: 'voice', workspaceRelativePath: 'assets/voice.wav' },
    })
    expect(state.selectedNodeIds).toEqual([state.nodes[0]?.id])
  })

  it('spaces mixed visual and audio assets without overlap', () => {
    const positions = layoutAssetLibraryDropPositions(
      { x: 100, y: 100 },
      [
        { kind: 'image', name: 'a.png', renderUrl: 'asset://a', origin: { source: 'canvas', nodeId: 'a' } },
        { kind: 'audio', name: 'b.wav', renderUrl: 'asset://b', origin: { source: 'canvas', nodeId: 'b' } },
      ],
    )
    const audioFootprint = getGenerationNodeFootprintSize('audio')
    expect(positions[1]!.x - positions[0]!.x).toBeGreaterThanOrEqual(audioFootprint.width)
  })
})
