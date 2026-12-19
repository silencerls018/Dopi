import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { videoTemplatePackage } from '../../../electron/kanban/videoPromptTemplateFixtures'
import type { CrewActivityEvent } from '../ai/crewActivityModel'
import { useDirectorPromptCanvasDelivery } from './useDirectorPromptCanvasDelivery'
import { useDirectorPromptArchiveStore } from './directorPromptArchiveStore'

const mocks = vi.hoisted(() => ({ persist: vi.fn(), deliver: vi.fn() }))
vi.mock('../project/workbenchProjectSession', () => ({ persistActiveWorkbenchProjectNow: mocks.persist }))
vi.mock('./crewCanvasDeliveryReady', () => ({ isCrewCanvasDeliveryReady: () => true }))
vi.mock('./directorPromptCanvasDelivery', async importOriginal => ({
  ...await importOriginal<typeof import('./directorPromptCanvasDelivery')>(),
  deliverDirectorPromptToCanvas: mocks.deliver,
}))

const event: CrewActivityEvent = {
  id: 'task:reply', kind: 'reply', fromRoleId: 'film-director', toRoleId: 'director',
  title: '场 1-1', at: 1, status: 'done', content: JSON.stringify(videoTemplatePackage()),
}
const useTestDelivery = (projectId: string, override: Partial<CrewActivityEvent> = {}) =>
  useDirectorPromptCanvasDelivery(projectId, [{ ...event, projectId, ...override }])

describe('导演提示词自动交付', () => {
  let storage: Map<string, string>
  let cleanups: Array<() => void>
  beforeEach(() => {
    vi.clearAllMocks()
    storage = new Map()
    cleanups = []
    vi.stubGlobal('window', {
      localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
      setTimeout: vi.fn(() => 1), clearTimeout: vi.fn(),
    })
    vi.spyOn(React, 'useState').mockReturnValue([0, vi.fn()] as never)
    vi.spyOn(React, 'useEffect').mockImplementation(effect => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup) })
    useDirectorPromptArchiveStore.getState().hydrate([])
  })
  afterEach(() => { cleanups.forEach(cleanup => cleanup()); vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('同一次交付合并文档和视频，保存失败可重试，成功后仅更新未编辑的已有节点', async () => {
    mocks.persist.mockResolvedValueOnce(null).mockResolvedValue({ id: 'retry' })
    useTestDelivery('retry')
    await vi.waitFor(() => expect(window.setTimeout).toHaveBeenCalledOnce())
    expect(storage.size).toBe(0)
    expect(mocks.deliver).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ existingOnly: false }))
    useTestDelivery('retry')
    const receipt = 'oxlyc.director-prompt-canvas-delivered:retry:task:reply'
    await vi.waitFor(() => expect([...storage]).toEqual([[receipt, '1']]))
    useDirectorPromptArchiveStore.getState().hydrate([])
    useTestDelivery('retry')
    expect(mocks.deliver).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ existingOnly: true, reveal: false }))
    expect(useDirectorPromptArchiveStore.getState().entries.map(entry => entry.id)).toEqual(['task:reply'])
    useTestDelivery('another')
    expect(mocks.deliver).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ existingOnly: false }))
  })

  it('程序交付和导演交付遵守同一份当前格式，其他项目、旧版或进行中结果不能自动写入', async () => {
    const program = { fromRoleId: 'oxlyc-program-assembly', taskBody: 'stage: final_synthesis\nexecution_mode: program_assembly/v1' }
    useTestDelivery('assembly', { ...program, status: 'running' })
    useTestDelivery('assembly', { projectId: 'other' })
    useTestDelivery('assembly', { content: JSON.stringify({ ...videoTemplatePackage(), schema: 'final-video-prompts/v2' }) })
    expect(mocks.deliver).not.toHaveBeenCalled()
    mocks.persist.mockResolvedValue({ id: 'assembly' })
    useTestDelivery('assembly', program)
    await vi.waitFor(() => expect(storage.size).toBe(1))
    expect(mocks.deliver).toHaveBeenCalledOnce()
  })

  it('本地存储暂不可写时仍然按项目在会话内防止已删除文档复活', async () => {
    const blocked = () => { throw new Error('storage blocked') }
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(blocked)
    const write = vi.spyOn(window.localStorage, 'setItem').mockImplementation(blocked)
    mocks.persist.mockResolvedValue({ id: 'offline' })
    useTestDelivery('offline')
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    useTestDelivery('offline')
    expect(mocks.deliver).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ existingOnly: true }))
  })
})
