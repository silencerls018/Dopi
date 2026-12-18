import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getDesktopBridge } from '../../../desktop/bridge'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { NODE_RENDER_SAFETY } from '../model/generationNodeKinds'
import { CANVAS_COLUMN_GAP } from '../../../../electron/shared/canvasInsertionGeometry'
import { canvasLayoutSize } from '../store/canvasLayoutMetrics'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { extractShotCutsToNodes } from './extractShotCutsToNodes'

vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: vi.fn() }))
vi.mock('../../../ui/toast', () => ({ toast: vi.fn() }))

const node: GenerationCanvasNode = {
  id: 'clip', kind: 'video', title: '镜头', categoryId: 'shots', position: { x: 10, y: 20 },
  result: { id: 'result', type: 'video', createdAt: 1, width: 1920, height: 1080, url: 'clip.mp4' },
}
const extractFrame = vi.fn(async ({ which }: { which: number }) => ({ url: which + '.png' }))

beforeEach(() => {
  vi.mocked(getDesktopBridge).mockReturnValue({ video: { extractFrame } } as unknown as ReturnType<typeof getDesktopBridge>)
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'scene' })
  canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
})
afterEach(() => {
  vi.clearAllMocks()
  useProjectCanvasStore.setState(useProjectCanvasStore.getInitialState())
})

it('lays out only extracted frames beside the live source, keeping shot order and the automatic group', async () => {
  extractFrame.mockImplementationOnce(async () => {
    canvas.getState().updateNode(node.id, { position: { x: 900, y: 75 } })
    return { url: '1.png' }
  }).mockRejectedValueOnce(new Error('missing frame'))
  const result = await extractShotCutsToNodes({ node, seconds: [1, 2, 3, 4, 5, 6, 7, 8] })
  expect(result).toEqual({ created: 7, failed: 1 })
  const { nodes: [source, ...frames], groups, selectedNodeIds } = canvas.getState()
  expect(source.position).toEqual({ x: 900, y: 75 })
  expect(frames.map(n => n.result?.url)).toEqual(['1.png', '3.png', '4.png', '5.png', '6.png', '7.png', '8.png'])
  expect(groups[0].nodeIds).toEqual(frames.map(n => n.id))
  expect(selectedNodeIds).toEqual(groups[0].nodeIds)
  const first = frames[0]
  expect(first.position.x).toBeGreaterThanOrEqual(source.position.x + canvasLayoutSize(source).width + NODE_RENDER_SAFETY)
  expect(first.position.y).toBe(source.position.y)
  expect(frames[1].position.y).toBe(first.position.y)
  expect(frames[1].position.x - first.position.x).toBeCloseTo(canvasLayoutSize(first).width + CANVAS_COLUMN_GAP)
  expect(frames.at(-1)!.position.y).toBeGreaterThanOrEqual(first.position.y + canvasLayoutSize(first).height + NODE_RENDER_SAFETY)
})

it('does not put extracted frames into a different scene', async () => {
  extractFrame.mockImplementationOnce(async () => {
    useProjectCanvasStore.setState({ activeCanvasId: 'other' })
    return { url: 'old.png' }
  })
  expect(await extractShotCutsToNodes({ node, seconds: [1, 2] })).toMatchObject({ created: 0 })
  expect(canvas.getState().nodes).toHaveLength(1)
  expect(canvas.getState().groups).toHaveLength(0)
})

it('does not request or insert anything for an empty selection', async () => {
  expect(await extractShotCutsToNodes({ node, seconds: [] })).toEqual({ created: 0, failed: 0 })
  expect(extractFrame).not.toHaveBeenCalled()
  expect(canvas.getState().nodes).toHaveLength(1)
})
