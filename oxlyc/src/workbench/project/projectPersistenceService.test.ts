import { describe, expect, it, vi } from 'vitest'
import { createWorkbenchProjectPersistenceService } from './projectPersistenceService'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { normalizeRecord } from './projectNormalize'
import { assertWorkbenchProjectMediaUrlsPersistable } from './projectMediaValidation'
import { readLocalProjectAsync, saveLocalProjectAsync, saveLocalProject } from '../library/localProjectStore'
import { replayCanvasEventTailAndSealGenesis, restoreWorkbenchProjectPayload } from './workbenchProjectSession'

vi.mock('../library/localProjectStore', () => ({ readLocalProjectAsync: vi.fn(), saveLocalProjectAsync: vi.fn(), saveLocalProject: vi.fn() }))
vi.mock('./workbenchProjectSession', () => ({
  clearActiveWorkbenchProjectSaveTarget: vi.fn(), restoreWorkbenchProjectPayload: vi.fn(),
  replayCanvasEventTailAndSealGenesis: vi.fn(), subscribeWorkbenchProjectPersistence: vi.fn(),
}))
vi.mock('../generationCanvas/runner/projectAssetHealthCheck', () => ({ runProjectAssetHealthCheck: vi.fn(async () => {}) }))

const summary = { id: 'studio', name: 'Studio', createdAt: 1, updatedAt: 2 }

describe('project opening', () => {
  it('restores current canvases and pending events without rewriting a project or renumbering it', async () => {
    const payload = createDefaultWorkbenchProjectPayload()
    payload.generationCanvas.nodes.push({ id: 'one', kind: 'image', categoryId: 'custom', meta: { localOnly: true } } as never)
    payload.generationCanvasLastSeq = 31
    const record = normalizeRecord(summary, { ...summary, version: 2, revision: 7, payload })
    const copy = structuredClone(record)
    vi.mocked(readLocalProjectAsync).mockResolvedValue(record)
    const service = createWorkbenchProjectPersistenceService({ setActiveProject: vi.fn(), setView: vi.fn(), onSaveError: vi.fn() })
    await expect(service.hydrateProject('studio')).resolves.toEqual(copy)
    expect(restoreWorkbenchProjectPayload).toHaveBeenCalledWith(copy.payload, 'studio')
    expect(replayCanvasEventTailAndSealGenesis).toHaveBeenCalledWith('studio', copy.payload)
    expect(saveLocalProjectAsync).not.toHaveBeenCalled()
    expect(saveLocalProject).not.toHaveBeenCalled()
  })

  it.each([
    { version: 1, generationCanvas: { nodes: [] } },
    { version: 3, payload: createDefaultWorkbenchProjectPayload() },
    { version: 2, payload: { unrecognizedData: 'keep' } },
    { version: 2, revision: 2, payload: { rootPath: 'a', storyboardPlan: { scenes: [] } } },
    { version: 2, revision: 2 },
    { version: 2, id: 'another', payload: createDefaultWorkbenchProjectPayload() },
  ])('never replaces an unrecognized record with a blank project %#', fields => {
    expect(() => normalizeRecord(summary, { ...summary, ...fields })).toThrow()
  })

  it('checks media in inactive canvases too', () => {
    const payload = createDefaultWorkbenchProjectPayload()
    const snapshot = createDefaultWorkbenchProjectPayload().generationCanvas
    snapshot.nodes.push(null as never, { id: 'partial', history: {} } as never)
    payload.generationCanvases = [{ ...summary, snapshot }]
    expect(() => assertWorkbenchProjectMediaUrlsPersistable({ ...summary, version: 1, payload })).not.toThrow()
    snapshot.nodes.push({ id: 'x', history: [{ url: 'blob:temporary' }] } as never)
    expect(() => assertWorkbenchProjectMediaUrlsPersistable({ ...summary, version: 1, payload })).toThrow()
  })
})
