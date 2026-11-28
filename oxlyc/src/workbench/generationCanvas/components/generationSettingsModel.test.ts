import { describe, expect, it } from 'vitest'
import { chooseDefaultModelOption, normalizeVariantForCatalog, resolveArchetypeForOption } from '../nodes/nodeModelArchetype'
import { buildNodeModelChangePatch } from '../nodes/buildNodeModelChangePatch'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { extractGenerationSettings } from './generationSettingsModel'
import { normalizeStoreSnapshot } from '../store/canvasSnapshotNormalizer'
import { applyCanvasEvent } from '../events/canvasEventReducer'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const options: ModelOption[] = [
  { value: 'seedance-2', modelKey: 'seedance-2', label: 'Seedance', vendor: 'one', kind: 'video' },
  { value: 'custom', modelKey: 'custom', label: 'My favorite', vendor: 'two', kind: 'video', meta: { canonicalModelId: 'favorite' } },
]

describe('canvas generation defaults', () => {
  it('prevents provider batch size from multiplying the selected repeat count', () => {
    const option: ModelOption = { value: 'libtv-seedream-50', modelKey: 'libtv-seedream-50', label: 'Seedream', kind: 'image', vendor: 'libtv', meta: { archetypeId: 'libtv-seedream-50' } }
    const node: GenerationCanvasNode = { id: 'image', kind: 'image', title: '', position: { x: 0, y: 0 }, meta: { count: 4, generationVariantCount: 2 } }
    const settings = extractGenerationSettings(node, option)
    expect(settings.count).toBe(1)
    expect(settings.generationVariantCount).toBe(2)
  })
  it('does not oscillate a connected provider alias between catalog identity and canonical variant identity', () => {
    const archetype = resolveArchetypeForOption(options[0])!
    const meta = { modelKey: 'seedance-2', modelVendor: 'one' }
    expect(normalizeVariantForCatalog(meta, archetype, [])).toBeNull()
    const patch = normalizeVariantForCatalog(meta, archetype, options)!
    expect(patch.modelKey).toBe('seedance-2')
    expect(patch.archetype.modeId).toBe('omni')
    expect(normalizeVariantForCatalog({ ...meta, ...patch }, archetype, options)).toBeNull()
  })
  it('gives an explicit favorite priority over a recognized model and tolerates removed favorites', () => {
    expect(chooseDefaultModelOption(options, false, true, ['favorite'])?.value).toBe('custom')
    expect(chooseDefaultModelOption(options, false, true, ['removed'])?.value).toBe('seedance-2')
  })
  it('copies only generation choices and restores defaults with a canvas snapshot', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
    const node: GenerationCanvasNode = { id: 'draft', kind: 'video', title: '', position: { x: 0, y: 0 }, meta: {
      referenceImageUrls: ['keep-private.png'], prompt: 'do not copy', unrelated: 3,
    } }
    const patch = buildNodeModelChangePatch({ node, nodes: [], edges: [], modelOptions: options, value: 'seedance-2', vendor: 'one' })
    const settings = extractGenerationSettings({ ...node, meta: { ...patch.meta, duration: 8, generate_audio: false, generationVariantCount: 3 } }, options[0])
    expect(settings).not.toHaveProperty('referenceImageUrls')
    expect(settings).not.toHaveProperty('prompt')
    expect(settings.archetype).toMatchObject({ modeId: 'omni' })
    expect(settings.aspect_ratio_user_set).toBe(true)
    store.setGenerationDefaults({ video: settings })
    const added = useGenerationCanvasStore.getState().addNode({ kind: 'video', categoryId: 'shots' })
    expect(added.meta).toMatchObject({ modelKey: 'seedance-2', duration: 8, generationVariantCount: 3, archetype: { modeId: 'omni' } })
    const persisted = normalizeStoreSnapshot(useGenerationCanvasStore.getState().readDocumentSnapshot())
    store.restoreSnapshot({ nodes: [], edges: [], groups: [] })
    expect(useGenerationCanvasStore.getState().generationDefaults).toEqual({})
    store.restoreSnapshot(persisted)
    expect(useGenerationCanvasStore.getState().generationDefaults.video).toEqual(settings)
    const replayed = applyCanvasEvent({ nodes: [], edges: [], groups: [] }, { type: 'canvas.snapshot.restored', payload: { snapshot: persisted } })
    expect(replayed.generationDefaults?.video).toEqual(settings)
    const explicit = useGenerationCanvasStore.getState().addNode({ kind: 'video', meta: { modelKey: 'custom' } })
    expect(explicit.meta?.modelKey).toBe('custom')
  })
})
