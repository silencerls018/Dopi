import type { CrewPayload, CrewRole } from './crewDeliveryContract'
import type { CrewSources } from './crewPromptComposer'
import { digest } from './crewDeliveryStore'
import { directorReferences } from './crewReferenceNames'
import { expandCameraDraft } from './crewCameraDraft'

type DraftRow = Record<string, unknown>
const rows = (value: unknown): DraftRow[] => Array.isArray(value) ? value.filter((row): row is DraftRow => !!row && typeof row === 'object' && !Array.isArray(row)) : []
function numberRows(list: DraftRow[], prefix: string) {
  const used = new Set(list.map(row => row.id).filter(id => typeof id === 'string'))
  let next = 1
  for (const row of list) if (row.id === undefined) {
    while (used.has(`${prefix}-${next}`)) next++
    row.id = `${prefix}-${next++}`
    used.add(row.id as string)
  }
}

/** Allocate omitted technical labels; existing authored references stay intact. Never infer a creative split. */
export function numberCreativePayload(draft: Record<string, unknown>, role: CrewRole, sources: CrewSources): CrewPayload {
  const p = structuredClone(draft)
  if (role === 'director') {
    const contexts = rows(p.contexts), briefs = rows(p.shotBriefs)
    numberRows(contexts, 'context'); numberRows(briefs, 'parent')
    if (p.parentShotIds === undefined && briefs.length) p.parentShotIds = briefs.map(row => row.id)
    if (contexts.length === 1) briefs.forEach(row => { if (row.contextId === undefined) row.contextId = contexts[0].id })
    const handoff = p.handoff as DraftRow | undefined
    for (const analysis of rows(handoff?.analysis)) {
      if (analysis.parentShotIds === undefined && Array.isArray(analysis.parentShotIndexes)) {
        analysis.parentShotIds = analysis.parentShotIndexes.map((index: unknown) => Number.isSafeInteger(index) && Number(index) > 0 ? briefs[Number(index) - 1]?.id : undefined)
        delete analysis.parentShotIndexes
      } else if (analysis.parentShotIds === undefined && briefs.length === 1) analysis.parentShotIds = [briefs[0].id]
    }
  }
  if (role === 'acting') {
    const events = rows(p.events); numberRows(events, 'event')
    const parents = sources.director?.payload.parentShotIds ?? []
    if (parents.length === 1) events.forEach(event => { if (event.parentShotId === undefined) event.parentShotId = parents[0] })
  }
  if (role === 'cinematography') {
    const shots = rows(p.shots), groups = rows(p.groups), events = sources.acting?.payload.events ?? []
    numberRows(shots, 'shot'); numberRows(groups, 'unit')
    for (const shot of shots) {
      if (shot.eventIds === undefined && events.length === 1 && shots.length === 1) shot.eventIds = [events[0].id]
      const parents = new Set((Array.isArray(shot.eventIds) ? shot.eventIds : []).map((id: unknown) => events.find(event => event.id === id)?.parentShotId))
      if (shot.parentShotId === undefined && parents.size === 1 && !parents.has(undefined)) shot.parentShotId = [...parents][0]
      if (shot.parentShotId === undefined && Array.isArray(shot.eventIds) && shot.eventIds.length === 0 && sources.director?.payload.parentShotIds?.length === 1) shot.parentShotId = sources.director.payload.parentShotIds[0]
    }
    if (sources.director?.payload.continuityVersion === 1) expandCameraDraft(shots, sources.director.payload)
    for (const group of groups) {
      if (group.shotIds === undefined && Array.isArray(group.shotIndexes)) {
        group.shotIds = group.shotIndexes.map((index: unknown) => Number.isSafeInteger(index) && Number(index) > 0 ? shots[Number(index) - 1]?.id : undefined)
        delete group.shotIndexes
      } else if (group.shotIds === undefined && groups.length === 1) group.shotIds = shots.map(shot => shot.id)
    }
  }
  if (role === 'art') for (const asset of rows(p.assets)) {
    if (asset.id === undefined) {
      const declared = directorReferences(sources.director?.payload).find(ref => ref.name === asset.name && ref.category === asset.category && ref.assetId)
      const previous = sources.art?.payload.assets?.find(row => row.name === asset.name && row.category === asset.category)
      asset.id = declared?.assetId ?? previous?.id ?? `asset-${digest([asset.category, asset.name]).slice(0, 16)}`
    }
    if (asset.variant === undefined) asset.variant = ''
  }
  return p as CrewPayload
}
