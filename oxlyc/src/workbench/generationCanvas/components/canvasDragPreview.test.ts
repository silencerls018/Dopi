import { describe, expect, it } from 'vitest'
import {
  applyCanvasEdgeDragPreview,
  applyCanvasDragPreview,
  clearCanvasEdgeDragPreview,
  resolveCanvasEdgePreviewGeometry,
  type CanvasEdgeDragPreviewTarget,
  clearCanvasDragPreview,
  type CanvasDragPreviewTarget,
} from './canvasDragPreview'

function target(translate = '', willChange = ''): CanvasDragPreviewTarget {
  const element = { style: { translate, willChange } } as unknown as HTMLElement
  return { element, previousTranslate: translate, previousWillChange: willChange }
}

describe('canvas drag preview', () => {
  it('can move without changing layer hints in the drag-start trial', () => {
    const item = target('', 'opacity')
    applyCanvasDragPreview([item], { x: 12, y: 24 }, false)
    expect(item.element.style.translate).toBe('12px 24px')
    expect(item.element.style.willChange).toBe('opacity')
    clearCanvasDragPreview([item])
    expect(item.element.style.translate).toBe('')
    expect(item.element.style.willChange).toBe('opacity')
  })
  it('applies one absolute preview delta to every visible target', () => {
    const targets = [target(), target('2px 3px', 'opacity')]

    applyCanvasDragPreview(targets, { x: 18, y: -7 })

    expect(targets.map(({ element }) => element.style.translate)).toEqual(['18px -7px', '18px -7px'])
    expect(targets.map(({ element }) => element.style.willChange)).toEqual(['transform', 'transform'])
  })

  it('restores pre-existing inline styles after the store commit', () => {
    const targets = [target(), target('2px 3px', 'opacity')]
    applyCanvasDragPreview(targets, { x: 18, y: -7 })

    clearCanvasDragPreview(targets)

    expect(targets.map(({ element }) => element.style.translate)).toEqual(['', '2px 3px'])
    expect(targets.map(({ element }) => element.style.willChange)).toEqual(['', 'opacity'])
  })

  it('moves only the dragged endpoint while preserving the other endpoint', () => {
    const source = { x: 10, y: 20, width: 100, height: 80 }
    const destination = { x: 300, y: 40, width: 120, height: 90 }
    const before = resolveCanvasEdgePreviewGeometry(source, destination)
    const after = resolveCanvasEdgePreviewGeometry({ ...source, x: 30, y: 10 }, destination)

    expect(before.path).not.toBe(after.path)
    expect(after.endX).toBe(before.endX)
    expect(after.endY).toBe(before.endY)
  })

  it('updates and restores incident SVG paths without a React render', () => {
    const attributes = new Map<string, string>([['d', 'old-path']])
    const path = {
      getAttribute: (name: string) => attributes.get(name) ?? null,
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      removeAttribute: (name: string) => attributes.delete(name),
    } as unknown as SVGPathElement
    const groupAttributes = new Map<string, string>([['data-drag-preview', 'true']])
    const group = {
      setAttribute: (name: string, value: string) => groupAttributes.set(name, value),
      removeAttribute: (name: string) => groupAttributes.delete(name),
    } as unknown as SVGGElement
    const edgeTarget: CanvasEdgeDragPreviewTarget = {
      element: group,
      paths: [{ element: path, previousPath: 'old-path' }],
      dot: null,
      sourceId: 'source',
      targetId: 'target',
      sourceBounds: { x: 10, y: 20, width: 100, height: 80 },
      targetBounds: { x: 300, y: 40, width: 120, height: 90 },
      sourceMoves: true,
      targetMoves: false,
      previousPreviewFlag: null,
    }

    applyCanvasEdgeDragPreview([edgeTarget], { x: 24, y: -8 })
    expect(attributes.get('d')).not.toBe('old-path')

    clearCanvasEdgeDragPreview([edgeTarget])
    expect(attributes.get('d')).toBe('old-path')
    expect(groupAttributes.has('data-drag-preview')).toBe(false)
  })
})
