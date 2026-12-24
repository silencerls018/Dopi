import { afterEach, describe, expect, it, vi } from 'vitest'
import { elevenLabsOperation, type ElevenModel } from '../../../electron/catalog/elevenLabsSchema'
import { notifyModelOptionsRefresh, preloadModelOptions, readCachedModelOptions } from '../../config/modelCatalogCache'
import { activateSpeechChoice, listSpeechChoices } from './elevenSpeechChoice'

const vendorKey = 'elevenlabs'
function fixture() {
  const vendor = { key: vendorKey, enabled: true, hasApiKey: true, baseUrlHint: 'https://api.elevenlabs.io' }
  const spec = (id: string, capability: ElevenModel['capability'] = 'speech'): ElevenModel => ({ id, name: id, capability })
  const specs = [spec('eleven_v4_turbo'), spec('eleven_v4'), spec('eleven_v3'), spec('future'),
    spec('music_v2_5', 'music'), spec('stems', 'stems'), spec('convert', 'conversion')]
  const models = specs.map(elevenLabs => ({ modelKey: elevenLabs.id, vendorKey, kind: 'audio', enabled: false, meta: { elevenLabs } }))
  const mappings = specs.map(model => ({
    vendorKey, modelKey: model.id, taskKind: 'text_to_audio', enabled: true, create: elevenLabsOperation(model),
  }))
  const listModelsAsync = vi.fn(async (filter: { enabled?: boolean }) =>
    models.filter(item => filter.enabled === undefined || item.enabled === filter.enabled))
  const setModelsEnabledAsync = vi.fn(async (changes: { modelKey: string; enabled: boolean }[]) => {
    for (const change of changes) models.find(m => m.modelKey === change.modelKey)!.enabled = change.enabled
    return changes
  })
  const catalog = {
    listVendorsAsync: async () => [vendor], listMappingsAsync: async () => mappings, listModelsAsync, setModelsEnabledAsync,
  }
  const refreshModels = vi.fn()
  const run = vi.fn()
  const win = Object.assign(new EventTarget(), { oxlycDesktop: { modelCatalog: catalog, music: { refreshModels }, tasks: { run } } })
  vi.stubGlobal('window', win)
  vi.stubGlobal('fetch', vi.fn())
  return { models, mappings, vendor, catalog, setModelsEnabledAsync, run, refreshModels, win }
}

afterEach(() => {
  vi.unstubAllGlobals()
  notifyModelOptionsRefresh()
})

