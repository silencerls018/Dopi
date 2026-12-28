import { afterEach, beforeEach, expect, it } from 'vitest'
import type { WorkflowOutput, WorkflowSnapshot } from '../../../../../electron/comfyui/workflowContract'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { canvasLayoutSize } from '../../store/canvasLayoutMetrics'
import { useGenerationCanvasStore as canvas } from '../../store/generationCanvasStore'
import { NODE_RENDER_SAFETY } from '../../model/generationNodeKinds'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { nodeMediaMeasurements } from '../nodeMediaMeasurements'
import { applyWorkflowResults } from './workflowResults'

const scope = { projectId: 'project', canvasId: 'scene', nodeId: 'flow' }
const parent: GenerationCanvasNode = { id: 'flow', kind: 'comfyui', title: 'workflow', categoryId: 'shots', position: { x: 0, y: 0 } }
function workflow(outputs: WorkflowOutput[]): WorkflowSnapshot {
  return {
    version: 1, revision: 1, graph: null, baseUrl: '', title: 'flow', updatedAt: 1, editorOpen: false,
    runs: [{ id: 'run', baseUrl: '', state: 'completed', createdAt: 1, updatedAt: 1, outputs }],
  }
}

beforeEach(() => {
  useProjectCanvasStore.setState({ projectId: scope.projectId, activeCanvasId: scope.canvasId })
})
afterEach(() => {
  useProjectCanvasStore.setState(useProjectCanvasStore.getInitialState())
})

function expectNoOverlap(nodes: readonly GenerationCanvasNode[]) {
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    const sa = canvasLayoutSize(a), sb = canvasLayoutSize(b)
    expect(a.position.x + sa.width <= b.position.x || b.position.x + sb.width <= a.position.x ||
      a.position.y + sa.height <= b.position.y || b.position.y + sb.height <= a.position.y).toBe(true)
  }
}

it('skips retired files in saved workflow snapshots and keeps adjacent images', () => {
  canvas.getState().restoreSnapshot({ nodes: [parent], edges: [], groups: [] })
  const snapshot = workflow([
    { id: 'image', nodeId: 'out', kind: 'image', url: 'result.png' },
    { id: 'old', nodeId: 'out', kind: 'model3d', url: 'legacy.glb' },
  ])
  expect(applyWorkflowResults(scope, snapshot)).toBe(true)
  expect(canvas.getState().nodes.slice(1).map(n => n.result?.url)).toEqual(['result.png'])
  expect(applyWorkflowResults(scope, snapshot)).toBe(false)
})

it('places only new ComfyUI outputs, leaving existing results and nearby cards in place', () => {
  const obstacle: GenerationCanvasNode = { id: 'existing', kind: 'image', title: 'still', categoryId: 'shots',
    position: { x: canvasLayoutSize(parent).width + NODE_RENDER_SAFETY, y: 0 } }
  canvas.getState().restoreSnapshot({ nodes: [parent, obstacle], edges: [], groups: [] })
  const snapshot = workflow(['a', 'a', 'b', 'c', 'd'].map(id => ({ id, nodeId: 'out', kind: 'audio', url: id + '.wav' })))
  expect(applyWorkflowResults(scope, snapshot)).toBe(true)
  const initial = canvas.getState().nodes
  expect(initial.map(n => n.position).slice(0, 2)).toEqual([parent.position, obstacle.position])
  expect(initial.slice(2).map(n => n.result?.url)).toEqual(['a.wav', 'b.wav', 'c.wav', 'd.wav'])
  expect(applyWorkflowResults(scope, snapshot)).toBe(false)
  snapshot.runs[0].outputs.push({ id: 'next', nodeId: 'out', kind: 'video', url: 'next.mp4' })
  expect(applyWorkflowResults(scope, snapshot)).toBe(true)
  const nodes = canvas.getState().nodes
  expect(nodes).toHaveLength(7)
  expect(nodes.slice(0, 6).map(n => n.position)).toEqual(initial.map(n => n.position))
  expectNoOverlap(nodes)
})

it.each(['image', 'video'] as const)('leaves space for %s previews that decode after placement', kind => {
  canvas.getState().restoreSnapshot({ nodes: [parent], edges: [], groups: [] })
  const snapshot = workflow(Array.from({ length: 8 }, (_, i) =>
    ({ id: String(i), nodeId: 'out', kind, url: i + (kind === 'video' ? '.mp4' : '.png') })))
  expect(applyWorkflowResults(scope, snapshot)).toBe(true)
  const placed = canvas.getState().nodes
  for (const [i, n] of placed.slice(1).entries()) {
    const [width, height] = i % 2 ? [1080, 1920] : [1920, 1080]
    nodeMediaMeasurements(n, false).onNaturalSize(width, height)
  }
  const decoded = canvas.getState().nodes
  expect(decoded.map(n => n.position)).toEqual(placed.map(n => n.position))
  expect(canvasLayoutSize(decoded[1]).width).toBeGreaterThan(500)
  expect(canvasLayoutSize(decoded[2]).height).toBeGreaterThan(500)
  expectNoOverlap(decoded)
})
