import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrewActivityEvent } from '../ai/crewActivityModel'
import { useProductionDesignCanvasDelivery } from './useProductionDesignCanvasDelivery'

const mocks = vi.hoisted(() => ({
  events: [] as CrewActivityEvent[],
  deliver: vi.fn(), persist: vi.fn(), push: vi.fn(), remove: vi.fn(), ready: vi.fn(),
}))
vi.mock('../project/workbenchProjectSession', () => ({ persistActiveWorkbenchProjectNow: mocks.persist }))
vi.mock('./crewCanvasDeliveryReady', () => ({ isCrewCanvasDeliveryReady: mocks.ready }))
vi.mock('../../ui/toast', () => ({ useToastStore: { getState: () => ({ push: mocks.push, remove: mocks.remove }) } }))
vi.mock('./productionDesignCanvasDelivery', async importOriginal => ({
  ...await importOriginal<typeof import('./productionDesignCanvasDelivery')>(),
  deliverProductionDesignToCanvas: mocks.deliver,
}))

const payload = { schema: 'production-design-canvas/v1', asset_groups: [{
  name: '场景', groupKey: 'scene:tokyo', assetType: 'scene', parentGroup: { key: 'scene', name: '场次' },
  nodes: [{ assetId: 'tokyo', title: '东京湾｜全景', referenceTag: '@东京湾｜全景', prompt: '保留创作正文' }],
}] }
let sequence = 0
let storage: Map<string, string>
let cleanups: Array<() => void>
const rerender = vi.fn()

describe('美术自动交付失败与成功回执', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    storage = new Map(); cleanups = []
    vi.stubGlobal('window', {
      localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
      setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(),
    })
    vi.spyOn(React, 'useState').mockReturnValue([0, rerender] as never)
    vi.spyOn(React, 'useEffect').mockImplementation(effect => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) })
    mocks.ready.mockReturnValue(true)
    mocks.persist.mockResolvedValue({ id: 'project' })
    mocks.deliver.mockReturnValue({ createdNodes: 1, updatedNodes: 0, skippedNodes: 0 })
    mocks.events = [{ id: `art-${++sequence}:reply`, kind: 'reply', fromRoleId: 'production-designer', toRoleId: 'film-director', status: 'done', at: 1, projectId: 'project', title: '美术资产', content: JSON.stringify(payload) }]
  })
  afterEach(() => { cleanups.forEach(cleanup => cleanup()); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('坏交付显示具体原因和重试按钮，没有成功回执；修正结果可继续交付', async () => {
    const invalid = structuredClone(payload)
    invalid.asset_groups[0].nodes[0].prompt = ''
    mocks.events[0].content = JSON.stringify(invalid)
    useProductionDesignCanvasDelivery('project', mocks.events)
    expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error', ttl: false, actionLabel: '重试落画布', message: expect.stringContaining('nodes[0].prompt'),
    }))
    expect(mocks.deliver).not.toHaveBeenCalled(); expect(storage.size).toBe(0)
    mocks.push.mock.calls[0][0].onAction()
    expect(rerender).toHaveBeenCalledOnce()
    mocks.events[0].content = JSON.stringify(payload)
    useProductionDesignCanvasDelivery('project', mocks.events)
    await vi.waitFor(() => expect(storage.size).toBe(1))
    expect(mocks.remove).toHaveBeenCalledOnce()
  })

  it('持久化失败明确提示且不记成功；重试复用节点，保存后不重复投递', async () => {
    mocks.persist.mockResolvedValueOnce(null)
    useProductionDesignCanvasDelivery('project', mocks.events)
    await vi.waitFor(() => expect(mocks.push).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('尚未保存') })))
    expect(storage.size).toBe(0)
    mocks.deliver.mockReturnValue({ createdNodes: 0, updatedNodes: 0, skippedNodes: 1 })
    useProductionDesignCanvasDelivery('project', mocks.events)
    await vi.waitFor(() => expect(storage.size).toBe(1))
    useProductionDesignCanvasDelivery('project', mocks.events)
    expect(mocks.deliver).toHaveBeenCalledTimes(2)
  })

  it('其他项目、普通美术对话和项目未就绪都不能写画布或成功回执', () => {
    mocks.events[0].projectId = 'other'
    useProductionDesignCanvasDelivery('project', mocks.events)
    mocks.events[0].projectId = 'project'; mocks.events[0].content = '我正在构思。'
    useProductionDesignCanvasDelivery('project', mocks.events)
    mocks.events[0].content = JSON.stringify(payload); mocks.ready.mockReturnValue(false)
    useProductionDesignCanvasDelivery('project', mocks.events)
    expect(mocks.deliver).not.toHaveBeenCalled(); expect(mocks.push).not.toHaveBeenCalled(); expect(storage.size).toBe(0)
  })
})
