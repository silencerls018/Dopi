import { afterEach, expect, it, vi } from 'vitest'
import { catalogDramaApiId } from '../../../electron/shared/dramaExecution'
import { normalizeCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { canvasExecutionChoice, directModelMissing, resolveDirectExecution } from './dramaExecutionSelection'
import { requestWriting } from './promptRewrite'
import { writePetArtPrompt } from '../generationCanvas/components/pet/petArtWriter'

const calls = vi.hoisted(() => ({ catalog: vi.fn(), native: vi.fn(), draft: vi.fn() }))
vi.mock('./originalBreakdown', () => ({ catalogPrompt: calls.catalog }))
vi.mock('./skillAssistant', () => ({ requestSkillWorkDraft: calls.draft }))
vi.mock('../generationCanvas/agent/nativeCanvasClient', () => ({ listNativeCanvasModels: calls.native }))

const selected = { vendorKey: 'vendor', modelKey: 'model-a' }
const id = catalogDramaApiId(selected.vendorKey, selected.modelKey)
const choice = { ...selected, available: true, label: '文本 A' }
const preferences = normalizeCanvasAssistantPreferences({ mode: 'direct', directModel: selected, agent: 'codex' })
const withoutSelection = normalizeCanvasAssistantPreferences({ mode: 'direct', agent: 'codex' })
const input = { projectId: 'p', canvasId: 'c', preferences, onStatus: vi.fn(), signal: new AbortController().signal }
const pet = { ...input, en: false, page: { kind: 'garden', variant: 0, heart: false } as const, onProgress: vi.fn() }
function bridge(choices: typeof choice[] = [choice]) {
  const canvasTextApi = vi.fn(async () => ({ choices, effective: selected }))
  const listExecutionApis = vi.fn(async () => choices.map(row => ({ ...row, source: 'catalog', id: catalogDramaApiId(row.vendorKey, row.modelKey), modelAlias: 'alias' })))
  vi.stubGlobal('window', { oxlycDesktop: { roleProfiles: { canvasTextApi }, dramaAssets: { listExecutionApis } } })
  return { canvasTextApi, listExecutionApis }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('pins asset writing to the catalog id for both vendor and model, without consulting a native agent', async () => {
  const api = bridge([{ ...choice, vendorKey: 'other' }, choice])
  expect(canvasExecutionChoice(preferences)).toMatchObject({ kind: 'api', id })
  calls.catalog.mockResolvedValueOnce('插画')
  expect(await requestWriting(input, undefined, '写词')).toBe('插画')
  expect(api.canvasTextApi).not.toHaveBeenCalled()
  expect(calls.catalog.mock.calls[0][2]).toMatchObject({ vendor: 'vendor', modelKey: 'model-a', modelAlias: 'alias' })
  expect(calls.native).not.toHaveBeenCalled()
  expect(calls.draft).not.toHaveBeenCalled()
})

it('resolves an unpinned direct model before sending a draft, including the sketchbook writer', async () => {
  const api = bridge()
  expect(canvasExecutionChoice(withoutSelection)).toMatchObject({ kind: 'api', id: '' })
  calls.catalog.mockResolvedValue('画笔')
  expect(await requestWriting({ ...input, preferences: withoutSelection }, undefined, '改画面')).toBe('画笔')
  expect(await writePetArtPrompt({ ...pet, preferences: withoutSelection })).toBe('画笔')
  expect(api.canvasTextApi).toHaveBeenCalledTimes(2)
  expect(calls.catalog.mock.calls[1].slice(1)).toEqual(['p', expect.objectContaining({ vendor: 'vendor', modelKey: 'model-a' }),
    undefined, '花圃来信', pet.signal, true, pet.onProgress])
  expect(calls.native).not.toHaveBeenCalled()
  expect(calls.draft).not.toHaveBeenCalled()
})

it('does not spend through an alternate default, a disabled connection, or a legacy desktop bridge', async () => {
  bridge([{ ...choice, available: false }])
  await expect(writePetArtPrompt(pet)).rejects.toThrow(directModelMissing)
  await expect(requestWriting(input, undefined, '写词')).rejects.toThrow('不可用')
  const stale = normalizeCanvasAssistantPreferences({ mode: 'direct', directModel: { ...selected, modelKey: 'retired' } })
  bridge()
  await expect(resolveDirectExecution(stale)).rejects.toThrow(directModelMissing)
  const legacy = normalizeCanvasAssistantPreferences({ mode: 'direct', directModel: { ...selected, vendorKey: 'codex-agent' } })
  bridge([{ ...choice, vendorKey: 'codex-agent' }, choice])
  await expect(requestWriting({ ...input, preferences: legacy }, undefined, '写词')).rejects.toThrow(directModelMissing)
  await expect(writePetArtPrompt({ ...pet, signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  expect(calls.catalog).not.toHaveBeenCalled()
  expect(calls.native).not.toHaveBeenCalled()
  expect(calls.draft).not.toHaveBeenCalled()
})
