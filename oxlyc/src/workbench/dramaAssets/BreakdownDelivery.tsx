import { useMemo } from 'react'
import { parseBreakdownReply } from './originalBreakdown'

export function BreakdownDelivery({ text, raw }: { text?: string; raw?: Record<string, unknown> | null }) {
  const rows = useMemo(() => {
    let table = raw
    if (text !== undefined) {
      try { table = parseBreakdownReply(text) } catch { return [] }
    }
    if (!table?.assets || typeof table.assets !== 'object') return []
    return Object.entries(table.assets).flatMap(([category, assets]) => Array.isArray(assets)
      ? assets.filter((row): row is string[] => Array.isArray(row) && typeof row[0] === 'string' && typeof row[2] === 'string')
        .map(row => ({ category, name: row[0], prompt: row[2] })) : [])
  }, [text, raw])
  return rows.length ? (
    <details>
      <summary>查看已交付的 {rows.length} 条资产提示词</summary>
      {rows.map((row, index) => <details key={index}>
        <summary>{row.category} · {row.name}</summary><p style={{ whiteSpace: 'pre-wrap' }}>{row.prompt}</p>
      </details>)}
    </details>
  ) : null
}
