// ×N 变体连发：直接生成、串行、失败即停不连烧。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  canRunGenerationNode, confirmAndRunNode, confirmAndRunNodeVariants,
  regenerateNodeInPlace, rerunGenerationNodeAsNewNode, runGenerationNode,
} from './generationRunController'
import { mintSpendGrant } from '../../api/taskApi'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { setCanvasEventSinkForTests } from '../events/canvasEventEmitter'
import { __resetCanvasUndoJournalForTests } from '../events/canvasUndoJournal'
import { resetModelHealthMemory } from './modelHealthMemory'
import type { GenerationNodeResult } from '../model/generationCanvasTypes'

vi.mock('../../api/taskApi', () => ({
  mintSpendGrant: vi.fn(async () => `grant-${Math.random().toString(36).slice(2)}`),
}))

function fakeResult(id: string): GenerationNodeResult {
  return { id, type: 'image', url: `https://example.com/${id}.png`, createdAt: Date.now() } as unknown as GenerationNodeResult
}

describe('confirmAndRunNodeVariants', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    __resetCanvasUndoJournalForTests()
    setCanvasEventSinkForTests(() => {})
    resetModelHealthMemory()
  })

  afterEach(() => {
    setCanvasEventSinkForTests(null)
  })

  it.each(['model3d', 'panorama'] as const)('never grants, duplicates or submits a stored %s node', async kind => {
    const state = useGenerationCanvasStore.getState()
    const node = { id: 'legacy', title: 'Old file', kind, position: { x: 0, y: 0 }, result: fakeResult('old') }
    state.restoreSnapshot({ nodes: [node], edges: [], selectedNodeIds: [], groups: [] })
    const before = structuredClone(useGenerationCanvasStore.getState().nodes)
    const executor = vi.fn(async () => fakeResult('unexpected'))
    vi.mocked(mintSpendGrant).mockClear()
    expect(canRunGenerationNode(node)).toBe(false)
    await confirmAndRunNode(node.id)
    await confirmAndRunNode(node.id, { rerun: true })
    await confirmAndRunNodeVariants(node.id, 3, { executor })
    await regenerateNodeInPlace(node.id)
    await expect(rerunGenerationNodeAsNewNode(node.id, { executor })).rejects.toThrow()
    await expect(runGenerationNode(node.id, { executor })).rejects.toThrow()
    expect(executor).not.toHaveBeenCalled()
    expect(mintSpendGrant).not.toHaveBeenCalled()
    expect(useGenerationCanvasStore.getState().nodes).toEqual(before)
  })

  it('直接执行 N 次，产物堆进同一节点（最后一张为主图）', async () => {
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '一只猫' })
    let runs = 0
    await confirmAndRunNodeVariants(node.id, 4, {
      executor: async () => {
        runs += 1
        return fakeResult(`r${runs}`)
      },
    })
    expect(runs).toBe(4)
    const after = useGenerationCanvasStore.getState().nodes.find((n) => n.id === node.id)
    expect(after?.result?.id).toBe('r4')
    expect(after?.status).toBe('success')
  })

  it('显式选择 3 张时恰好执行三次', async () => {
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '三张构图' })
    let runs = 0

    await confirmAndRunNodeVariants(node.id, 3, {
      executor: async () => {
        runs += 1
        return fakeResult(`three-${runs}`)
      },
    })

    expect(runs).toBe(3)
  })

  it('中途失败即停：剩余次数不再发起（不对坏通道连烧）', async () => {
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '一只猫' })
    let runs = 0
    await confirmAndRunNodeVariants(node.id, 4, {
      retry: { maxAttempts: 1 },
      executor: async () => {
        runs += 1
        if (runs === 2) throw new Error('上游挂了')
        return fakeResult(`r${runs}`)
      },
    })
    expect(runs).toBe(2)
    const after = useGenerationCanvasStore.getState().nodes.find((n) => n.id === node.id)
    expect(after?.result?.id).toBe('r1') // 第一张成功保留
  })

  it('count 钳位：0/负数按 1 次跑', async () => {
    const node = useGenerationCanvasStore.getState().addNode({ kind: 'image', prompt: '一只猫' })
    let runs = 0
    await confirmAndRunNodeVariants(node.id, 0, {
      executor: async () => {
        runs += 1
        return fakeResult(`r${runs}`)
      },
    })
    expect(runs).toBe(1)
  })
})
