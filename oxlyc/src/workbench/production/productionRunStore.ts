import { create } from 'zustand'

import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { productionRunApi } from './productionRunApi'

type ProductionRunStore = {
  projectId: string | null
  run: ProductionRun | null
  cursor: number
  loading: boolean
  error: string | null
  load: (projectId: string) => Promise<void>
  poll: () => Promise<void>
  reset: () => void
}

export function isActiveProductionRun(run: { status: string }): boolean {
  return run.status !== 'completed' && run.status !== 'cancelled'
}

export const useProductionRunStore = create<ProductionRunStore>()((set, get) => {
  // A reload of the same project also invalidates earlier reads and polls.
  let generation = 0
  let pendingPoll: { generation: number; runId: string; promise: Promise<void> } | null = null
  return {
    projectId: null,
    run: null,
    cursor: 0,
    loading: false,
    error: null,

    load: async (projectId) => {
      const clean = projectId.trim()
      if (!clean) {
        get().reset()
        return
      }
      const requestGeneration = ++generation
      set({ projectId: clean, run: null, cursor: 0, loading: true, error: null })
      try {
        const summaries = await productionRunApi.list(clean)
        if (generation !== requestGeneration) return
        const summary = summaries.find(isActiveProductionRun) ?? summaries[0]
        const run = summary ? await productionRunApi.read(clean, summary.runId) : null
        if (generation !== requestGeneration) return
        set({ run, cursor: run?.snapshotCursor ?? 0, loading: false })
      } catch (error) {
        if (generation === requestGeneration) set({ loading: false, error: error instanceof Error ? error.message : String(error) })
      }
    },

    poll: async () => {
      const { projectId, run, cursor } = get()
      if (!projectId || !run || !isActiveProductionRun(run)) return
      const requestGeneration = generation
      if (pendingPoll?.generation === requestGeneration && pendingPoll.runId === run.runId) return pendingPoll.promise
      const current = () => generation === requestGeneration && get().run?.runId === run.runId
      const request = { generation: requestGeneration, runId: run.runId, promise: Promise.resolve() }
      pendingPoll = request
      request.promise = (async () => {
        try {
          const events = await productionRunApi.events(projectId, run.runId, cursor)
          if (!current()) return
          const nextCursor = events.reduce((latest, event) => Math.max(latest, event.cursor), cursor)
          const newestRevision = events.reduce((latest, event) => Math.max(latest, event.runRevision), run.revision)
          if (newestRevision > run.revision) {
            const refreshed = await productionRunApi.read(projectId, run.runId)
            if (current()) {
              set({ run: refreshed, cursor: refreshed?.snapshotCursor ?? nextCursor, error: null })
            }
          } else if (nextCursor !== get().cursor || get().error) {
            set({ cursor: nextCursor, error: null })
          }
        } catch (error) {
          if (current()) set({ error: error instanceof Error ? error.message : String(error) })
        } finally {
          if (pendingPoll === request) pendingPoll = null
        }
      })()
      return request.promise
    },

    reset: () => {
      generation++
      set({ projectId: null, run: null, cursor: 0, loading: false, error: null })
    },
  }
})
