import { useRef, useState, type Ref } from 'react'
import { IconFileText } from '@tabler/icons-react'
import type { MissingSceneQuote } from './originalBreakdownMerge'

export function SceneQuoteCorrection({ issue, source, busy, apply, detailsRef }: {
  issue: MissingSceneQuote; source: string; busy: boolean; apply: (quote: string) => void; detailsRef: Ref<HTMLDetailsElement>
}) {
  const sourceField = useRef<HTMLTextAreaElement>(null)
  const [selected, setSelected] = useState('')
  const copySelection = (field: HTMLTextAreaElement) => {
    const quote = field.value.slice(field.selectionStart, field.selectionEnd).trim()
    if (quote) setSelected(quote)
  }
  const locate = () => {
    const field = sourceField.current
    if (!field) return
    field.focus()
    const prefix = issue.quote.trim().slice(0, 12)
    const start = Math.max(0, source.indexOf(prefix))
    field.setSelectionRange(start, start)
  }
  return <details ref={detailsRef} className="drama-quote-correction" onToggle={event => { if (event.currentTarget.open) locate() }}>
    <summary><IconFileText size={16} aria-hidden="true" />对照原文修正第 {issue.scene} 场摘句</summary>
    <blockquote>{issue.quote}</blockquote>
    <label>在本段剧本中选取连续原句
      <textarea ref={sourceField} readOnly rows={5} value={source} aria-label="本段剧本原文"
        onMouseUp={event => copySelection(event.currentTarget)} onKeyUp={event => copySelection(event.currentTarget)}
        onSelect={event => copySelection(event.currentTarget)} />
    </label>
    <label>替换摘句<textarea rows={2} value={selected} disabled={busy} placeholder="选取上方原句，或在这里粘贴"
      onChange={event => setSelected(event.target.value)} /></label>
    <button type="button" disabled={busy || !selected.trim()} onClick={() => apply(selected.trim())}>替换并重新校核</button>
  </details>
}
