import { useId, useState, type Dispatch, type SetStateAction } from 'react'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { PromptLanguageButtons } from './AssetPromptLanguages'
import { PromptText } from './DramaWritingPreview'
import type { ImagePromptText } from './generationWriting'
import type { DramaSubmissionPreview } from './generationPreviewSession'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { activeSavedGenerationPromptLanguage, readSavedGenerationPrompt, savedGenerationPromptKey, savedGenerationPromptText,
  selectSavedGenerationPromptLanguage, updateSavedGenerationPromptDraft,
  type SavedGenerationPromptDrafts, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'

export function SavedGenerationPrompts({ assets, doc, source, drafts, submissions, onDraftsChange, disabled }: {
  assets: DramaAsset[]
  doc: LibraryDocument
  source: SavedGenerationPromptSource
  drafts: SavedGenerationPromptDrafts
  submissions?: ReadonlyMap<string, DramaSubmissionPreview>
  onDraftsChange: Dispatch<SetStateAction<SavedGenerationPromptDrafts>>
  disabled?: boolean
}) {
  const title = useId()
  const [assetId, setAssetId] = useState('')
  const [reading, setReading] = useState<Record<string, DramaPromptLanguage>>({})
  const asset = assets.find(a => a.id === assetId) ?? assets[0]
  if (!asset) return null

  const fieldKey = savedGenerationPromptKey(asset.id, source)
  const automatic = submissions?.get(asset.id)?.writing
  const language = reading[fieldKey] ?? (submissions && source.kind === 'skill' ? doc.imagePromptLanguage ?? 'en' : 'zh')
  const row = readSavedGenerationPrompt(doc, asset, source, language)
  const record = doc.generation[asset.id]
  const locked = !!record?.runId && (record.status === 'running' || record.status === 'recoverable')
  const currentDrafts = locked ? {} : drafts
  const text = savedGenerationPromptText(row, currentDrafts)
  const explicit = activeSavedGenerationPromptLanguage(row, currentDrafts)
  const activeLanguage = explicit ?? (automatic ? doc.imagePromptLanguage ?? 'en' : undefined)
  const edit = disabled || locked ? undefined : (change?: Partial<ImagePromptText>) =>
    onDraftsChange(previous => updateSavedGenerationPromptDraft(previous, row, change))

  return <section className="drama-writing-preview drama-saved-prompts" aria-labelledby={title}>
    <h3 id={title}>已保存的提示词</h3>
    {assets.length > 1 && <label>查看资产（{assets.length} 项）
      <select value={asset.id} onChange={e => setAssetId(e.target.value)}>
        {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>}
    {row.hasSaved ? <>
      <div className="drama-writing-origin">
        <small>{row.label}</small>
        {locked ? <small>原任务沿用提交时的用词</small> : <>
          {activeLanguage && <strong>本次发送 · {row.bilingual ? activeLanguage === 'zh' ? '中文' : '英文' : '原文'}</strong>}
          <small>{text.modified ? '已修改 · 仅用于本次生成' : '可直接编辑 · 仅用于本次生成'}</small>
          {(text.modified || explicit === language) && <button type="button" disabled={!edit}
            onClick={() => edit?.()}>恢复原文</button>}
        </>}
      </div>
      {row.bilingual && <div className="inspector-prompt-languages">
        <PromptLanguageButtons language={language} onChange={value => setReading(previous => ({ ...previous, [fieldKey]: value }))} />
        {!locked && activeLanguage !== language && <button type="button" disabled={!edit}
          onClick={() => onDraftsChange(previous => selectSavedGenerationPromptLanguage(previous, row))}>
          {language === 'zh' ? '本次使用中文版' : '本次使用英文版'}
        </button>}
        {row.inferred && !locked && !activeLanguage && <small>此卡按中英文段落展示，可选用任一版生成。</small>}
      </div>}
      <PromptText key={fieldKey + language + 'positive'} label="已保存的正向提示词" text={text.prompt}
        onChange={edit && (prompt => edit({ prompt }))} />
      <PromptText key={fieldKey + language + 'negative'} label="已保存的负向提示词" text={text.negativePrompt}
        onChange={edit && (negativePrompt => edit({ negativePrompt }))} />
      {automatic?.negativePrompt && automatic.negativePrompt !== text.negativePrompt && activeLanguage === language &&
        <PromptText label="本次发送的负向提示词" text={automatic.negativePrompt} />}
      {text.modified && !text.prompt.trim() && <p role="alert">请填写正向提示词，或恢复原文后生成。</p>}
    </> : <p role="status">{source.kind === 'asset' ? '这张资产卡还没有保存提示词。' : '当前写词来源还没有为这项资产保存提示词。'}</p>}
  </section>
}