describe('local ElevenLabs speech model selection', () => {
  it('respects CLI selection without implicitly using a saved API key', async () => {
    const { vendor, setModelsEnabledAsync } = fixture()
    Object.assign(vendor, { elevenCli: 'connected', hasApiKey: false })
    const choices = await listSpeechChoices()
    expect(choices).toHaveLength(4)
    Object.assign(vendor, { elevenCli: 'disconnected', hasApiKey: true })
    expect(await listSpeechChoices()).toEqual([])
    await expect(activateSpeechChoice(choices[0])).rejects.toThrow()
    expect(setModelsEnabledAsync).not.toHaveBeenCalled()
  })

  it('lists enabled models first and prefers quality models, including newly discovered versions', async () => {
    const { models, setModelsEnabledAsync } = fixture()
    models[0].enabled = true
    models[3].enabled = true
    expect((await listSpeechChoices()).map(row => row.modelKey)).toEqual(['future', 'eleven_v4_turbo', 'eleven_v4', 'eleven_v3'])
    models[1].enabled = true
    expect((await listSpeechChoices())[0]).toEqual({ modelKey: 'eleven_v4', enabled: true, label: '配音 · eleven_v4 · 质量优先' })
    expect(setModelsEnabledAsync).not.toHaveBeenCalled()
  })

  it('requires the exact provider, model identity, modality and native executable mapping', async () => {
    const { models, mappings, setModelsEnabledAsync } = fixture()
    models[0].vendorKey = 'other'
    models[1].kind = 'video'
    models[2].meta.elevenLabs = { id:'unrelated', name:'unrelated', capability:'speech' }
    mappings[3].enabled = false
    mappings.push({ ...mappings[3], enabled:true, modelKey:'' })
    expect(await listSpeechChoices()).toEqual([])
    mappings[3].enabled = true
    Object.assign(mappings[3].create, { audioResponse: 'binary' })
    expect(await listSpeechChoices()).toEqual([])
    Object.assign(mappings[3].create, { audioResponse: 'elevenlabs', process: { command: 'other' } })
    expect(await listSpeechChoices()).toEqual([])
    await expect(activateSpeechChoice({modelKey:'future', label:'wrong', enabled:false})).rejects.toThrow('重新选择')
    expect(setModelsEnabledAsync).not.toHaveBeenCalled()
  })

  it('does not enable disconnected or redirected providers', async () => {
    const { vendor, setModelsEnabledAsync } = fixture()
    const [choice] = await listSpeechChoices()
    vendor.hasApiKey = false
    expect(await listSpeechChoices()).toEqual([])
    vendor.hasApiKey = true
    vendor.enabled = false
    expect(await listSpeechChoices()).toEqual([])
    vendor.enabled = true
    vendor.baseUrlHint = 'https://example.org'
    await expect(activateSpeechChoice(choice)).rejects.toThrow('重新选择')
    expect(setModelsEnabledAsync).not.toHaveBeenCalled()
  })

  it('enables only the explicitly chosen model, refreshes an empty audio picker, and never invokes a remote operation', async () => {
    const { models, setModelsEnabledAsync, run, refreshModels, win } = fixture()
    const changed = vi.fn()
    win.addEventListener('oxlyc-model-catalog-changed', changed)
    expect(await preloadModelOptions('audio')).toEqual([])
    const [choice] = await listSpeechChoices()
    const option = await activateSpeechChoice(choice)
    expect(option).toMatchObject({ modelKey: 'eleven_v4', vendor:vendorKey, meta: { elevenLabs: { capability: 'speech' } } })
    expect(readCachedModelOptions('audio')).toEqual([option])
    expect(setModelsEnabledAsync).toHaveBeenCalledExactlyOnceWith([{ vendorKey, modelKey: 'eleven_v4', enabled: true }])
    expect(models.filter(m => m.enabled)).toHaveLength(1)
    expect(changed).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
    expect(refreshModels).not.toHaveBeenCalled()
    expect(run).not.toHaveBeenCalled()
  })

  it('skips redundant writes but never silently re-enables a model disabled after selection', async () => {
    const { models, setModelsEnabledAsync } = fixture()
    const [choice] = await listSpeechChoices()
    models[1].enabled = true
    expect((await activateSpeechChoice(choice)).modelKey).toBe('eleven_v4')
    const [enabled] = await listSpeechChoices()
    models[1].enabled = false
    await expect(activateSpeechChoice(enabled)).rejects.toThrow('重新选择')
    expect(setModelsEnabledAsync).not.toHaveBeenCalled()
  })

  it('checks the actual catalog after the write rather than assuming success from its receipt', async () => {
    const { setModelsEnabledAsync } = fixture()
    setModelsEnabledAsync.mockImplementationOnce(async changes => changes)
    const [choice] = await listSpeechChoices()
    await expect(activateSpeechChoice(choice)).rejects.toThrow('重新选择')
    expect(setModelsEnabledAsync).toHaveBeenCalledOnce()
  })

  it('requires a supported desktop writer for explicit enablement and never upserts a model', async () => {
    const { catalog } = fixture()
    const [choice] = await listSpeechChoices()
    Reflect.deleteProperty(catalog, 'setModelsEnabledAsync')
    await expect(activateSpeechChoice(choice)).rejects.toThrow('重启')
  })
})
