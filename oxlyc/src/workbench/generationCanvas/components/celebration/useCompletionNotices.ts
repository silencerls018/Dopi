import { useLayoutEffect, useState, type RefObject } from 'react'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { generationMediaResults, visibleGenerationResults } from '../../model/generationResults'
import { useGenerationCanvasStore as canvas } from '../../store/generationCanvasStore'

const MARK_MS = 90_000
const BURST_MS = 6_000
const MAX_MARKS = 48
const MAX_BURSTS = 3

type Notice = { id: string; resultId: string; burst: boolean; source: GenerationCanvasNode }

/** Ephemeral per canvas. No snapshot, undo entry, polling or pet dependency. */
export function useCompletionNotices(stage: RefObject<HTMLElement | null>) {
  const [notices, setNotices] = useState<Notice[]>([])
  useLayoutEffect(() => {
    const host = stage.current
    const pending = new Map<string, GenerationCanvasNode>()
    const since = new Map<string, number>()
    let timer: number | undefined
    function remove(id: string) {
      since.delete(id)
      return pending.delete(id)
    }
    function publish() {
      window.clearTimeout(timer)
      if (document.hidden) return
      const now = performance.now()
      let next = Infinity
      let bursts = 0
      const items: Notice[] = []
      for (const [id, node] of pending) {
        // Start the clock on return if the result arrived in the background.
        if (!since.has(id)) since.set(id, now)
        const age = now - since.get(id)!
        if (age >= MARK_MS) { remove(id); continue }
        const burst = age < BURST_MS && bursts++ < MAX_BURSTS
        next = Math.min(next, (burst ? BURST_MS : MARK_MS) - age)
        items.push({ id, resultId: node.result!.id, burst, source: node })
      }
      setNotices(items)
      if (Number.isFinite(next)) timer = window.setTimeout(publish, Math.ceil(next))
    }
    const unsubscribe = canvas.subscribe((state, before) => {
      if (state.transientHistoryRevision !== before.transientHistoryRevision &&
        state.persistRevision === before.persistRevision) {
        if (pending.size) { pending.clear(); since.clear(); publish() }
        return
      }
      if (state.nodes === before.nodes || state.persistRevision === before.persistRevision ||
        state.transientProgressRevision !== before.transientProgressRevision) return
      const arrivals = generationMediaResults(state, before)
      if (!arrivals.length && !pending.size) return
      for (const node of arrivals) {
        remove(node.id)
        pending.set(node.id, node)
      }
      // Drop superseded jobs, deleted nodes and duplicate controller cards.
      const valid = new Set(Array.from(visibleGenerationResults(pending, state.nodes, () => true),
        node => node.id))
      let changed = arrivals.length > 0
      for (const id of pending.keys()) {
        if (!valid.has(id) || pending.size > MAX_MARKS) { remove(id); changed = true }
      }
      if (changed) publish()
    })
    function acknowledge(event: PointerEvent) {
      if (!pending.size || !(event.target instanceof Element)) return
      const id = event.target.closest<HTMLElement>('.generation-canvas-v2-node[data-node-id]')?.dataset.nodeId
      if (id && remove(id)) publish()
    }
    function onVisibility() {
      if (pending.size || timer !== undefined) publish()
    }
    host?.addEventListener('pointerdown', acknowledge, true)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
      host?.removeEventListener('pointerdown', acknowledge, true)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [stage])
  return notices
}
