import { EventEmitter } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { ipcMain } from 'electron'
import type { CreationAgentHandlers, CreationAgentRequest } from '../../shared/creationAgent'
import { createCreationAgentBridge } from './preload'
import { registerCreationAgentIpc } from './ipc'
import { creationIpc } from './protocol'

const mock = vi.hoisted(() => ({
  invoke: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  run: vi.fn<(request: CreationAgentRequest, handlers: CreationAgentHandlers, signal: AbortSignal) => Promise<{ text: string }>>(),
}))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { ipcMain: Object.assign(new EventEmitter(), {
    handle: (name: string, body: (...args: unknown[]) => Promise<unknown>) => mock.invoke.set(name, body),
  }) }
})
vi.mock('../../projects/repository', () => ({ projectDirById: (id: string) => id === 'film' ? '/fixture' : null }))
vi.mock('./run', () => ({ runCreationAgent: mock.run }))

function createWindow(id: number) {
  const receiver = new EventEmitter()
  const sender = Object.assign(new EventEmitter(), {
    id, isDestroyed: () => false, getURL: () => 'file:///index.html#/canvas?projectId=film', mainFrame: {},
    send: (name: string, ...args: unknown[]) => receiver.emit(name, {}, ...args),
  })
  const event = { sender, senderFrame: sender.mainFrame }
  const renderer = Object.assign(receiver, {
    invoke: async (name: string, ...args: unknown[]) => mock.invoke.get(name)?.(event, ...args),
    send: (name: string, ...args: unknown[]) => ipcMain.emit(name, event, ...args),
  })
  return { sender, renderer, bridge: createCreationAgentBridge(renderer) }
}
const request: CreationAgentRequest = {
  projectId: 'film', requestId: 'q', canvasId: 'canvas', vendorKey: 'api', modelKey: 'text', message: '画布',
}
beforeEach(() => {
  mock.invoke.clear()
  mock.run.mockReset()
  registerCreationAgentIpc()
})

it('subscribes before first delta, returns only this window’s lookups, and cleans up all listeners', async () => {
  const { bridge, renderer, sender } = createWindow(1)
  const spy = createWindow(2)
  renderer.on(creationIpc.event('q'), (_event: unknown, reply: { nonce?: string }) => {
    if (reply.nonce) spy.renderer.send(creationIpc.reply(reply.nonce), { data: { text: 'wrong', canvasId: 'wrong' } })
  })
  mock.run.mockImplementation(async (_request, handlers) => {
    handlers.onDelta?.('a')
    handlers.onActivity?.('reading')
    const canvas = await handlers.queryCanvas?.({ kind: 'summary' })
    const scene = await handlers.readScene?.('1-1')
    return { text: canvas?.canvasId + ' ' + scene?.text }
  })
  const onDelta = vi.fn(), onActivity = vi.fn()
  const result = await bridge.run(request, {
    onDelta, onActivity,
    queryCanvas: async () => ({ canvasId: 'canvas', canvasName: '', nodeCount: 0, edgeCount: 0, selectedNodeIds: [] }),
    readScene: async code => ({ label: code, text: 'selected' }),
  })
  expect(result.text).toBe('canvas selected')
  expect(onDelta).toHaveBeenCalledExactlyOnceWith('a')
  expect(onActivity).toHaveBeenCalledExactlyOnceWith('reading')
  expect(sender.eventNames()).toEqual([])
  expect(renderer.listenerCount(creationIpc.event('q'))).toBe(1)
  expect(ipcMain.eventNames()).toEqual([])
})

it('rejects wrong project, frame and invalid id before invoking the SDK', async () => {
  const { bridge, sender, renderer } = createWindow(1)
  await expect(bridge.run({ ...request, projectId: 'other' })).rejects.toThrow()
  await expect(bridge.run({ ...request, requestId: ' ' })).rejects.toThrow()
  sender.mainFrame = {}
  await expect(bridge.run(request)).rejects.toThrow()
  expect(mock.run).not.toHaveBeenCalled()
  expect(renderer.eventNames()).toEqual([])
})

it.each(['cancel', 'navigate', 'destroy'])('cancels only its pending read on %s', async action => {
  const { bridge, renderer, sender } = createWindow(1)
  const spy = createWindow(2)
  mock.run.mockImplementation(async (_request, handlers) => {
    await handlers.queryCanvas?.({ kind: 'summary' })
    return { text: 'bad' }
  })
  const queryCanvas = vi.fn(async () => new Promise<never>(() => {}))
  const result = bridge.run(request, { queryCanvas })
  await vi.waitFor(() => expect(queryCanvas).toHaveBeenCalledOnce())
  await expect(bridge.run(request)).rejects.toThrow(/正在处理/u)
  await spy.renderer.invoke(creationIpc.cancel, 'q')
  expect(mock.run.mock.calls[0][2].aborted).toBe(false)
  if (action === 'cancel') await bridge.cancel('q')
  if (action === 'destroy') sender.emit('destroyed')
  if (action === 'navigate') sender.emit('did-start-navigation', {
    isMainFrame: true, isSameDocument: true, url: 'file:///index.html?projectId=elsewhere',
  })
  await expect(result).rejects.toThrow(/已停止/u)
  expect(mock.run.mock.calls[0][2].aborted).toBe(true)
  expect(sender.eventNames()).toEqual([])
  expect(renderer.eventNames()).toEqual([])
  expect(ipcMain.eventNames()).toEqual([])
})
