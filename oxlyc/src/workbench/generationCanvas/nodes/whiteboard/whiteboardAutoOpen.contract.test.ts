import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

function source(relativePath: string): string {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
}

describe('connected whiteboard auto-open contract', () => {
  it('opens a newly derived whiteboard once and keeps the imported image in brush mode', () => {
    const card = source('./WhiteboardCardBody.tsx')
    const modal = source('./WhiteboardModal.tsx')
    const drawingTool = source('./WhiteboardDrawingTool.tsx')

    expect(card).toContain('hasWhiteboardAutoOpen(node.id)')
    expect(card).toContain('consumeWhiteboardAutoOpen(node.id)')
    expect(card).toContain('React.useState(autoOpenRequested)')
    expect(card).toContain("initialTool={autoOpenRequested ? 'brush' : undefined}")
    expect(card).toContain('deriveImageOnComplete={Boolean(linkedImageSource)}')
    expect(modal).toContain('initialTool={initialTool}')
    expect(modal).toContain("deriveImageOnComplete && sourceKind === 'whiteboard'")
    expect(modal).toContain('handleCreateScreenshotNode().then((created) =>')
    expect(drawingTool).toContain("initialTool ?? 'brush'")
  })
})
