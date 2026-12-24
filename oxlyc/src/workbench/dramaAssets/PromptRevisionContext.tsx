import { createContext, useCallback, useContext, useId, useMemo, useState } from 'react'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import type { DramaExecutionSelection } from './dramaExecutionSelection'

type Options = {
  projectId: string
  canvasId: string
  preferences: CanvasAssistantPreferences
  execution: DramaExecutionSelection
  setExecution: (value: DramaExecutionSelection) => void
}

type Revision = Options & { block: (field: string, active: boolean) => void }
export const PromptRevisionContext = createContext<Revision | null>(null)

// Multiple editors can share a batch. Closing one must not unlock another's pending instruction.
export function useRevisionController(options: Options) {
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const block = useCallback((field: string, active: boolean) => {
    setPending(previous => {
      if (previous.has(field) === active) return previous
      const next = new Set(previous)
      if (active) next.add(field)
      else next.delete(field)
      return next
    })
  }, [])
  return { value: { ...options, block }, blocked: pending.size > 0 }
}

export function usePromptRevision() {
  const context = useContext(PromptRevisionContext)
  const id = useId()
  const block = context?.block
  const setBlocked = useCallback((active: boolean) => block?.(id, active), [block, id])
  return useMemo(() => context && { ...context, setBlocked }, [context, setBlocked])
}
