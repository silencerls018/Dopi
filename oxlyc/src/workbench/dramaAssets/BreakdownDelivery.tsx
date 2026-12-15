import { useMemo, useState } from 'react'
import { parseBreakdownReply } from './originalBreakdown'
import { readStatePrompts } from './model'

function deliveredStates(versions: unknown, category: string, name: string) {
  const specs = versions as Record<string, Record<string, { state_prompts?: unknown }>> | undefined
  const states = specs?.[category]?.[name]?.state_prompts
  if (!states) return
  try { return readStatePrompts(states, name) } catch { return } // Unreviewed drafts can contain partial fields.
}

export function BreakdownDelivery({ text, raw }: { text?: string; raw?: Record<string, unknown> | null }) {
  const [expanded, setExpanded] = useState(false)
  const rows = useMemo(() => {
    let table = raw
    if (text !== undefined) {
      try { table = parseBreakdownReply(text) } catch { return [] }
    }
    if (!table?.assets || typeof table.assets !== 'object') return []
    return Object.entries(table.assets).flatMap(([category, assets]) => Array.isArray(assets)
      ? assets.filter((row): row is string[] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[2] === 'string' && !!row[2].trim())
        .map(row => ({ category, name: row[0], prompt: row[2], states: deliveredStates(table?.asset_versions, category, row[0]) })) : [])
  }, [text, raw])
  return rows.length ? (
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>查看已交付的 {rows.length} 条资产提示词</summary>
      {expanded && rows.map((row, index) => <details key={index}>
        <summary>{row.category} · {row.name}</summary>
        {row.states?.length ? row.states.map(state => <details key={state.label}>
          <summary>{state.label}</summary>
          <p style={{ whiteSpace: 'pre-wrap' }}>{state.prompt}</p>
          {state.negativePrompt && <p style={{ whiteSpace: 'pre-wrap' }}>负向提示词<br />{state.negativePrompt}</p>}
          {state.editPrompt && state.editPrompt !== state.prompt && <p style={{ whiteSpace: 'pre-wrap' }}>参考图编辑词<br />{state.editPrompt}</p>}
        </details>) : <p style={{ whiteSpace: 'pre-wrap' }}>{row.prompt}</p>}
      </details>)}
    </details>
  ) : null
}
