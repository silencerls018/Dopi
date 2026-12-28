import { assetText } from './assetText'
import { useId, useRef, useState, type ReactNode } from 'react'
import { PromptTextActions } from './PromptTextActions'
import type { ImagePromptText } from './generationWriting'
import { imagePromptBody } from './imagePromptBody'
import { PromptRevisionBar } from './PromptRevisionBar'
import { usePromptRevision } from './PromptRevisionContext'
import type { DramaSubmissionPreview } from './generationPreviewSession'
import './DramaWritingPreview.css'

export type DramaWritingPreviewItem = {
  id: string
  name: string
  prompt: string
  negativePrompt?: string
  source: string
  locked?: boolean
  modified?: boolean
  submission?: DramaSubmissionPreview
}

type PromptTextProps = {
  label: string; text: string; onChange?: (value: string) => void; clearable?: boolean
  autoFocus?: boolean; revisionKey?: string; source?: string; actions?: ReactNode
}

export function PromptText({ label, text, onChange, clearable, autoFocus, revisionKey, source, actions }: PromptTextProps) {
  const fieldId = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const revision = usePromptRevision()
  const count = text.length.toLocaleString() + assetText(' 字符')
  return <div className="drama-writing-field">
    <div className="drama-writing-field-heading">
      <label htmlFor={fieldId}>{label}</label><small title={source ? count : undefined}>{source || count}</small>
      <PromptTextActions label={label} text={text} field={field} onChange={onChange} />
      {clearable && onChange && <button type="button" aria-label={assetText('清空') + label} disabled={!text}
        onClick={() => { onChange(''); field.current?.focus() }}>{assetText('清空')}</button>}
      {actions}
    </div>
    <textarea id={fieldId} ref={field} readOnly={!onChange} rows={2} value={text} autoFocus={autoFocus}
      onChange={onChange && (event => onChange(event.target.value))} />
    {revision && revisionKey && onChange && !!text.trim() && <PromptRevisionBar key={revisionKey}
      scopeKey={revisionKey} field={field} text={text} onEdit={onChange} />}
  </div>
}

export function DramaWritingPreview({ items, selection, title = assetText('提示词预览'), promptLabel = assetText('成品提示词'), renderReference, referencesAfterPrompt, onEdit, disabled }: {
  items: readonly DramaWritingPreviewItem[]
  selection?: { id: string; select: (id: string) => void }
  title?: string
  promptLabel?: string
  renderReference?: (assetId: string) => ReactNode
  referencesAfterPrompt?: boolean
  onEdit?: (id: string, change?: Partial<ImagePromptText>) => void
  disabled?: boolean
}) {
  const headingId = useId()
  const [assetId, setAssetId] = useState('')
  const item = items.find(candidate => candidate.id === (selection?.id ?? assetId)) ?? items[0]
  if (!item) return null
  const edit = onEdit && !disabled && !item.locked ? onEdit : undefined
  const sent = item.submission?.writing
  const body = imagePromptBody(sent ?? item)
  return <section className="drama-writing-preview" aria-labelledby={headingId}>
    <h3 id={headingId}>{title}</h3>
    {items.length > 1 ? <label>{assetText('查看资产（')}{items.length} {assetText('项）')}
      <select value={item.id} onChange={event => (selection?.select ?? setAssetId)(event.target.value)}>
        {items.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label> : <strong className="drama-writing-asset-name">{item.name}</strong>}
    {!referencesAfterPrompt && renderReference?.(item.id)}
    <div className="drama-writing-origin">
      {item.source && <small>{assetText('写词来源 ·')} {item.source}</small>}
      {sent && <strong>{item.locked ? assetText('原任务已发送') : assetText('本次发送')} · {sent.promptLanguage === 'zh' ? assetText('中文') : sent.promptLanguage === 'en' ? assetText('英文') : assetText('原文')}</strong>}
      {onEdit && <small>{item.locked ? assetText('继续原任务，沿用提交时的用词') : item.modified ? assetText('已修改 · 仅用于本批') : assetText('可直接编辑 · 仅用于本批')}</small>}
      {item.modified && <button type="button" disabled={!edit} onClick={() => edit?.(item.id)}>{assetText('恢复原文')}</button>}
    </div>
    <PromptText key={item.id} label={promptLabel} text={body} revisionKey={JSON.stringify([item.id, title])}
      onChange={edit && (prompt => edit(item.id, { prompt, negativePrompt: undefined }))} />
    {item.submission?.issue && <p role="alert">{item.submission.issue}</p>}
    {referencesAfterPrompt && renderReference?.(item.id)}
  </section>
}
