import type { TFunction } from 'i18next'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { importCThinkResults } from './cthinkResults'

const canvas = vi.hoisted(() => ({
  nodes: [{ id: 'src', position: { x: 0, y: 0 }, history: [] as Array<Record<string, unknown>> }],
  addNode: vi.fn(() => ({ id: 'new-output' })),
  addNodeResult: vi.fn(),
}))
vi.mock('../../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => canvas } }))
vi.mock('../../store/positionInsertionBatch', () => ({ positionInsertionBatch: (items: unknown[]) => items }))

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
})
