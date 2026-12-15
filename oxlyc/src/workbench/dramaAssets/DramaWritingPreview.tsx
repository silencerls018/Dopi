import { useId, useRef, useState, type ReactNode } from 'react'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'
import type { ImagePromptText } from './generationWriting'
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

export function PromptText({ label, text, onChange }: { label: string; text: string; onChange?: (value: string) => void }) {
  const fieldId = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const [status, setStatus] = useState('')
  const copy = async () => {
    const copied = await copyTextToClipboard(text).catch(() => false)
    if (!copied) {
      field.current?.focus()
      field.current?.select()
    }
    setStatus(copied ? '已复制' : '已选中全文，可用系统复制快捷键复制')
  }
  return <div className="drama-writing-field">
    <div className="drama-writing-field-heading">
      <label htmlFor={fieldId}>{label}</label>
      <small>{text.length.toLocaleString()} 字符</small>
      <button type="button" aria-label={'复制' + label} onClick={copy}>复制</button>
    </div>
    <textarea id={fieldId} ref={field} readOnly={!onChange} rows={2} value={text}
      onChange={onChange && (event => { setStatus(''); onChange(event.target.value) })} />
    {status && <small role="status">{status}</small>}
  </div>
}

export function DramaWritingPreview({ items, title = '提示词预览', promptLabel = '成品提示词', renderReference, referencesAfterPrompt, onEdit, disabled }: {
  items: readonly DramaWritingPreviewItem[]
  title?: string
  promptLabel?: string
  renderReference?: (assetId: string) => ReactNode
  referencesAfterPrompt?: boolean
  onEdit?: (id: string, change?: Partial<ImagePromptText>) => void
  disabled?: boolean
}) {
  const headingId = useId()
  const [assetId, setAssetId] = useState('')
  const item = items.find(candidate => candidate.id === assetId) ?? items[0]
  if (!item) return null
  const edit = onEdit && !disabled && !item.locked ? onEdit : undefined
  const sent = item.submission?.writing
  return <section className="drama-writing-preview" aria-labelledby={headingId}>
    <h3 id={headingId}>{title}</h3>
    {items.length > 1 ? <label>查看资产（{items.length} 项）
      <select value={item.id} onChange={event => setAssetId(event.target.value)}>
        {items.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
      </select>
    </label> : <strong className="drama-writing-asset-name">{item.name}</strong>}
    {!referencesAfterPrompt && renderReference?.(item.id)}
    <div className="drama-writing-origin">
      {item.source && <small>写词来源 · {item.source}</small>}
      {sent && <strong>{item.locked ? '原任务已发送' : '本次发送'} · {sent.promptLanguage === 'zh' ? '中文' : sent.promptLanguage === 'en' ? '英文' : '原文'}</strong>}
      {onEdit && <small>{item.locked ? '继续原任务，沿用提交时的用词' : item.modified ? '已修改 · 仅用于本批' : '可直接编辑 · 仅用于本批'}</small>}
      {item.modified && <button type="button" disabled={!edit} onClick={() => edit?.(item.id)}>恢复原文</button>}
    </div>
    <PromptText key={item.id + ':prompt'} label={promptLabel} text={item.prompt}
      onChange={edit && (prompt => edit(item.id, { prompt }))} />
    {(onEdit ? item.negativePrompt !== undefined : !!item.negativePrompt?.trim()) && <PromptText key={item.id + ':negative'} label="负向提示词" text={item.negativePrompt ?? ''}
      onChange={edit && (negativePrompt => edit(item.id, { negativePrompt }))} />}
    {item.submission?.issue && <p role="alert">{item.submission.issue}</p>}
    {sent && sent.prompt !== item.prompt && <PromptText label="本次发送的成品提示词" text={sent.prompt} />}
    {sent?.negativePrompt && sent.negativePrompt !== item.negativePrompt && <PromptText label="本次发送的负向提示词" text={sent.negativePrompt} />}
    {referencesAfterPrompt && renderReference?.(item.id)}
  </section>
}
