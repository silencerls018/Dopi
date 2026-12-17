import { breakdownWritingInventory } from '../../../dramaAssets/breakdownAssetInventory'
import { importDramaMasterTable, type DramaAsset } from '../../../dramaAssets/model'
import type { SkillBreakdownState } from '../../../dramaAssets/skillBreakdownTask'
import { isDramaTaskId } from '../../../../../electron/shared/dramaAnalysisTool'
import type { WritingPreviewSaved } from '../../../../../electron/shared/writingPreviewDelivery'

export type ScriptCard = {
  id: string
  name: string
  category: DramaAsset['category'] | 'unknown'
  count: number
}

export type ScriptDelivery = {
  source: 'none' | 'chat' | 'library' | 'rewrite'
  runId: string
  taskId?: string
  previewTaskId?: string
  mode?: 'analysis' | 'full'
  active: boolean
  phase: 'idle' | 'reading' | 'writing' | 'review' | 'published' | 'error'
  completed: number
  total: number
  unit: 'segment' | 'asset'
  cards: readonly ScriptCard[]
  /** Restored cards are visible in the tray but never thrown a second time. */
  initialIds: readonly string[]
}

export const noDelivery: ScriptDelivery = {
  source: 'none', runId: '', active: false, phase: 'idle', completed: 0, total: 0, unit: 'segment',
  cards: [], initialIds: [],
}

function card({ id, name, category }: DramaAsset): ScriptCard {
  return { id, name, category, count: 1 }
}

/** Keep the order in which cards arrived, even when the next scene adds a role
 * above earlier props in the table. Reused props and new states keep one ID. */
export function submittedCards(raw: unknown, previous: readonly ScriptCard[]) {
  const { assets } = importDramaMasterTable(raw, undefined, true)
  const current = new Map(assets.filter(asset => !asset.archived).map(asset => [asset.id, card(asset)]))
  const ordered: ScriptCard[] = []
  for (const { id } of previous) {
    const entry = current.get(id)
    if (entry) {
      ordered.push(entry)
      current.delete(id)
    }
  }
  return ordered.concat([...current.values()])
}

/** The writing panel checkpoints twice before generating: started, then the
 * resolved rules. Only a continuous run seen from that baseline can deliver.
 * A canvas mounted halfway through a batch never claims another scene's work. */
export function previewProgress(projectId: string, canvasId: string) {
  let previous: WritingPreviewSaved | undefined
  let baseline: Set<string> | undefined
  let runId = ''
  return (event: WritingPreviewSaved): ScriptDelivery | undefined => {
    const { scope, revision, cards, wantedCount } = event
    if (event.projectId !== projectId || (scope !== 'library' && !isDramaTaskId(scope))) return
    const last = previous
    if (last?.scope === scope && revision <= last.revision) return
    previous = event
    const ids = new Set(cards.map(item => item.id))
    if (!event.started || !last?.started || last.scope !== scope || revision !== last.revision + 1 ||
        wantedCount !== last.wantedCount || last.cards.some(item => !ids.has(item.id))) {
      baseline = undefined
      return noDelivery
    }
    if (last.cards.length === cards.length) {
      if (!baseline) {
        baseline = ids
        runId = JSON.stringify([projectId, canvasId, 'preview', scope, revision])
      }
      return
    }
    if (!baseline) return
    const initial = baseline
    const added = cards.filter(item => !initial.has(item.id))
    // The panel can stop or fail after any checkpoint, without a final save.
    // The flight itself animates the receipt. Never pretend another is coming.
    return {
      source: 'rewrite', runId, previewTaskId: scope === 'library' ? undefined : scope,
      active: false, phase: 'review', unit: 'asset', completed: added.length, total: wantedCount - initial.size,
      cards: added, initialIds: [],
    }
  }
}

/** The import panel first enumerates scenes, then writes the pending prompts in
 * inventory order. Capture that order once. currentName already refers to the
 * NEXT item by the time the saved checkpoint reaches us. */
export function libraryProgress(projectId: string, canvasId: string) {
  let runId = ''
  let pending: ScriptCard[] = []
  let initialIds: string[] = []
  let cards: ScriptCard[] = []
  let delivered = -1
  return (job: SkillBreakdownState, finishedRevision?: number): ScriptDelivery => {
    if (!job.saved || job.saved.canvasId !== canvasId || job.status === 'idle') return noDelivery
    const key = JSON.stringify([projectId, canvasId, 'library', job.startedAt])
    const { draft } = job.saved
    const writing = draft.assetWriting
    if (runId !== key || !writing) {
      runId = key
      delivered = -1
      cards = []
      initialIds = []
    }
    if (writing && (delivered < 0 || delivered > writing.completed)) {
      const inventory = breakdownWritingInventory(draft.raw)
      const missing = new Set(inventory.pending.map(asset => asset.id))
      const written = inventory.library.assets.filter(asset => !asset.archived && !missing.has(asset.id))
      // A supplement may include another script's completed rows. Only restore
      // names when they can be reconciled with this run's saved count.
      cards = written.length === writing.completed ? written.map(card) : []
      initialIds = cards.map(item => item.id)
      pending = inventory.pending.map(card)
      delivered = writing.completed
    }
    if (writing && writing.completed > delivered) {
      const delta = writing.completed - delivered
      if (pending.length === writing.total - delivered) cards = cards.concat(pending.slice(0, delta))
      pending = pending.slice(delta)
      delivered = writing.completed
    }
    const active = job.status === 'running'
    const phase = job.status === 'error' ? 'error' : job.status === 'preview'
      ? finishedRevision === job.revision ? 'published' : 'review'
      : !active ? 'idle' : writing ? 'writing' : 'reading'
    return {
      source: 'library', runId, active, phase, mode: 'full', cards, initialIds,
      completed: writing?.completed ?? draft.completed, total: writing?.total ?? draft.units.length,
      unit: writing ? 'asset' : 'segment',
    }
  }
}
