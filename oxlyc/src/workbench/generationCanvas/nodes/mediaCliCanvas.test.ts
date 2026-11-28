import { describe, expect, it } from 'vitest'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { nadouModel, xiaoyunqueModel } from '../../../../electron/catalog/mediaCliSchema'
import { mediaCliModelKey } from '../../../../electron/catalog/mediaCliContract'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../runner/catalogTaskResolve'
import { archetypeForNode } from '../agent/referenceEdgeCapability'

const source: GenerationCanvasNode = { id: 'source', kind: 'asset', position: { x: 0, y: 0 }, result: { type: 'image', url: 'oxlyc-local://asset/project/source.png' } }
const target: GenerationCanvasNode = { id: 'target', kind: 'image', prompt: 'Edit fixture', position: { x: 400, y: 0 }, meta: {} }
const edge = { id: 'edge', source: source.id, target: target.id, mode: 'reference' as const }
const models = [xiaoyunqueModel({ name: 'Dynamic XYQ', ratio: { options: [3] } }, 'image')!, nadouModel({ name: 'dynamic-nadou', defaults: { count: 1 }, limits: { max_images: 3 } }, 'image_ref', 'Nadou')!]

describe.each(models)('$provider canvas routing', model => {
  const key = mediaCliModelKey(model)
  const option: ModelOption = { value: key, modelKey: key, vendor: model.provider, label: model.name, meta: { mediaCliModel: model, mediaCliScope: 'scope-a' } }
  it('preserves model identity and sends connected references through the production task builder', () => {
    const patch = buildNodeModelChangePatch({ node: target, nodes: [source, target], edges: [edge], modelOptions: [option], value: key, vendor: model.provider })
    const node = { ...target, ...patch }
    expect(node.meta.mediaCliModel).toEqual(model)
    const references = resolveGenerationReferences(node, { nodes: [source, node], edges: [edge] })
    const built = buildCatalogTaskRequest(node, { references })
    expect(built.vendor).toBe(model.provider)
    expect(built.request.kind).toBe('image_edit')
    expect(built.request.extras?.archetypeInput).toMatchObject({ media_cli_image_ref: [source.result!.url], media_cli_mode: model.provider === 'nadou' ? 'image_ref' : 'reference' })
  })
  it('rehydrates the latest account model schema before headless execution', async () => {
    const node = await resolveExecutableNodeFromCatalog({ ...target, meta: { modelKey: key, modelVendor: model.provider } }, {
      listCatalogModels: async () => [{ modelKey: key, vendorKey: model.provider, labelZh: model.name, kind: 'image', enabled: true, meta: option.meta }],
      listCatalogVendors: async () => [{ key: model.provider, name: model.provider, enabled: true, authType: 'bearer', hasApiKey: true }],
    })
    expect(archetypeForNode(node)?.id).toBe(`media-cli:${key}`)
  })
})
