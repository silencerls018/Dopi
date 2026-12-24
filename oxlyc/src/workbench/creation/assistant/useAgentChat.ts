import React from 'react'
import { useCreationHistory, type CreationMessage } from './history'
import { prepareTurn, type Turn, type Interaction } from './agentTurn'
import { useAssistantStrings } from './strings'

type Action = 'apply' | 'undo' | 'decline'

export function useAgentChat(projectId: string) {
  const ui = useAssistantStrings()
  const history = useCreationHistory(projectId)
  const { threadId, messages, update, ready } = history
  const flight = React.useRef<AbortController | null>(null)
  const interrupt = React.useRef<(() => void) | undefined>(undefined)
  const [activity, setActivity] = React.useState('')
  const [error, setError] = React.useState('')
  const [interactions] = React.useState(() => new Map<string, Interaction>())
  React.useEffect(() => () => {
    interrupt.current?.()
    flight.current?.abort()
    flight.current = null
    interactions.clear()
  }, [interactions])
  const act = (id: string, action: Action) => {
    if (flight.current) return
    const live = interactions.get(id)
    if (!live) return
    try {
      if (action === 'apply') {
        if (!live.apply) return
        const result = live.apply()
        interactions.set(id, result)
      } else {
        if (action === 'undo') live.undo?.()
        interactions.delete(id)
      }
      update(threadId, rows => rows.map(m => m.id !== id ? m : {
        ...m, action: action === 'apply' ? 'applied' : action === 'undo' ? 'undone' : 'declined',
      }))
      setError('')
    } catch (e) { setError(e instanceof Error ? e.message : ui.expired) }
  }

  const send = (input: Turn) => {
    if (flight.current || !ready || (!input.message && !input.mode)) return false
    let turn: ReturnType<typeof prepareTurn>
    try { turn = prepareTurn(input) } catch (e) {
      setError(e instanceof Error ? e.message : ui.failedChat)
      return false
    }
    const id = crypto.randomUUID()
    const kind = input.mode || 'chat'
    const content = input.mode ? [ui[input.mode], input.message].filter(Boolean).join(' · ') : input.message
    const createdAt = Date.now()
    if (!update(threadId, rows => [...rows,
      { id: crypto.randomUUID(), role: 'user', kind, content, createdAt, label: turn.label, status: 'done' },
      { id, role: 'assistant', kind, content: '', createdAt, status: 'pending' },
    ])) { setError(ui.stale); return false }
    const task = new AbortController()
    flight.current = task
    setError('')
    setActivity(input.mode ? ui.writing : ui.working)
    let partial = ''
    let last = 0
    const change = (patch: Partial<CreationMessage>) => {
      if (task !== flight.current) return
      update(threadId, rows => rows.map(msg => msg.id === id ? { ...msg, ...patch } : msg))
    }
    interrupt.current = () => change({ content: partial, status: 'cancelled' })
    const delta = (text: string) => {
      partial += text
      if (task.signal.aborted || performance.now() - last < 80) return
      last = performance.now()
      change({ content: partial, status: 'streaming' })
    }
    void turn.run(messages, task.signal, delta, value => {
      if (flight.current === task) setActivity(value)
    }, label => change({ label })).then(result => {
      if (task !== flight.current) return
      task.signal.throwIfAborted()
      const live = result.interaction
      if (live) {
        // An old preview must not hold an entire document or canvas in memory indefinitely.
        while (interactions.size >= 8) interactions.delete(interactions.keys().next().value!)
        interactions.set(id, live)
      }
      change({ status: 'done', content: result.text, kind: result.kind || kind, action: live?.apply ? 'proposed' : undefined })
    }).catch(e => {
      if (task.signal.aborted) change({ content: partial, status: 'cancelled' })
      else change({ content: e instanceof Error ? e.message : ui.failedChat, status: 'error' })
    }).finally(() => {
      if (flight.current === task) { setActivity(''); flight.current = null; interrupt.current = undefined }
    })
    return true
  }
  return { history, interactions, activity, error, setError, act, send, stop: () => flight.current?.abort() }
}
export type AgentChat = ReturnType<typeof useAgentChat>
