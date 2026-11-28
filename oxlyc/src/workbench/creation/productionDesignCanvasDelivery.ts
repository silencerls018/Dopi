import { uiText } from '../../../electron/i18n/uiText'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { reconcileDirectorPromptReferences, reconcileDirectorStagingReferences } from './directorPromptCanvasDelivery'
import { isJsonRecord, parseEmbeddedJson } from './embeddedJson'
import { getInsertionViewport } from '../generationCanvas/store/insertionViewport'
import { positionInsertionBatch } from '../generationCanvas/store/positionInsertionBatch'
import { tidyNodeGrid } from '../generationCanvas/store/tidyNodeGrid'
import { getGenerationNodeFootprintSize } from '../generationCanvas/model/generationNodeKinds'
import { isAssetReferenceTag } from '../../shared/assetReferenceName'
import type { CrewAssetSourceScope } from './crewAssetSourceLinks'

type AssetType = 'character' | 'scene' | 'prop'

export type ProductionDesignAssetGroup = {
  name: string
  groupKey: string
  assetType: AssetType
  parentGroup: { key: string; name: string }
  source_context_ids?: string[]
  source_cut_ids?: string[]
  nodes: Array<{
    assetId: string
    referenceTag: string
    title: string
    prompt: string
    modelKey?: string
    params?: Record<string, unknown>
    source_context_ids?: string[]
    source_cut_ids?: string[]
  }>
}

export type ProductionDesignCanvasPayload = {
  schema: 'production-design-canvas/v1' | 'production-design-handoff/v2'
  asset_groups: ProductionDesignAssetGroup[]
}

export type ProductionDesignCanvasDelivery = {
  groups: number
  nodes: number
  createdNodes: number
  updatedNodes: number
  skippedNodes: number
  connectedEdges: number
}

export type ProductionDesignCanvasIssue = { path: string; message: string }
export type ProductionDesignCanvasDiagnosis = {
  matched: boolean
  payload: ProductionDesignCanvasPayload | null
  issues: ProductionDesignCanvasIssue[]
}

function normalizeGroup(value: unknown, path: string, issues: ProductionDesignCanvasIssue[], legacyNames: boolean): ProductionDesignAssetGroup | null {
  if (!isJsonRecord(value) || !['character', 'scene', 'prop'].includes(String(value.assetType))) {
    issues.push({ path: `${path}.assetType`, message: uiText('assetGroupsMustBeCharacterSceneOrProp') })
    return null
  }
  const parent = isJsonRecord(value.parentGroup) ? value.parentGroup : null
  const sourceLinks = (record: Record<string, unknown>, fieldPath: string) => {
    const links: { source_context_ids?: string[]; source_cut_ids?: string[] } = {}
    for (const key of ['source_context_ids', 'source_cut_ids'] as const) {
      if (!(key in record)) continue
      const ids = record[key]
      if (!Array.isArray(ids) || !ids.length || !ids.every(id => typeof id === 'string' && !!id.trim())
        || new Set(ids.map(id => String(id).trim())).size !== ids.length) {
        issues.push({ path: `${fieldPath}.${key}`, message: uiText('assetSourcesMustBeNonemptyArraysOfUnique') })
      } else links[key] = ids.map(id => String(id).trim())
    }
    return links
  }
  const groupLinks = sourceLinks(value, path)
  const rawNodes = Array.isArray(value.nodes) ? value.nodes : []
  const nodes = rawNodes.flatMap((raw, index) => {
    const nodePath = `${path}.nodes[${index}]`
    if (!isJsonRecord(raw)) {
      issues.push({ path: nodePath, message: uiText('assetNodesMustBeObjects') })
      return []
    }
    const assetId = typeof raw.assetId === 'string' ? raw.assetId.trim() : ''
    const referenceTag = typeof raw.referenceTag === 'string' ? raw.referenceTag.trim() : ''
    const rawTitle = typeof raw.title === 'string' ? raw.title.trim() : ''
    const title = legacyNames && referenceTag.startsWith('@') && /[\p{Script=Han}]/u.test(referenceTag)
      ? referenceTag.slice(1) : rawTitle
    const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : ''
    for (const [field, content] of Object.entries({ assetId, title, prompt })) {
      if (!content) issues.push({ path: `${nodePath}.${field}`, message: uiText('assetNodeIsMissing', { value1: field }) })
    }
    if (!isAssetReferenceTag(referenceTag)) {
      issues.push({ path: `${nodePath}.referenceTag`, message: uiText('assetHasAnInvalidReferenceUseActualassetnameWith', { value1: title || assetId || index + 1, value2: referenceTag || '（空）' }) })
    } else if (referenceTag !== `@${title}`) {
      issues.push({ path: `${nodePath}.referenceTag`, message: uiText('assetReferenceMustMatchItsTitleExpectedReceived', { value1: title, value2: referenceTag }) })
    }
    if (!assetId || !isAssetReferenceTag(referenceTag) || !title || referenceTag !== `@${title}` || !prompt) return []
    return [{
      assetId,
      referenceTag,
      title,
      prompt,
      ...(typeof raw.modelKey === 'string' && raw.modelKey.trim() ? { modelKey: raw.modelKey.trim() } : {}),
      ...(isJsonRecord(raw.params) ? { params: raw.params } : {}),
      ...sourceLinks(raw, nodePath),
    }]
  })
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  const groupKey = typeof value.groupKey === 'string' ? value.groupKey.trim() : ''
  // Older creative deliveries used task:scene:type:asset group keys without a
  // parentGroup. The stable scene prefix is enough to reconstruct its board.
  const marker = `:${String(value.assetType)}:`
  const markerAt = groupKey.lastIndexOf(marker)
  const inferredKey = markerAt > 0 ? groupKey.slice(0, markerAt) : ''
  const sceneId = inferredKey.split(':').at(-1) || ''
  const parentKey = parent && typeof parent.key === 'string' ? parent.key.trim() : inferredKey
  const parentName = parent && typeof parent.name === 'string' ? parent.name.trim() : sceneId ? `场次 ${sceneId}` : ''
  for (const [field, content] of Object.entries({ name, groupKey, 'parentGroup.key': parentKey, 'parentGroup.name': parentName })) {
    if (!content) issues.push({ path: `${path}.${field}`, message: uiText('assetGroupIsMissing', { value1: field }) })
  }
  if (!rawNodes.length) issues.push({ path: `${path}.nodes`, message: uiText('anAssetGroupMustIncludeAtLeastOne') })
  if (!name || !groupKey || !parentKey || !parentName || !nodes.length || nodes.length !== rawNodes.length) return null
  return { name, groupKey, assetType: value.assetType as AssetType, parentGroup: { key: parentKey, name: parentName }, ...groupLinks, nodes }
}

