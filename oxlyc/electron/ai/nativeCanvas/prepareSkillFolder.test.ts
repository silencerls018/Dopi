import { EventEmitter } from 'node:events'
import path from 'node:path'
import type { IpcMainInvokeEvent } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { prepareSkillFolder } from './prepareSkillFolder'
import { createNativeCanvasBridge } from './preload'

const state = vi.hoisted(() => ({ workers: [] as EventEmitter[], pathForFile: vi.fn() }))
vi.mock('electron', () => ({ webUtils: { getPathForFile: state.pathForFile } }))
vi.mock('node:worker_threads', () => ({
  Worker: class extends EventEmitter {
    constructor() { super(); state.workers.push(this) }
  },
}))
const folder = path.resolve('sample-skill')
const packed = { ok: true, bytes: new Uint8Array([1, 2]), count: 1 }
const eventFor = (projectId: string, subframe = false) => {
  const mainFrame = {}
  return {
    sender: { mainFrame, isDestroyed: () => false, getURL: () => 'file:///index.html#/studio?projectId=' + projectId },
    senderFrame: subframe ? {} : mainFrame,
  } as unknown as IpcMainInvokeEvent
}

beforeEach(() => { state.workers.length = 0; state.pathForFile.mockReset() })

it('accepts only a file backed by the OS and never forwards a path supplied by the page', async () => {
  const invoke = vi.fn().mockResolvedValue(packed)
  const bridge = createNativeCanvasBridge({ invoke, on: vi.fn(), removeListener: vi.fn() })
  const fake = { path: folder, name: 'skill' } as unknown as File
  state.pathForFile.mockReturnValueOnce('').mockReturnValueOnce(folder)
  expect(await bridge.prepareSkillFolder!(fake, 'p')).toMatchObject({ ok: false })
  expect(invoke).not.toHaveBeenCalled()
  expect(await bridge.prepareSkillFolder!(fake, 'p')).toEqual(packed)
  expect(invoke).toHaveBeenCalledExactlyOnceWith('oxlyc:native-canvas:prepare-skill-folder', 'p', folder)
})

it('does not read a folder requested from another project, a subframe or a relative path', async () => {
  expect(await prepareSkillFolder(eventFor('q'), 'p', folder)).toMatchObject({ ok: false })
  expect(await prepareSkillFolder(eventFor('p', true), 'p', folder)).toMatchObject({ ok: false })
  expect(await prepareSkillFolder(eventFor('p'), 'p', 'relative')).toMatchObject({ ok: false })
  expect(state.workers).toHaveLength(0)
})

it('drops pending work and results on a project switch, then releases the queue', async () => {
  const event = eventFor('p')
  const first = prepareSkillFolder(event, 'p', folder)
  const waiting = prepareSkillFolder(event, 'p', folder)
  await vi.waitFor(() => expect(state.workers).toHaveLength(1))
  event.sender.getURL = () => 'file:///index.html?projectId=q'
  state.workers[0].emit('message', packed)
  expect(await first).toMatchObject({ ok: false })
  expect(await waiting).toMatchObject({ ok: false })
  expect(state.workers).toHaveLength(1)
  const next = prepareSkillFolder(event, 'q', folder)
  await vi.waitFor(() => expect(state.workers).toHaveLength(2))
  state.workers[1].emit('message', packed)
  expect(await next).toEqual(packed)
})
