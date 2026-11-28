import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { fixedCreativeCapabilities, flovaModel } from '../../../../electron/catalog/creativeMediaSchema'
import { creativeModelKey } from '../../../../electron/catalog/creativeMediaContract'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest, resolvePollBudget } from '../runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../runner/catalogTaskResolve'
import { archetypeForNode } from '../agent/referenceEdgeCapability'

const models = [...fixedCreativeCapabilities('seko'), ...fixedCreativeCapabilities('skywork'), flovaModel({ key: 'live-model' }, 'image', {})!]
describe.each(models)('$provider canvas integration', model => {
  const key = creativeModelKey(model)
  const option: ModelOption = { value: key, modelKey: key, vendor: model.provider, label: model.name, meta: { creativeModel: model, creativeScope: 'scope-a' } }
  const target: GenerationCanvasNode = { id: 'target', kind: model.kind, prompt: 'Make this asset', position: { x: 0, y: 0 }, meta: {} }
  it('carries dynamic capabilities through selection and the actual task builder', () => {
    const patch = buildNodeModelChangePatch({ node: target, nodes: [target], edges: [], modelOptions: [option], value: key, vendor: model.provider })
    const node = { ...target, ...patch }, request = buildCatalogTaskRequest(node)
    expect(node.meta.creativeModel).toEqual(model); expect(request.vendor).toBe(model.provider)
    expect(request.request.kind).toBe(model.kind === 'image' ? 'text_to_image' : 'text_to_video')
    expect(request.request.extras?.archetypeInput).toMatchObject({ media_cli_mode: model.modes[0].id })
    expect(resolvePollBudget(request.request.kind, model.provider).hardMs).toBeGreaterThanOrEqual(300_000)
  })
  it('rehydrates old persisted nodes from the current catalog', async () => {
    const node = await resolveExecutableNodeFromCatalog({ ...target, meta: { modelKey: key, modelVendor: model.provider } }, {
      listCatalogModels: async () => [{ modelKey: key, vendorKey: model.provider, labelZh: model.name, kind: model.kind, enabled: true, meta: option.meta }],
      listCatalogVendors: async () => [{ key: model.provider, name: model.provider, enabled: true, authType: 'bearer', hasApiKey: true }],
    })
    expect(archetypeForNode(node)?.id).toBe(`media-cli:${key}`)
  })
  if (model.provider === 'skywork') it('routes a connected image to the edit operation', () => {
    const source: GenerationCanvasNode = { id: 'source', kind: 'asset', position: { x: 0, y: 0 }, result: { type: 'image', url: 'oxlyc-local://asset/p/a.png' } }
    const edge = { id: 'ref', source: source.id, target: target.id, mode: 'reference' as const }
    const patch = buildNodeModelChangePatch({ node: target, nodes: [source, target], edges: [edge], modelOptions: [option], value: key, vendor: model.provider })
    const node = { ...target, ...patch }, references = resolveGenerationReferences(node, { nodes: [source, node], edges: [edge] })
    const built = buildCatalogTaskRequest(node, { references })
    expect(built.request.kind).toBe('image_edit')
    expect(built.request.extras?.archetypeInput).toMatchObject({ media_cli_image_ref: [source.result!.url], media_cli_mode: 'edit' })
  })
})
