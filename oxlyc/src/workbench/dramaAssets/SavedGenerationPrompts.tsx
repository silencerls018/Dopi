import { useId, useState, type Dispatch, type SetStateAction } from 'react'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { characterLookDraft, isUnwrittenLook } from '../../../electron/shared/drama/characterLook'
import { PromptLanguageButtons } from './AssetPromptLanguages'
import { PromptText } from './DramaWritingPreview'
import { PromptTextActions } from './PromptTextActions'
import { imagePromptBody } from './imagePromptBody'
import type { ImagePromptText } from './generationWriting'
import type { DramaSubmissionPreview } from './generationPreviewSession'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { activeSavedGenerationPromptLanguage, readSavedGenerationPrompt, savedGenerationPromptKey, savedGenerationPromptText,
  selectSavedGenerationPromptLanguage, updateSavedGenerationPromptDraft,
  type SavedGenerationPromptDrafts, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'

function emptyPromptMessage(asset: DramaAsset, source: SavedGenerationPromptSource) {
  if (isUnwrittenLook(asset)) {
    const look = characterLookDraft(asset)
    if (!look) return asset.dependencies[0].editKind === 'wardrobe'
      ? '剧本未写明服装细节，可在下方补充要求或选择服装参考图。'
      : '剧本未写明造型变化，可在下方补充要求。'
    return source.kind === 'asset' ? '已根据剧本整理造型要求，可在下方编辑生图提示词。'
      : '已有剧本造型要求。点击「预览提示词」后按所选规则写完整提示词。'
  }
  return source.kind === 'asset' ? '这张资产卡还没有保存提示词。' : '当前写词来源还没有为这项资产保存提示词。'
}

export function SavedGenerationPrompts({ assets, doc, source, drafts, submissions, onDraftsChange, disabled, compact, usingDirection }: {
  assets: DramaAsset[]
  doc: LibraryDocument
  source: SavedGenerationPromptSource
  drafts: SavedGenerationPromptDrafts
  submissions?: ReadonlyMap<string, DramaSubmissionPreview>
  onDraftsChange: Dispatch<SetStateAction<SavedGenerationPromptDrafts>>
  disabled?: boolean
  compact?: boolean
  usingDirection?: boolean
}) {
  const title = useId()
  const [assetId, setAssetId] = useState('')
  const [reading, setReading] = useState<Record<string, DramaPromptLanguage>>({})
  const asset = assets.find(a => a.id === assetId) ?? assets[0]
  if (!asset) return null

  const fieldKey = savedGenerationPromptKey(asset.id, source)
  const automatic = submissions?.get(asset.id)?.writing
  const requested = reading[fieldKey] ?? (submissions ? doc.imagePromptLanguage ?? 'en' : 'zh')
  const initial = readSavedGenerationPrompt(doc, asset, source, requested)
  const record = doc.generation[asset.id]
  const locked = !!record?.runId && (record.status === 'running' || record.status === 'recoverable')
  const currentDrafts = locked ? {} : drafts
  const explicit = activeSavedGenerationPromptLanguage(initial, currentDrafts)
  const language = reading[fieldKey] ?? (submissions && explicit) ?? requested
  const row = language === requested ? initial : readSavedGenerationPrompt(doc, asset, source, language)
  const text = savedGenerationPromptText(row, currentDrafts)
  const activeLanguage = explicit ?? (automatic ? doc.imagePromptLanguage ?? 'en' : undefined)
  // Preview the resolved submission in the same editor. A different language tab,
  // a hand-written draft and an explicit selection each keep their own text.
  const useAutomatic = automatic && !explicit && !text.modified && !usingDirection && activeLanguage === language
  const body = imagePromptBody(useAutomatic ? automatic : text)
  const reference = source.kind === 'template' && asset.dependencies.length === 1 ? asset.dependencies[0].editPrompt : ''
  const edit = disabled || locked || usingDirection ? undefined : (change?: Partial<ImagePromptText>) =>
    onDraftsChange(previous => updateSavedGenerationPromptDraft(previous, row, change))

  if (compact && !row.hasSaved) return null
  const content = <section className="drama-writing-preview drama-saved-prompts" aria-labelledby={compact ? undefined : title}
    aria-label={compact ? '已保存的提示词' : undefined}>
    {!compact && <h3 id={title}>已保存的提示词</h3>}
    {assets.length > 1 && <label>查看资产（{assets.length} 项）
      <select value={asset.id} onChange={e => setAssetId(e.target.value)}>
        {assets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </label>}
    {row.hasSaved ? <>
      <div className="drama-writing-origin">
        <small>{row.label}</small>
        {locked ? <small>原任务沿用提交时的用词</small> : usingDirection ? <small>本次使用上方要求。清空要求后可改用这里的提示词。</small> : <>
          {activeLanguage && <strong>本次发送 · {row.bilingual ? activeLanguage === 'zh' ? '中文' : '英文' : '原文'}</strong>}
          <small>{text.modified ? '已修改 · 草稿自动保存' : '可直接编辑 · 保留原文'}</small>
          {(text.modified || explicit === language) && <button type="button" disabled={!edit}
            onClick={() => edit?.()}>恢复原文</button>}
        </>}
      </div>
      {row.bilingual && <div className="inspector-prompt-languages">
        <PromptLanguageButtons language={language} onChange={value => setReading(previous => ({ ...previous, [fieldKey]: value }))} />
        {!locked && !usingDirection && activeLanguage !== language && <button type="button" disabled={!edit}
          onClick={() => onDraftsChange(previous => selectSavedGenerationPromptLanguage(previous, row))}>
          {language === 'zh' ? '本次使用中文版' : '本次使用英文版'}
        </button>}
        {row.inferred && !locked && !usingDirection && !activeLanguage && <small>此卡按中英文段落展示，可选用任一版生成。</small>}
      </div>}
      <PromptText key={fieldKey + language} revisionKey={fieldKey + language} label="已保存的提示词" text={body} clearable
        onChange={edit && (prompt => edit({ prompt, negativePrompt: undefined }))} />
      {reference && reference !== asset.sourcePrompt && reference !== body && <details className="studio-reference-instruction">
        <summary>另存的参考图编辑词</summary>
        <div className="drama-writing-field-heading"><small>与模板正文分开保存</small>
          <PromptTextActions label="参考图编辑词" text={reference} /></div>
        <p>{reference}</p>
      </details>}
      {!usingDirection && text.modified && !text.prompt.trim() && <p role="alert">请填写提示词，或恢复原文后生成。</p>}
    </> : <p role="status">{locked ? '原任务沿用提交时的用词' : emptyPromptMessage(asset, source)}</p>}
  </section>
  if (!compact) return content
  return <div className="studio-saved" key={fieldKey}>{content}</div>
}
