import type { SimpaiBridge } from '../../../../desktop/simpaiBridgeTypes'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'

// A pending run belongs to one project and one source node. Never persist the
// request body (uploaded files), a service URL or any output paths here.
export type CThinkRun = {
  runId: string
  projectId: string
  presetName: string
  modelLabel: string
  engineType: string
  provenance?: GenerationNodeResult['provenance']
}

export function readCThinkRun(node: Pick<GenerationCanvasNode, 'id' | 'kind' | 'meta'>, projectId?: string | null): CThinkRun | null {
  const run = node.meta?.cthinkRun as Partial<CThinkRun> | undefined
  const prefix = `oxlyc-${node.id}-`
  if (node.kind !== 'cthink' || !run || typeof run.runId !== 'string' || !run.runId.startsWith(prefix)
    || !/^\d+$/.test(run.runId.slice(prefix.length))
    || typeof run.projectId !== 'string' || !run.projectId || (projectId !== undefined && projectId !== run.projectId)
    || typeof run.presetName !== 'string' || typeof run.modelLabel !== 'string' || typeof run.engineType !== 'string') return null
  return run as CThinkRun
}

export const isCThinkConnectionError = (error: unknown) => String(error).includes('[CTHINK_UNREACHABLE]')

export function cthinkProgress(value: unknown, finished: boolean) {
  if (finished) return 100
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0) return 0
  // Native C-Think reports 0..1. Some versions report 0..100. A full
  // progress bar does not guarantee that the final file has been written.
  return Math.min(99, Math.round(n <= 1 ? n * 100 : n))
}

const retryDelays = [1200, 2400, 4800, 8000]

// Only poll can be replayed. The caller decides whether to retain the ticket
// on errors, and cancels observation when its canvas session is disposed.
export async function pollCThinkRun(
  bridge: Pick<SimpaiBridge, 'poll'>,
  run: CThinkRun,
  isCurrent: () => boolean,
  onReconnect: () => void,
): Promise<Record<string, unknown> | null> {
  for (let attempt = 0; isCurrent(); attempt++) {
    try {
      const record = await bridge.poll({ run_id: run.runId })
      if (!isCurrent()) return null
      if (record.run_id != null && record.run_id !== run.runId) throw new Error('C-Think AI returned a different run ID')
      if (record.ok === false) throw new Error(String(record.error || record.message || 'C-Think AI poll failed'))
      if (!record.state) throw new Error('C-Think AI returned no task state')
      return record
    } catch (error) {
      if (!isCurrent()) return null
      if (!isCThinkConnectionError(error) || attempt >= retryDelays.length) throw error
      if (!attempt) onReconnect()
      await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]))
    }
  }
  return null
}
