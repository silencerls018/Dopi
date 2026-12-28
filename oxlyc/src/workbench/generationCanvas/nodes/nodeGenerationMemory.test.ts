import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as catalog from '../../../config/modelCatalogCache'
import type { ModelOption } from '../../../config/models'
import { generationControlPatch } from '../components/generationSettingsModel'
import { createGenerationNode } from '../model/graphOps'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveCanvasDraft } from '../store/layoutCanvasDrafts'
import { buildAutomaticComposerModelPatch, resolveComposerModelOption } from './composerModelSelection'
import { applyGenerationChoice, readGenerationChoice, rememberNodeGenerationChoice } from './nodeGenerationMemory'
import { resolveRenderedControls } from './nodeModelArchetype'
import { inheritVideoDurationFromTitle } from './videoDurationFromTitle'

function model(name: string, provider = 'studio', sizeKey = 'resolution'): ModelOption {
  const select = (key: string, choices: (string | number)[]) => ({
    key, label: key, type: 'select', defaultValue: choices[0],
    options: choices.map(value => ({ value, label: String(value) })),
  })
  return { modelKey: name, value: name, vendor: provider, label: name, meta: { parameterControls: [
    select('ratio', ['16:9', '9:16', '1:1', 'auto']), select(sizeKey, ['1K', '2K', '4K']),
    select('duration', [5, 8, 12]), select('count', [1, 2]),
  ] } }
}
const first = model('first')
const last = model('last')
const other = model('last', 'other')
const options = [first, other, last]
const store = new Map<string, string>()
const address = (option: ModelOption) => ({ modelKey: option.modelKey, modelVendor: option.vendor })
function pick(kind: GenerationNodeKind, option: ModelOption, key: string, value: string) {
  const controls = resolveRenderedControls(option, {}, kind === 'image', kind === 'video')
  const control = controls.find(item => item.key === key)!
  const meta = { ...address(option), ...generationControlPatch(control, value), prompt: 'private', seed: 73, firstFrameUrl: 'private' }
  rememberNodeGenerationChoice(kind, meta, [option], control)
}

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  })
  vi.spyOn(catalog, 'readModelOptionsSnapshot').mockReturnValue({ options, health: null })
  vi.spyOn(catalog, 'readCachedModelOptions').mockReturnValue(options)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('last manual choices on newly inserted generation nodes', () => {
  it('remembers the exact size after switching back from a portrait to a larger square', () => {
    const option = { value: 'rh-qwen-image-2.0', modelKey: 'rh-qwen-image-2.0', vendor: 'runninghub', label: 'Qwen' }
    for (const [size, aspect] of [['672*1568', '9:21'], ['1536*1536', '1:1']]) {
      pick('image', option, 'size', size)
      const pendingGenerationChoice = readGenerationChoice('image')
      expect(applyGenerationChoice('image', { pendingGenerationChoice }, {}, option)).toMatchObject({ size, aspect_ratio: aspect })
    }
  })

  it('stores only selected fields, keeps the provider, and lets new shots choose their own duration', () => {
    rememberNodeGenerationChoice('video', address(last), options)
    pick('video', last, 'ratio', '9:16')
    pick('video', last, 'resolution', '4K')
    pick('video', first, 'duration', '12')
    pick('video', first, 'count', '2')
    expect(JSON.parse([...store.values()][0])).toEqual({ modelKey: 'last', vendor: 'studio', aspect: '9:16', resolution: '4K' })
    const { meta, size } = resolveCanvasDraft({ kind: 'video' }, {})
    expect(meta).toMatchObject({ modelKey: 'last', modelVendor: 'studio', ratio: '9:16',
      aspect_ratio_user_set: true, resolution: '4K', duration: 5, count: 1 })
    expect(size!.height).toBeGreaterThan(size!.width)
    expect(meta).not.toHaveProperty('pendingGenerationChoice')
    const shot = createGenerationNode({ id: 'new', title: '下一镜 8 秒', kind: 'video' })
    expect(inheritVideoDurationFromTitle(shot, meta!, undefined, undefined).duration).toBe(8)
    const explicit = { ratio: '1:1', duration: 12, resolution: '2K' }
    expect(resolveCanvasDraft({ kind: 'video', meta: explicit }, {}).meta).toMatchObject(explicit)
  })

  it('takes a snapshot before the catalog loads and never applies it to older nodes', () => {
    vi.mocked(catalog.readModelOptionsSnapshot).mockReturnValue({ options: undefined, health: null })
    pick('image', last, 'ratio', '9:16')
    const node = { ...createGenerationNode({ id: 'img', kind: 'image' }), ...resolveCanvasDraft({ kind: 'image' }, {}) }
    pick('image', first, 'ratio', '1:1')
    expect(resolveComposerModelOption(node, options, [])).toBe(last)
    expect(resolveComposerModelOption({ ...node, meta: {} }, options, [])).toBe(first)
    const { meta } = buildAutomaticComposerModelPatch(node, last, options, [node], [])
    expect(meta).toMatchObject({ modelKey: 'last', ratio: '9:16' })
    expect(meta).not.toHaveProperty('pendingGenerationChoice')
    const { request } = buildCatalogTaskRequest({ ...node, prompt: 'test', meta: { ...meta, pendingGenerationChoice: node.meta?.pendingGenerationChoice } })
    expect(request.extras).not.toHaveProperty('pendingGenerationChoice')
  })

  it('keeps settings, explicit choices, imported media, dedicated templates and disjoint kinds intact', () => {
    pick('image', last, 'ratio', '9:16')
    const preset = { ...address(first), ratio: '1:1' }
    expect(resolveCanvasDraft({ kind: 'image' }, { image: preset }).meta).toEqual(preset)
    expect(resolveCanvasDraft({ kind: 'image', meta: preset }, {}).meta).toEqual(preset)
    expect(resolveCanvasDraft({ kind: 'image', result: { type: 'image', url: 'file.png' } }, {}).meta).toEqual({})
    expect(resolveCanvasDraft({ kind: 'image', meta: { pendingCharacterTurnaroundDefaults: true } }, {}).meta).not.toHaveProperty('modelKey')
    for (const kind of ['video', 'asset', 'whiteboard', 'audio', 'model3d', 'text'] as const) {
      expect(resolveCanvasDraft({ kind }, {}).meta).toEqual({})
    }
    for (const kind of ['image', 'character', 'scene', 'keyframe'] as const) {
      expect(resolveCanvasDraft({ kind }, {}).meta).toMatchObject({ modelKey: 'last', ratio: '9:16' })
    }
  })

  it('keeps text and voice separate and ignores saved choices for retired types', () => {
    rememberNodeGenerationChoice('text', address(first), options)
    rememberNodeGenerationChoice('audio', address(last), options)
    store.set('oxlyc:canvas:generation-choice:v1:model3d', JSON.stringify({ modelKey: last.value, vendor: last.vendor }))
    expect(resolveCanvasDraft({ kind: 'text' }, {}).meta).toMatchObject(address(first))
    expect(resolveCanvasDraft({ kind: 'audio' }, {}).meta).toMatchObject(address(last))
    expect(resolveCanvasDraft({ kind: 'model3d' }, {}).meta).toEqual({})
    expect(resolveCanvasDraft({ kind: 'panorama' }, {}).meta).toEqual({})
  })

  it('does not restore a disconnected vendor or force a tier the catalog dropped', () => {
    pick('image', last, 'resolution', '4K')
    vi.mocked(catalog.readModelOptionsSnapshot).mockReturnValue({ options: [other], health: null })
    expect(resolveCanvasDraft({ kind: 'image' }, {}).meta).toEqual({})
    const reduced = { ...last, meta: { resolutions: ['720p', '1080p'] } }
    vi.mocked(catalog.readModelOptionsSnapshot).mockReturnValue({ options: [reduced], health: null })
    expect(resolveCanvasDraft({ kind: 'image' }, {}).meta?.resolution).not.toBe('4K')
    expect(readGenerationChoice('image')?.resolution).toBe('4K')
  })

  it.each(['size', 'image_size', 'resolution_type', 'native_size'])('distinguishes %s tiers from aspect ratios', key => {
    const option = model('still', 'studio', key)
    vi.mocked(catalog.readModelOptionsSnapshot).mockReturnValue({ options: [option], health: null })
    pick('image', option, 'ratio', '9:16')
    pick('image', option, key, '4K')
    expect(resolveCanvasDraft({ kind: 'image' }, {}).meta).toMatchObject({ ratio: '9:16', [key]: '4K' })
  })

  it('honors a linked source aspect and a compatible remembered model together', () => {
    pick('video', last, 'ratio', '9:16')
    pick('video', last, 'resolution', '2K')
    const draft = resolveCanvasDraft({ kind: 'video', meta: { linkedImageAspectRatio: 1, aspect_ratio_user_set: false } }, {})
    const node = { ...createGenerationNode({ id: 'video', kind: 'video' }), ...draft }
    expect(resolveComposerModelOption(node, options, [])).toBe(last)
    const { meta } = buildAutomaticComposerModelPatch(node, last, options, [node], [])
    expect(meta).toMatchObject({ resolution: '2K', linkedImageAspectRatio: 1, aspect_ratio_user_set: false })
  })

  it('remembers an explicit model variant while excluding its input mode and references', () => {
    const opt: ModelOption = { ...model('doubao-seedance-2.0', 'apimart'), meta: { archetypeId: 'seedance-2-apimart' } }
    vi.mocked(catalog.readModelOptionsSnapshot).mockReturnValue({ options: [opt], health: null })
    rememberNodeGenerationChoice('video', { ...address(opt), firstFrameUrl: 'file.png',
      archetype: { id: 'seedance-2-apimart', modeId: 'firstlast', variantId: 'fast' } }, [opt])
    const { meta } = resolveCanvasDraft({ kind: 'video' }, {})
    expect(meta?.archetype).toMatchObject({ variantId: 'fast' })
    expect(meta?.archetype).not.toMatchObject({ modeId: 'firstlast' })
    expect(meta).not.toHaveProperty('firstFrameUrl')
  })

  it('ignores corrupt data and keeps the selection usable when persistence is unavailable', () => {
    rememberNodeGenerationChoice('audio', address(last), options)
    store.set([...store.keys()][0], '{')
    expect(resolveCanvasDraft({ kind: 'audio' }, {}).meta).toEqual({})
    vi.stubGlobal('localStorage', undefined)
    rememberNodeGenerationChoice('audio', address(last), options)
    expect(resolveCanvasDraft({ kind: 'audio' }, {}).meta).toMatchObject(address(last))
    vi.stubGlobal('localStorage', { setItem: (key: string, value: string) => store.set(key, value) })
    rememberNodeGenerationChoice('audio', address(last), options)
  })
})
