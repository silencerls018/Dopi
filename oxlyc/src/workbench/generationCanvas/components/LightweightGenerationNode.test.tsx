import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { getNodeSize } from './generationCanvasGeometry'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { LightweightGenerationNode } from './LightweightGenerationNode'

vi.mock('react-i18next', async (importOriginal) => ({ ...await importOriginal<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../stickers/NodeStickers', () => ({ NodeStickers: () => null }))
vi.mock('../nodes/CanvasNodeTitle', () => ({ CanvasNodeTitle: ({ node }: { node: GenerationCanvasNode }) => <span>{node.title}</span> }))
vi.mock('../nodes/NodeVisualTagOutline', () => ({ NodeVisualTagOutline: () => null }))
vi.mock('../nodes/NodeVisualTagMenu', () => ({ useNodeVisualTagMenu: () => ({ onContextMenu: () => {}, menu: null }) }))
vi.mock('../nodes/useNodeDragResize', () => ({ useNodeDragResize: () => ({ handlePointerDown: () => {}, handlePointerMove: () => {}, handlePointerUp: () => {} }) }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ selectedNodeIds: [] }) } }))
vi.mock('../nodes/DeferredNodeMedia', () => ({ DeferredNodeImage: ({ src, previewSrc, displayWidth, className }: { src: string; previewSrc?: string; displayWidth: number; className: string }) =>
  <img data-cached-image={src} data-provider-preview={previewSrc} data-display-width={displayWidth} className={className} alt="" /> }))
vi.mock('../../../media/PerformanceVideoCover', () => ({ PerformanceVideoCover: ({ url }: { url: string }) => <div data-static-video-cover={url} /> }))

function makeNode(type: 'image' | 'video'): GenerationCanvasNode {
  return { id: 'overview-media', kind: type, title: 'Portrait preview', categoryId: 'shots',
    position: { x: 25, y: 40 }, size: { width: 270, height: 480 }, status: 'running',
    progress: { message: 'Generating preview' },
    result: { id: 'result', type, url: 'oxlyc-local://asset/project/original', thumbnailUrl: 'https://provider.test/thumbnail', createdAt: 1 } }
}
function render(node: GenerationCanvasNode) {
  return renderToStaticMarkup(<LightweightGenerationNode node={node} selected={false} appear={false} dimmed={false} onSelect={() => {}} onInteractionChange={() => {}} />)
}
beforeEach(() => useCanvasComposerPreference.setState({ pinned: true }))

describe('overview media cards', () => {
  it.each(['image', 'video'] as const)('keeps the %s tint only for idle empty nodes', kind => {
    const empty = { ...makeNode(kind), status: 'idle' as const, result: undefined }
    expect(render(empty)).toContain(`data-empty-media="${kind}"`)
    for (const status of ['running', 'queued', 'error'] as const) {
      expect(render({ ...empty, status })).not.toContain('data-empty-media')
    }
    expect(render({ ...makeNode(kind), status: 'idle' })).not.toContain('data-empty-media')
  })

  it('uses the existing deferred bitmap path and preserves media geometry with a pinned composer', () => {
    const node = makeNode('image')
    const before = JSON.stringify(node)
    const footprint = getNodeSize(node), media = resolveNodeVisualSize(node)
    const html = render(node)
    expect(footprint.height).toBeGreaterThan(media.height)
    expect(html).toContain(`width:${footprint.width}px;height:${footprint.height}px`)
    expect(html).toContain(`width:${media.width}px;height:${media.height}px`)
    expect(html).toContain('object-contain')
    expect(html).toContain('data-cached-image="oxlyc-local://asset/project/original"')
    expect(html).toContain('data-provider-preview="https://provider.test/thumbnail"')
    expect(html).toContain('Portrait preview')
    expect(html).toContain('Generating preview')
    expect(html).not.toContain('<textarea')
    expect(JSON.stringify(node)).toBe(before)
  })

  it('shows old photos and files without reviving stale jobs on zoom out', () => {
    const base = { ...makeNode('image'), result: undefined }
    const photo = { ...base, kind: 'panorama' as const, meta: { imageUrl: 'old.jpg' } }
    const file = { ...base, kind: 'model3d' as const, history: [{ id: 'old', type: 'model3d' as const, url: 'old.glb', createdAt: 1 }] }
    expect(render(photo)).toContain('data-cached-image="old.jpg"')
    expect(render(file)).not.toContain('data-cached-image')
    for (const node of [photo, file]) {
      expect(render(node)).toContain('data-lightweight-status="success"')
      expect(node.status).toBe('running')
      expect(node.result).toBeUndefined()
    }
  })

  it('uses the existing static cover path without mounting a video decoder', () => {
    const html = render(makeNode('video'))
    expect(html).toContain('data-static-video-cover="oxlyc-local://asset/project/original"')
    expect(html).toContain('data-lightweight-status="running"')
    expect(html).not.toContain('<video')
    expect(html).not.toContain('data-cached-image')
  })
})