/** Parse only the explicit machine contract; ordinary art conversation can never mutate the canvas. */
export function parseProductionDesignCanvasPayload(text: string): ProductionDesignCanvasPayload | null {
  return diagnoseProductionDesignCanvasPayload(text).payload
}

/** Keep invalid deliveries atomic, but expose exactly why they cannot be delivered. */
export function diagnoseProductionDesignCanvasPayload(text: string): ProductionDesignCanvasDiagnosis {
  let firstIssues: ProductionDesignCanvasIssue[] | null = null
  for (const value of parseEmbeddedJson(text)) {
    if (!isJsonRecord(value)) continue
    const schema = value.schema
    if (schema !== 'production-design-canvas/v1' && schema !== 'production-design-handoff/v2') continue
    const issues: ProductionDesignCanvasIssue[] = []
    if (schema === 'production-design-handoff/v2' && value.status !== 'complete') {
      firstIssues ??= [{ path: 'status', message: uiText('artHandoffIsIncompleteAndCannotBeAdded') }]
      continue
    }
    const rawGroups = Array.isArray(value.asset_groups) ? value.asset_groups : Array.isArray(value.assets) ? value.assets : []
    if (!rawGroups.length) issues.push({ path: 'asset_groups', message: uiText('artResultsRequireNonemptyAssetGroupsCompletionSummaries') })
    const groups = rawGroups.map((group, index) => normalizeGroup(group, `asset_groups[${index}]`, issues, schema === 'production-design-handoff/v2'))
      .filter(Boolean) as ProductionDesignAssetGroup[]
    const tags = new Set<string>(), ids = new Set<string>(), groupKeys = new Set<string>()
    groups.forEach((group, groupIndex) => {
      if (groupKeys.has(group.groupKey)) issues.push({ path: `asset_groups[${groupIndex}].groupKey`, message: uiText('duplicateAssetGroupIdentifier', { value1: group.groupKey }) })
      groupKeys.add(group.groupKey)
      group.nodes.forEach((node, nodeIndex) => {
        const path = `asset_groups[${groupIndex}].nodes[${nodeIndex}]`
        if (tags.has(node.referenceTag)) issues.push({ path: `${path}.referenceTag`, message: uiText('duplicateAssetReference', { value1: node.referenceTag }) })
        if (ids.has(node.assetId)) issues.push({ path: `${path}.assetId`, message: uiText('duplicateAssetIdentifier', { value1: node.assetId }) })
        tags.add(node.referenceTag); ids.add(node.assetId)
      })
    })
    if (!issues.length && groups.length === rawGroups.length && groups.length) {
      return { matched: true, payload: { schema, asset_groups: groups }, issues: [] }
    }
    firstIssues ??= issues
  }
  if (firstIssues) return { matched: true, payload: null, issues: firstIssues }
  if (/production-design-(?:canvas\/v1|handoff\/v2)/.test(text)) {
    return { matched: true, payload: null, issues: [{ path: 'result', message: uiText('theArtAssetResultIsNotCompleteParseable') }] }
  }
  return { matched: false, payload: null, issues: [] }
}

