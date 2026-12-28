import { normalizeRunningHubEndpoint, rhRecord, type RunningHubSchema } from './runninghubSchema'
import { isRetiredModelTask, selectTaskMapping, type Mapping, type Model, type ProfileKind } from './types'

/** Use the saved native endpoint, including catalogs whose optional-input mode used the old task kind. */
export function selectRunningHubTaskMapping(mappings: Mapping[], model: Model | undefined, kind: ProfileKind, modelKey?: string): Mapping | null {
  const direct = selectTaskMapping(mappings, 'runninghub', kind, modelKey)
  if (isRetiredModelTask(kind)) return model?.kind === 'model3d' ? direct : null
  if (model?.kind === 'model3d') return null
  if (direct && direct.create.catalogSource !== 'runninghub-registry') return direct
  const schema = rhRecord(model?.meta).runninghubSchema as RunningHubSchema | undefined
  if (schema?.version !== 1 || schema.modelKey !== modelKey || !Array.isArray(schema.endpoints)) return direct
  const candidates = schema.endpoints.map(normalizeRunningHubEndpoint).filter(endpoint => endpoint.mode.transportTaskKind === kind)
  if (direct && !candidates.some(endpoint => endpoint.create.path === direct.create.path)) return direct
  const endpoint = candidates.find(endpoint => endpoint.create.path === direct?.create.path) || (candidates.length === 1 ? candidates[0] : undefined)
  if (!endpoint) return null
  const saved = direct || mappings.find(mapping => mapping.vendorKey === 'runninghub' && mapping.modelKey === modelKey
    && mapping.enabled && mapping.create.catalogSource === 'runninghub-registry' && mapping.create.path === endpoint.create.path)
  if (!saved) return null
  return { ...saved, taskKind: kind, create: { ...saved.create, body: endpoint.create.body } }
}
