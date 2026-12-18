import type { TFunction } from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreateNodeInput } from '../../store/canvasStoreTypes'
import { NODE_RENDER_SAFETY } from '../../model/generationNodeKinds'
import { AUDIO_NODE_SIZE } from '../../../../media/audioLayout'
import { importCThinkResults } from './cthinkResults'

const canvas = vi.hoisted(() => ({
  nodes: [{ id: 'src', kind: 'cthink', categoryId: 'shots', position: { x: 0, y: 0 }, history: [] as Array<Record<string, unknown>> }],
  groups: [],
  addNode: vi.fn((_input: CreateNodeInput) => ({ id: 'new-output' })),
  addNodeResult: vi.fn(),
}))
vi.mock('../../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => canvas } }))

const ticket = { runId: 'oxlyc-src-42', projectId: 'demo', modelLabel: 'Example', presetName: 'example', engineType: 'image' }
const asset = { output_path: 'result.jpg', project_id: 'oxlyc-demo', node_id: 'src' }
const t = ((key: string) => key) as TFunction
const importOutput = vi.fn()
const collect = (record: Record<string, unknown>, current = () => true) =>
  importCThinkResults({ importOutput }, 'src', ticket, record, current, t)

beforeEach(() => {
  vi.clearAllMocks()
  canvas.nodes[0].history = []
  importOutput.mockReset().mockResolvedValue({ id: 'asset', data: { url: 'asset://image' } })
})

describe('C-Think result import', () => {
  it.each([
    { placeholder_node_id: 'other', assets: [asset] },
    { assets: [asset, { ...asset, project_id: 'oxlyc-other' }] },
    { asset: { ...asset, node_id: 'other' } },
  ])('rejects unrelated output before reading any files', async record => {
    await expect(collect(record)).rejects.toThrow('mismatched')
    expect(importOutput).not.toHaveBeenCalled()
  })

  it('never appends a partial batch if the project changes during import', async () => {
    let active = true
    importOutput.mockImplementationOnce(async () => { active = false })
    expect(await collect({ assets: [asset, 'next.jpg'] }, () => active)).toBeNull()
    expect(importOutput).toHaveBeenCalledOnce()
    expect(canvas.addNodeResult).not.toHaveBeenCalled()
    expect(canvas.addNode).not.toHaveBeenCalled()
  })

  it('returns an already imported result without creating a duplicate node', async () => {
    const record = { assets: [asset, asset] }
    const results = await collect(record)
    expect(results).toHaveLength(1)
    expect(results?.[0]).toMatchObject({ taskId: ticket.runId, model: ticket.modelLabel })
    canvas.nodes[0].history.push({ ...results?.[0] })
    expect(await collect(record)).toEqual(results)
    expect(importOutput).toHaveBeenCalledOnce()
    expect(canvas.addNode).toHaveBeenCalledOnce()
  })

  it('plans an audio batch using the rendered strip width, without moving the source', async () => {
    await collect({ assets: ['a.mp3', 'b.mp3', 'c.mp3', 'd.mp3'] })
    const drafts = canvas.addNode.mock.calls.map(([input]) => input)
    expect(drafts.map(input => input.meta?.cthinkResultIndex)).toEqual([0, 1, 2, 3])
    expect(drafts.every(input => input.exactPosition && !input.select)).toBe(true)
    const [a, b] = drafts.map(input => input.position!)
    expect(b.x - a.x).toBeGreaterThanOrEqual(AUDIO_NODE_SIZE.width + NODE_RENDER_SAFETY)
    expect(b.y).toBe(a.y)
    expect(canvas.nodes[0].position).toEqual({ x: 0, y: 0 })
  })
})
