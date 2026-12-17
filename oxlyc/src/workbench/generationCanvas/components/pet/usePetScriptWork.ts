import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { isScriptDocumentNode } from '../../model/scriptDocument'
import { useScriptDelivery, type ScriptCard, type ScriptDelivery } from './useScriptDelivery'
import type { PetScriptTurn } from './petScriptTurn'

/** Cap the choreography, never the contents of the review tray. */
export function scriptStacks(cards: readonly ScriptCard[]): ScriptCard[] {
  if (cards.length <= 4) return [...cards]
  const tail = cards.slice(2)
  return [...cards.slice(0, 2), { ...tail[0], category: 'unknown', name: '', count: tail.reduce((n, card) => n + card.count, 0) }]
}

type FlightState = {
  runId: string; seen: Set<string>; queue: ScriptCard[]; flying: ScriptCard[]
  landing?: ScriptCard; landed: number; beat: number
}
export const emptyFlights: FlightState = { runId: '', seen: new Set(), queue: [], flying: [], landed: 0, beat: 0 }

export function collectCards(previous: FlightState, delivery: ScriptDelivery, skip: boolean): FlightState {
  const { runId, initialIds, cards } = delivery
  if (!runId || delivery.phase === 'published') return emptyFlights
  const current = previous.runId === runId ? previous : { ...emptyFlights, runId, seen: new Set(initialIds), landed: initialIds.length }
  const added = cards.filter(card => !current.seen.has(card.id))
  if (!added.length) return current
  const seen = new Set(current.seen)
  for (const card of added) seen.add(card.id)
  if (skip) return { ...current, seen, landed: current.landed + added.length }
  return { ...current, seen, queue: scriptStacks([...current.queue, ...added]) }
}

function useFlights(delivery: ScriptDelivery, blocked: boolean, lightweight: boolean) {
  const [state, set] = useState(emptyFlights)
  useLayoutEffect(() => {
    const skip = lightweight || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    set(before => collectCards(before, delivery, skip))
  }, [delivery, lightweight])
  const { runId, queue, beat } = state
  useEffect(() => {
    if (!queue.length || blocked) return
    const timer = window.setTimeout(() => set(current => {
      const [landing, ...rest] = current.queue
      if (!landing || current.runId !== runId) return current
      return { ...current, queue: rest, flying: [...current.flying, landing], landing, beat: Date.now() }
    }), Math.max(0, beat + 620 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [runId, queue, beat, blocked])
  const onLanded = useCallback((id: string) => set(current => {
    const item = current.flying.find(card => card.id === id)
    if (current.runId !== runId || !item) return current
    return { ...current, landed: current.landed + item.count, flying: current.flying.filter(card => card !== item),
      landing: current.landing === item ? undefined : current.landing }
  }), [runId])
  return { onLanded, ...(runId === delivery.runId ? state : emptyFlights) }
}

export function usePetScriptWork(projectId: string, canvasId: string, turn: PetScriptTurn | undefined, blocked: boolean, lightweight: boolean, en: boolean) {
  const nodeId = useGenerationCanvasStore(state => {
    if (!turn?.nodeId) return
    const node = state.nodes.find(n => n.id === turn.nodeId)
    if (node && isScriptDocumentNode(node) && node.meta?.scriptUrl === turn.url) return node.id
  })
  // If the sidebar was expanded at the time of a receipt, its existing
  // results become the baseline when the character returns.
  const mountedReceipt = useRef(turn?.receipt ? turn.id : undefined)
  const delivery = useScriptDelivery({ projectId, canvasId, enabled: true, busy: turn?.busy, fresh: turn?.fresh && mountedReceipt.current !== turn.id,
    taskId: turn?.taskId, receipt: turn?.receipt, rewrite: turn?.rewrite })
  const { queue, flying, landing, landed, onLanded } = useFlights(delivery, blocked, lightweight)
  const pending = !!(queue.length || flying.length)
  const active = delivery.active || pending || !!(nodeId && turn?.busy && delivery.source === 'none')
  const label = delivery.unit === 'asset' ? (en ? 'Writing' : '写提示词') : (en ? 'Reading' : '读剧本')
  const progress = !delivery.active || !delivery.total ? '' :
    ' ' + delivery.completed + '/' + delivery.total + (en ? '' : delivery.unit === 'asset' ? ' 张' : ' 段')
  const duty = !delivery.active && pending ? (en ? 'Sending cards' : '递卡中') : label + progress
  const linked = delivery.source === 'none' || delivery.source === 'chat' ? nodeId : undefined
  return { delivery, active, pending, landing, landed, onLanded, duty, nodeId: linked,
    key: delivery.source === 'library' || delivery.source === 'rewrite' ? delivery.runId : turn?.id }
}
