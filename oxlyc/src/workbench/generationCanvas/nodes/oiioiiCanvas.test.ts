import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import { reconcileAutomaticImageModes } from '../model/automaticImageMode'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../runner/catalogTaskResolve'
const row = { id: 10, key: 'seedream45', name: 'Seedream', domain: 'image', sizes: ['2k', '4k'], aspect_ratios: ['1:1'],
  reference_image_count_max: 1, generation_input_contract: { media: { image: true }, prompt_only_supported: true } }
const option: ModelOption = { value: 'oiioii-10', modelKey: 'oiioii-10', vendor: 'oiioii', label: 'OiiOii · Seedream', meta: { oiioiiModel: row } }
const source: GenerationCanvasNode = { id: 'source', kind: 'asset', position: { x: 0, y: 0 }, result: { type: 'image', url: 'oxlyc-local://asset/project/source.png' } }
const target: GenerationCanvasNode = { id: 'target', kind: 'image', prompt: 'Edit fixture', position: { x: 400, y: 0 }, meta: {} }
const edge = { id: 'edge', source: source.id, target: target.id, mode: 'reference' as const }

describe('OiiOii canvas model and reference flow', () => {
  it('retains the dynamic contract when selecting a model and sends linked images through its real input key', () => {
    const patch = buildNodeModelChangePatch({ node: target, nodes: [source, target], edges: [edge], modelOptions: [option], value: option.value, vendor: 'oiioii' })
    const node = { ...target, ...patch }
    expect(node.meta.oiioiiModel).toEqual(row)
    expect(node.meta.archetype).toMatchObject({ id: 'oiioii:10', modeId: 'reference' })
    const references = resolveGenerationReferences(node, { nodes: [source, node], edges: [edge] })
    const built = buildCatalogTaskRequest(node, { references })
    expect(built.vendor).toBe('oiioii')
    expect(built.request.kind).toBe('image_edit')
    expect(built.request.extras?.archetypeInput).toMatchObject({ oiioii_images: [source.result!.url], oiioii_reference_mode: 'true' })
  })
  it('promotes and demotes image mode after reference graph changes using persisted metadata', () => {
    const patch = buildNodeModelChangePatch({ node: target, nodes: [source, target], edges: [], modelOptions: [option], value: option.value, vendor: 'oiioii' })
    const node = { ...target, ...patch }, nodes = [source, node]
    reconcileAutomaticImageModes(nodes, [edge])
    expect(node.meta.archetype).toMatchObject({ modeId: 'reference' })
    reconcileAutomaticImageModes(nodes, [])
    expect(node.meta.archetype).toMatchObject({ modeId: 'text' })
    expect(archetypeForNode(node)?.family).toBe('oiioii:10')
  })
  it('restores missing model metadata from the current catalog before headless execution', async () => {
    const node = await resolveExecutableNodeFromCatalog({ ...target, meta: { modelKey: 'oiioii-10', modelVendor: 'oiioii' } }, {
      listCatalogModels: async () => [{ modelKey: 'oiioii-10', vendorKey: 'oiioii', labelZh: 'Seedream', kind: 'image', enabled: true, meta: { oiioiiModel: row } }],
      listCatalogVendors: async () => [{ key: 'oiioii', name: 'OiiOii', enabled: true, authType: 'bearer', hasApiKey: true }],
    })
    expect(archetypeForNode(node)?.modes.map(mode => mode.id)).toEqual(['text', 'reference'])
  })
})
