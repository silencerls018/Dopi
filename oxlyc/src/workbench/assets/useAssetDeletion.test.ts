import { beforeEach, expect, it, vi } from 'vitest'
import type { AssetRef } from './assetTypes'
import { useAssetDeletion } from './useAssetDeletion'

const ui = vi.hoisted(() => ({
  confirm: vi.fn(), remove: vi.fn(), refresh: vi.fn(), toast: vi.fn(),
  project: { projectId: 'p', activeCanvasId: 'here' },
}))
vi.mock('react', () => ({ default: { useRef: (value: unknown) => ({ current: value }), useCallback: (callback: unknown) => callback } }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (message: string) => message }) }))
vi.mock('../../design', () => ({ confirmDialog: ui.confirm }))
vi.mock('../../ui/toast', () => ({ toast: ui.toast }))
vi.mock('../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => ui.project.projectId }))
vi.mock('../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ui.project } }))
vi.mock('./deleteAssetResult', () => ({ deleteConfirmedLibraryAsset: ui.remove, AssetStillReferencedError: class extends Error {} }))

const asset: AssetRef = { kind: 'image', name: '原图', renderUrl: 'oxlyc-local://asset/p/assets/file.png', id: 'other:n:r',
  otherCanvas: true, canvasId: 'other', ownerNodeId: 'n', source: 'canvas', origin: { source: 'canvas', nodeId: 'n', resultId: 'r' } }
beforeEach(() => {
  vi.clearAllMocks()
  ui.project = { projectId: 'p', activeCanvasId: 'here' }
  ui.remove.mockResolvedValue({ deletedFileCount: 1, failedFileCount: 0, removedResultCount: 2 })
})

it('offers one explicit confirmation even for a different scene, cancel has no side effects', async () => {
  ui.confirm.mockResolvedValue(false)
  expect(await useAssetDeletion('p', ui.refresh)([asset])).toEqual([])
  expect(ui.confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    message: 'assetLibrary.confirmDeleteMessage', items: ['原图'], danger: true,
  }))
  expect(ui.remove).not.toHaveBeenCalled()
  expect(ui.refresh).not.toHaveBeenCalled()
})

it('executes a confirmed other-scene removal exactly once and updates the list', async () => {
  ui.confirm.mockResolvedValue(true)
  const remove = useAssetDeletion('p', ui.refresh)
  const [first, second] = await Promise.all([remove([asset]), remove([asset])])
  expect(first).toEqual([asset.id])
  expect(second).toEqual([])
  expect(ui.remove).toHaveBeenCalledExactlyOnceWith(asset, 'p')
  expect(ui.confirm).toHaveBeenCalledOnce()
  expect(ui.refresh).toHaveBeenCalledOnce()
})

it('never applies approval to a different project or scene', async () => {
  ui.confirm.mockImplementationOnce(async () => { ui.project.activeCanvasId = 'next'; return true })
  expect(await useAssetDeletion('p', ui.refresh)([asset])).toEqual([])
  expect(ui.remove).not.toHaveBeenCalled()
})