/** Deterministic local delivery: no MCP, no model call, and no generation request. */
export function deliverProductionDesignToCanvas(
  payload: ProductionDesignCanvasPayload,
  options: { reveal?: boolean; sourceScope?: CrewAssetSourceScope } = {},
): ProductionDesignCanvasDelivery {
  let createdNodes = 0
  let updatedNodes = 0
  let skippedNodes = 0
  let connectedEdges = 0
  for (const spec of payload.asset_groups) {
    let store = useGenerationCanvasStore.getState()
    let parent = store.groups.find((group) => group.groupKey === spec.parentGroup.key) ?? null
    if (!parent) parent = store.createGroup('shots', spec.parentGroup.name)
    if (!parent) continue
    useGenerationCanvasStore.setState((state) => ({
      groups: state.groups.map((group) => group.id === parent!.id
        ? { ...group, groupKey: spec.parentGroup.key, groupRole: 'scene-board', updatedAt: Date.now() }
        : group),
    }))

    store = useGenerationCanvasStore.getState()
    let child = store.groups.find((group) => group.groupKey === spec.groupKey) ?? null
    if (!child) child = store.createGroup('shots', spec.name)
    if (!child) continue
    useGenerationCanvasStore.setState((state) => ({
      groups: state.groups.map((group) => group.id === child!.id
        ? { ...group, groupKey: spec.groupKey, parentGroupId: parent!.id, updatedAt: Date.now() }
        : group),
    }))

    // Plan only new members. Retrying a delivery must not rearrange the user's existing cards.
    store = useGenerationCanvasStore.getState()
    const members = store.nodes.filter(node => node.groupId === child.id)
    const origin = members.length ? {
      x: Math.min(...members.map(node => node.position.x)),
      y: Math.max(...members.map(node => node.position.y + getGenerationNodeFootprintSize(node.kind, node.size, node).height)),
    } : { x: 120, y: 360 }
    const drafts = spec.nodes.filter(asset => !store.nodes.some(node => node.meta?.assetId === asset.assetId))
      .map(asset => ({ id: asset.assetId, kind: 'image' as const, prompt: asset.prompt,
        categoryId: 'shots', meta: { ...asset.params, aspect_ratio: asset.params?.aspect_ratio ?? '16:9' } }))
    const grid = tidyNodeGrid(drafts, getInsertionViewport('shots')?.width ?? 1400, 3)
    const placed = positionInsertionBatch(drafts.map(draft => {
      const offset = grid.positions.get(draft.id)!
      return { ...draft, position: { x: origin.x + offset.x, y: origin.y + offset.y } }
    }), store.nodes)
    const positions = new Map(placed.map(node => [node.id, node.position]))

    for (const asset of spec.nodes) {
      store = useGenerationCanvasStore.getState()
      const existing = store.nodes.find((node) => node.meta?.assetId === asset.assetId)
      const scope = options.sourceScope
      const contexts = asset.source_context_ids ?? spec.source_context_ids
      const declaredCuts = asset.source_cut_ids ?? spec.source_cut_ids
      const contextCuts = contexts?.flatMap(id => scope?.contextCuts[id] ?? [])
      const validContexts = !contexts || contexts.every(id => !!scope?.contextCuts[id]?.length)
      const cuts = validContexts && (!contexts || !declaredCuts || declaredCuts.every(id => contextCuts?.includes(id)))
        ? [...new Set(declaredCuts ?? contextCuts ?? [])] : []
      const meta = {
        ...(existing?.meta || {}),
        ...(asset.params || {}),
        ...(asset.modelKey ? { modelKey: asset.modelKey } : {}),
        aspect_ratio: asset.params?.aspect_ratio ?? '16:9',
        assetId: asset.assetId,
        referenceTag: asset.referenceTag,
        groupKey: spec.groupKey,
        assetType: spec.assetType,
        ...(scope?.rootTaskId ? { assetSourceRootTaskId: scope.rootTaskId, assetSourceCutIds: cuts } : {}),
      }
      if (existing) {
        const metaChanged = JSON.stringify(existing.meta || {}) !== JSON.stringify(meta)
        if (!existing.prompt?.trim()) {
          // Restore only an empty prompt. The user's title, parameters, result and any non-empty prompt win.
          store.updateNode(existing.id, { prompt: asset.prompt, meta })
          updatedNodes += 1
        } else if (metaChanged) {
          // Stable reference identity is workflow metadata, not user-authored prompt content.
          store.updateNode(existing.id, { meta })
          updatedNodes += 1
        } else {
          skippedNodes += 1
        }
      } else {
        const node = store.addNode({ kind: 'image', title: asset.title, prompt: asset.prompt, meta, categoryId: 'shots',
          position: positions.get(asset.assetId), exactPosition: true, select: false })
        useGenerationCanvasStore.getState().moveNodeToGroup(node.id, child.id)
        createdNodes += 1
      }
    }
  }
  connectedEdges += reconcileDirectorStagingReferences()
  connectedEdges += reconcileDirectorPromptReferences()
  useGenerationCanvasStore.getState().commitPersistedChange()
  if (options.reveal !== false && createdNodes + updatedNodes > 0) {
    const workbench = useWorkbenchStore.getState()
    workbench.setActiveCategoryId('shots')
    workbench.setWorkspaceMode('generation')
    if (!getInsertionViewport('shots')) workbench.requestCanvasFit()
  }
  return { groups: payload.asset_groups.length, nodes: createdNodes + updatedNodes, createdNodes, updatedNodes, skippedNodes, connectedEdges }
}
