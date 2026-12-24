import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ handle: vi.fn(), trash: vi.fn(), broadcast: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle }, shell: { trashItem: mocks.trash } }))
vi.mock('node:fs', () => ({ default: { statSync: () => ({ isFile: () => true }), existsSync: () => false } }))
vi.mock('./workspaceFileIndex', () => ({ resolveWorkspaceFilePath: (_root: string, file: string) => file }))
vi.mock('../assets/assetEvents', () => ({ broadcastAssetsUpdated: mocks.broadcast }))
import { registerWorkspaceFileDeleteIpc } from './workspaceFileDelete'

beforeEach(() => { vi.resetAllMocks(); mocks.trash.mockResolvedValue(undefined) })
describe('asset deletion refresh signal', () => {
  it('broadcasts once after a batch, including partial success', async () => {
    registerWorkspaceFileDeleteIpc({ readProject: () => ({ lastKnownRootPath: '/project' }) })
    mocks.trash.mockRejectedValueOnce(new Error('locked'))
    const handler = mocks.handle.mock.calls[0][1]
    expect(await handler(null, { projectId: 'p', relativePaths: ['locked.png', 'removed.png'] }))
      .toEqual({ ok: false, deletedCount: 1, failedCount: 1, failedPaths: ['locked.png'] })
    expect(mocks.broadcast).toHaveBeenCalledExactlyOnceWith('p')
  })
  it('does not broadcast when no file was deleted', async () => {
    registerWorkspaceFileDeleteIpc({ readProject: () => ({ lastKnownRootPath: '/project' }) })
    mocks.trash.mockRejectedValue(new Error('locked'))
    const handler = mocks.handle.mock.calls[0][1]
    await handler(null, { projectId: 'p', relativePaths: ['locked.png'] })
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })
})
