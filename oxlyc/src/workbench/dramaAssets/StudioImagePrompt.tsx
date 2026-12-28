import { assetText } from './assetText'
import { PromptText } from './DramaWritingPreview'
import { imagePromptBody } from './imagePromptBody'
import type { DramaGenerationRecord } from './generation'
import { dramaWritingSource, type ImagePromptText, type VersionPrompt } from './generationWriting'

export function StudioImagePrompt({ version, record, active, hasBase, disabled, draft, onEdit, onSwitch, retouch }: {
  version: VersionPrompt
  record?: DramaGenerationRecord
  active: boolean
  hasBase: boolean
  disabled: boolean
  draft?: ImagePromptText
  onEdit: (text?: ImagePromptText) => void
  onSwitch: () => void
  retouch?: ReturnType<typeof import('./useImageRetouch').useImageRetouch>
}) {
  const receipt = record?.writingByImage?.[version.mediaKey]
  const edited = record?.editedPrompts?.[version.mediaKey]
  const original = imagePromptBody(version)
  const source = edited && imagePromptBody(edited) === original ? assetText('此图已保存的修改') : receipt ? dramaWritingSource(receipt) : assetText('资产卡原文')
  if (!active && !hasBase) return null
  if (!active || retouch?.request) return <div className="studio-image-prompt">
    <div className="studio-image-heading">
      {retouch?.request && <><h3>{assetText('按原图修改')}</h3><small /></>}
      <button type="button" disabled={disabled} onClick={retouch?.request ? retouch.end : onSwitch}>{assetText('用图片提示词')}</button>
    </div>
    {retouch?.request && <div className="drama-writing-field"><textarea aria-label={assetText('原图修改要求')} autoFocus
      placeholder={assetText('直接说想改什么')} value={retouch.text} disabled={disabled} onChange={e => retouch.update(e.target.value)} /></div>}
  </div>

  return <div className="studio-image-prompt">
    <PromptText label={assetText('提示词')} clearable revisionKey={JSON.stringify([version.assetId, version.mediaKey])}
      text={draft ? imagePromptBody(draft) : original} source={source}
      actions={<>
        {draft && <button type="button" disabled={disabled} onClick={() => onEdit()}>{assetText('恢复原文')}</button>}
        {(retouch?.begin || hasBase) && <button type="button" className="studio-retouch" disabled={disabled}
          onClick={retouch?.begin ?? onSwitch}>{retouch?.begin ? assetText('按原图修改') : assetText('只写修改要求')}</button>}
      </>}
      onChange={disabled ? undefined : prompt => onEdit(prompt === original ? undefined : { prompt, negativePrompt: undefined })} />
  </div>
}
