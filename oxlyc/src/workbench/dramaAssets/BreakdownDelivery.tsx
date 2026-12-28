import { useTranslation } from 'react-i18next'
import { flowCategory, flowLabel } from './assetFlowLabels'
import { useMemo, useState } from 'react'
import { parseBreakdownReply } from './originalBreakdown'
import { readStatePrompts } from './model'
import { imagePromptBody } from './imagePromptBody'

function deliveredStates(versions: unknown, category: string, name: string) {
  const specs = versions as Record<string, Record<string, { state_prompts?: unknown }>> | undefined
  const states = specs?.[category]?.[name]?.state_prompts
  if (!states) return
  try { return readStatePrompts(states, name) } catch { return } // Unreviewed drafts can contain partial fields.
}

export function BreakdownDelivery({ text, raw }: { text?: string; raw?: Record<string, unknown> | null }) {
  useTranslation()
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
      <summary>{flowLabel('查看已交付的 {0} 条资产提示词', rows.length)}</summary>
      {expanded && rows.map((row, index) => <details key={index}>
        <summary>{flowCategory(row.category)} · {row.name}</summary>
        {row.states?.length ? row.states.map(state => <details key={state.label}>
          <summary>{state.label}</summary>
          <p style={{ whiteSpace: 'pre-wrap' }}>{imagePromptBody(state)}</p>
          {state.editPrompt && state.editPrompt !== state.prompt && <p style={{ whiteSpace: 'pre-wrap' }}>{flowLabel('参考图编辑词')}<br />{state.editPrompt}</p>}
        </details>) : <p style={{ whiteSpace: 'pre-wrap' }}>{row.prompt}</p>}
      </details>)}
    </details>
  ) : null
}
