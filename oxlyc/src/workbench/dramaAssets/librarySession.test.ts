import { beforeEach, expect, it, vi } from 'vitest'
import { LibrarySession, type LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'
import { demoteDramaAsset } from './demoteDramaAsset'
import { selectDramaImage } from './generation'

const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), onAnalysisCardsPublished: vi.fn() }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))

const original: LibraryDocument = {
  version: 1, generation: {}, layout: {}, library: { version: 1, title: '剧', assets: [], scenes: [] },
}
const imported = { ...original, appliedAnalysisTasks: ['task'] }

beforeEach(() => {
  vi.resetAllMocks()
  api.read.mockResolvedValueOnce({ revision: 1, document: original })
    .mockResolvedValue({ revision: 2, document: imported })
})

it('shares one project subscription between library and chat, then applies queued edits to the latest revision', async () => {
  const session = new LibrarySession('P1')
  await session.load()
  const stop = vi.fn()
  api.onAnalysisCardsPublished.mockReturnValue(stop)
  const library = vi.fn(), chat = vi.fn()
  const unsubscribe = session.subscribe(library)
  const closeChat = session.subscribe(chat)
  expect(api.onAnalysisCardsPublished).toHaveBeenCalledTimes(1)
  const notify = api.onAnalysisCardsPublished.mock.calls[0][0]
  notify('P2')
  notify('P1')
  api.write.mockResolvedValueOnce({ ok: true, revision: 3 })
  await session.update(doc => ({ ...doc!, layout: { A: { x: 1, y: 2 } } }))
  expect(api.read).toHaveBeenCalledTimes(2)
  expect(api.write).toHaveBeenCalledWith('P1', 2, expect.objectContaining({ appliedAnalysisTasks: ['task'] }), undefined, undefined)
  expect(library).toHaveBeenCalledTimes(2)
  expect(chat).toHaveBeenCalledTimes(2)
  unsubscribe()
  expect(stop).not.toHaveBeenCalled()
  closeChat()
  expect(stop).toHaveBeenCalledTimes(1)
})

it('keeps a concurrent save conflict visible until the user reloads the library', async () => {
  const session = new LibrarySession('P1')
  await session.load()
  const unsubscribe = session.subscribe(() => {})
  api.write.mockResolvedValueOnce({ ok: false, revision: 2 })
  await session.update(doc => doc!)
  expect(api.write).not.toHaveBeenCalled()
  const edit = session.update(doc => ({ ...doc!, layout: { A: { x: 1, y: 2 } } }))
  api.onAnalysisCardsPublished.mock.calls[0][0]('P1')
  await expect(edit).rejects.toThrow('另一个窗口')
  await expect(session.update(doc => doc!)).rejects.toThrow('重新载入')
  expect(api.read).toHaveBeenCalledTimes(1)
  expect(session.snapshot().error).toContain('另一个窗口')
  await session.load()
  expect(session.snapshot()).toMatchObject({ error: '', document: { appliedAnalysisTasks: ['task'] } })
  unsubscribe()
})

const picture = (name: string) => ({ name, mediaKey: name, projectId: 'P1', url: 'oxlyc-local://asset/P1/' + name })
const before = picture('first.png'), user = picture('second.png'), delivered = picture('delivery.png')
async function savedRun() {
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], assets: {
    人物资产: [], 场景资产: [['车站', '', '夜景']], 道具资产: [],
  } })
  const id = library.assets[0].id
  const record = { status: 'recoverable' as const, selected: before, history: [user, before], runId: 'pending' }
  api.read.mockReset().mockResolvedValue({ revision: 1, document: { ...original, library, generation: { [id]: record } } })
  api.write.mockResolvedValue({ ok: true, revision: 2 })
  const session = new LibrarySession('P1')
  await session.load()
  return { session, id, record }
}
it.each([true, false])('protects a queued choice when an earlier request returns (demoted %s)', async demote => {
  const { session, id, record } = await savedRun()
  const edit = session.update(doc => demote ? demoteDramaAsset(doc!, 'P1', id, before.url) :
    { ...doc!, generation: { [id]: selectDramaImage(record, user) } })
  const receipt = session.record(id, { ...record, status: 'ready', history: [delivered, ...record.history] })
  await Promise.all([edit, receipt])
  const saved = session.records()[id]
  expect(saved.selected).toEqual(demote ? undefined : user)
  expect(saved.status).toBe(demote ? 'review' : 'ready')
  expect(saved.history).toEqual([delivered, user, before])
  expect(saved.finalDemoted).toBe(demote ? true : undefined)
})

it('keeps a newly selected final on a late receipt but still accepts its verified turnaround', async () => {
  const { session, id, record } = await savedRun()
  await session.update(doc => ({ ...doc!, generation: { [id]: selectDramaImage(record, user) } }))
  await session.record(id, { ...record, status: 'ready' })
  expect(session.records()[id].selected).toEqual(user)
  const next = { ...session.records()[id], status: 'recoverable' as const, runTurnaroundSource: user.mediaKey }
  await session.record(id, next)
  await session.record(id, { ...next, status: 'ready', selected: delivered, history: [delivered, ...record.history],
    turnaroundSources: { [delivered.mediaKey]: user.mediaKey } })
  expect(session.records()[id].selected).toEqual(delivered)
})
